'use client';

import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  configurePhotoUploader,
  drainPhotoUploads,
  onSyncStatusChange,
  registerSyncTransport,
  registerUploadDrainHook,
  requestPersistentStorage,
  startDeviceHeartbeat,
  startSyncLifecycle,
  subscribeDepot,
  type CommandEnvelope,
  type CommandResult,
  type DepotSubscriptionHandle,
  type SyncStatusSnapshot,
} from '@/lib/sync';
import { patchQueryCacheFromEvent, useSessionMemberships, type MembershipRow } from '@/lib/data';
import { getSupabaseBrowserClient, isSupabaseConfigured } from '@/lib/supabase/client';

const DEFAULT_SYNC_STATUS: SyncStatusSnapshot = {
  queuedCount: 0,
  retryCount: 0,
  needsAttentionCount: 0,
  uploadsWaitingCount: 0,
  online: true,
  clockOffsetMs: 0,
  clockSkewWarning: false,
  deviceRevoked: false,
  storagePersisted: null,
  updateWaiting: false,
  lastEventSeq: 0,
};

interface DepotSessionContextValue {
  configured: boolean;
  loading: boolean;
  userEmail: string | null;
  memberships: MembershipRow[];
  activeMembership: MembershipRow | null;
  activeDepotId: string | null;
  setActiveDepotId: (depotId: string) => void;
  deviceId: string | null;
  syncStatus: SyncStatusSnapshot;
  signOut: () => Promise<void>;
}

const DepotSessionContext = createContext<DepotSessionContextValue | null>(null);

function SessionSyncBridge({ children }: { children: React.ReactNode }) {
  const configured = isSupabaseConfigured();
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            refetchOnWindowFocus: false,
            retry: 1,
          },
        },
      })
  );

  return (
    <QueryClientProvider client={queryClient}>
      <SessionSyncInner configured={configured} queryClient={queryClient}>
        {children}
      </SessionSyncInner>
    </QueryClientProvider>
  );
}

function SessionSyncInner({
  configured,
  queryClient,
  children,
}: {
  configured: boolean;
  queryClient: QueryClient;
  children: React.ReactNode;
}) {
  const [syncStatus, setSyncStatus] = useState<SyncStatusSnapshot>(DEFAULT_SYNC_STATUS);
  const [selectedDepotId, setSelectedDepotId] = useState<string | null>(
    process.env.NEXT_PUBLIC_DEFAULT_DEPOT_ID ?? null
  );
  const subRef = useRef<DepotSubscriptionHandle | null>(null);

  const sessionQuery = useSessionMemberships();
  const memberships = useMemo(
    () => sessionQuery.data?.memberships ?? [],
    [sessionQuery.data?.memberships]
  );

  const activeMembership = useMemo(() => {
    if (memberships.length === 0) return null;
    const matched = memberships.find((m) => m.depot_id === selectedDepotId);
    return matched ?? memberships[0] ?? null;
  }, [memberships, selectedDepotId]);

  const activeDepotId = activeMembership?.depot_id ?? null;

  // Keep session cache in sync with Supabase auth transitions so layouts never
  // redirect on a stale `{ user: null }` cache right after sign-in.
  useEffect(() => {
    if (!configured) return;
    const supabase = getSupabaseBrowserClient();
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event) => {
      if (
        event === 'SIGNED_IN' ||
        event === 'SIGNED_OUT' ||
        event === 'TOKEN_REFRESHED' ||
        event === 'USER_UPDATED'
      ) {
        void queryClient.invalidateQueries({ queryKey: ['session-memberships'] });
      }
    });
    return () => {
      subscription.unsubscribe();
    };
  }, [configured, queryClient]);

  // Wire single shared sync transport once Supabase env is configured.
  useEffect(() => {
    void requestPersistentStorage();
    const stopStatus = onSyncStatusChange(setSyncStatus);
    if (!configured) {
      return () => stopStatus();
    }

    const supabase = getSupabaseBrowserClient();

    registerSyncTransport({
      submitCommand: async (cmd: CommandEnvelope) => {
        const { data, error } = await supabase.rpc('submit_command', { cmd });
        if (error) {
          return {
            data: null,
            error: {
              status: error.code === 'PGRST301' ? 401 : undefined,
              code: error.code,
              message: error.message,
            },
          };
        }
        return { data: (data ?? null) as CommandResult | null, error: null };
      },
      refreshSession: async () => {
        const { data, error } = await supabase.auth.refreshSession();
        return !error && Boolean(data.session);
      },
      onApplied: () => {
        if (activeDepotId) {
          void queryClient.invalidateQueries({ queryKey: ['dashboard', activeDepotId] });
        }
      },
    });

    configurePhotoUploader({
      supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL!,
      getAccessToken: async () => {
        const { data } = await supabase.auth.getSession();
        return data.session?.access_token ?? null;
      },
      onProgress: (payload) => {
        void subRef.current?.sendUploadProgress(payload);
      },
    });

    registerUploadDrainHook(() => drainPhotoUploads({ deviceId: null }));

    const stopLifecycle = startSyncLifecycle();
    return () => {
      stopStatus();
      stopLifecycle();
    };
  }, [configured, queryClient, activeDepotId]);

  // Subscribe to private Realtime channel `depot:<id>` & 60s heartbeat when signed in.
  useEffect(() => {
    if (!configured || !activeDepotId || !sessionQuery.data?.user) return;
    const supabase = getSupabaseBrowserClient();

    const sub = subscribeDepot({
      supabase,
      depotId: activeDepotId,
      onEvent: (event) => patchQueryCacheFromEvent(queryClient, activeDepotId, event),
      onFullRefetch: () => void queryClient.invalidateQueries(),
    });
    subRef.current = sub;

    void supabase
      .from('depot_event_counters')
      .select('last_seq')
      .eq('depot_id', activeDepotId)
      .maybeSingle()
      .then(({ data }) => {
        const seq = typeof data?.last_seq === 'number' ? data.last_seq : 0;
        void sub.markSnapshotReady(seq);
      });

    const stopHeartbeat = startDeviceHeartbeat({
      supabase,
      depotId: activeDepotId,
      deviceId: null,
      appVersion: '0.1.0',
    });

    return () => {
      stopHeartbeat();
      sub.unsubscribe();
      subRef.current = null;
    };
  }, [configured, activeDepotId, sessionQuery.data?.user, queryClient]);

  const value = useMemo<DepotSessionContextValue>(
    () => ({
      configured,
      loading: sessionQuery.isLoading || (sessionQuery.isFetching && !sessionQuery.data?.user),
      userEmail: sessionQuery.data?.user?.email ?? null,
      memberships,
      activeMembership,
      activeDepotId,
      setActiveDepotId: setSelectedDepotId,
      deviceId: null,
      syncStatus,
      signOut: async () => {
        if (!configured) return;
        const supabase = getSupabaseBrowserClient();
        await supabase.auth.signOut();
        queryClient.clear();
      },
    }),
    [
      configured,
      sessionQuery.isLoading,
      sessionQuery.isFetching,
      sessionQuery.data?.user,
      memberships,
      activeMembership,
      activeDepotId,
      syncStatus,
      queryClient,
    ]
  );

  return (
    <DepotSessionContext.Provider value={value}>
      {children}
    </DepotSessionContext.Provider>
  );
}

export function AppProviders({ children }: { children: React.ReactNode }) {
  return <SessionSyncBridge>{children}</SessionSyncBridge>;
}

export function useDepotSession(): DepotSessionContextValue {
  const ctx = useContext(DepotSessionContext);
  if (!ctx) {
    throw new Error('useDepotSession must be used inside AppProviders');
  }
  return ctx;
}
