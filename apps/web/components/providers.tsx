'use client';

import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  clearSessionCache,
  readSessionCache,
  useSessionMemberships,
  type MembershipRow,
} from '@/lib/data/session';
import { patchQueryCacheFromEvent } from '@/lib/data/patch';
import { isSurveyorOnlyMemberships } from '@/lib/domain/roles';
import { logActivityImmediate } from '@/lib/sync/activity-log';
import { requestPersistentStorage } from '@/lib/sync/db';
import { startDeviceHeartbeat } from '@/lib/sync/heartbeat';
import { subscribeDepot, type DepotSubscriptionHandle } from '@/lib/sync/realtime';
import {
  onSyncStatusChange,
  registerSyncTransport,
  registerUploadDrainHook,
  startSyncLifecycle,
} from '@/lib/sync/sender';
import type {
  CommandEnvelope,
  CommandResult,
  SyncStatusSnapshot,
} from '@/lib/sync/types';
import { getSupabaseBrowserClient, isSupabaseConfigured } from '@/lib/supabase/client';

const ACTIVE_DEPOT_STORAGE_KEY = 'eyp-active-depot-id-v1';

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

function sameSyncSnapshot(a: SyncStatusSnapshot, b: SyncStatusSnapshot): boolean {
  return (
    a.queuedCount === b.queuedCount &&
    a.retryCount === b.retryCount &&
    a.needsAttentionCount === b.needsAttentionCount &&
    a.uploadsWaitingCount === b.uploadsWaitingCount &&
    a.online === b.online &&
    a.clockOffsetMs === b.clockOffsetMs &&
    a.clockSkewWarning === b.clockSkewWarning &&
    a.deviceRevoked === b.deviceRevoked &&
    a.storagePersisted === b.storagePersisted &&
    a.updateWaiting === b.updateWaiting &&
    a.lastEventSeq === b.lastEventSeq
  );
}

interface DepotSessionContextValue {
  configured: boolean;
  loading: boolean;
  userId: string | null;
  userEmail: string | null;
  memberships: MembershipRow[];
  activeMembership: MembershipRow | null;
  activeDepotId: string | null;
  setActiveDepotId: (depotId: string) => void;
  deviceId: string | null;
  signOut: () => Promise<void>;
}

const DepotSessionContext = createContext<DepotSessionContextValue | null>(null);
const SyncStatusContext = createContext<SyncStatusSnapshot>(DEFAULT_SYNC_STATUS);

function SessionSyncBridge({ children }: { children: React.ReactNode }) {
  const configured = isSupabaseConfigured();
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 60_000,
            gcTime: 15 * 60_000,
            refetchOnWindowFocus: false,
            refetchOnReconnect: true,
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
  const activeDepotIdRef = useRef<string | null>(null);

  // Hydration-safe instant session & depot warm-start so page queries start in parallel with auth.
  useEffect(() => {
    if (!configured) return;
    try {
      const savedDepot = window.localStorage.getItem(ACTIVE_DEPOT_STORAGE_KEY);
      if (savedDepot) {
        setSelectedDepotId((prev) => prev ?? savedDepot);
      }
    } catch {
      // Ignore storage errors.
    }
    if (queryClient.getQueryData(['session-memberships']) !== undefined) return;
    const cached = readSessionCache();
    if (cached) {
      queryClient.setQueryData(['session-memberships'], cached, { updatedAt: 0 });
    }
  }, [configured, queryClient]);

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

  const activeDepotId =
    activeMembership?.depot_id ?? (sessionQuery.isLoading ? selectedDepotId : null);

  useEffect(() => {
    activeDepotIdRef.current = activeDepotId;
  }, [activeDepotId]);

  useEffect(() => {
    if (!activeMembership?.depot_id) return;
    try {
      window.localStorage.setItem(ACTIVE_DEPOT_STORAGE_KEY, activeMembership.depot_id);
    } catch {
      // Ignore storage errors.
    }
  }, [activeMembership?.depot_id]);

  // Keep session cache in sync with Supabase auth transitions so layouts never
  // redirect on a stale `{ user: null }` cache right after sign-in.
  useEffect(() => {
    if (!configured) return;
    const supabase = getSupabaseBrowserClient();
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (session?.access_token && (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED')) {
        void supabase.realtime.setAuth(session.access_token);
        void subRef.current?.gapFill();
      }
      if (event === 'SIGNED_OUT') {
        clearSessionCache();
        setSelectedDepotId(null);
        try {
          window.localStorage.removeItem(ACTIVE_DEPOT_STORAGE_KEY);
        } catch {
          // Ignore storage errors.
        }
      }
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
    const stopStatus = onSyncStatusChange((next) => {
      setSyncStatus((prev) => (sameSyncSnapshot(prev, next) ? prev : next));
    });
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
      onApplied: (row) => {
        const depotId = activeDepotIdRef.current;
        if (!depotId) return;
        const t = row.type;
        if (t.startsWith('gate.') || t === 'survey.submit') {
          void queryClient.invalidateQueries({ queryKey: ['pending-surveyor-visits', depotId] });
          void queryClient.invalidateQueries({ queryKey: ['pending-surveyor-gateout', depotId] });
          void queryClient.invalidateQueries({ queryKey: ['gate-queue', depotId] });
          void queryClient.invalidateQueries({ queryKey: ['pre-advices', depotId] });
          void queryClient.invalidateQueries({ queryKey: ['release-orders', depotId] });
          void queryClient.invalidateQueries({ queryKey: ['visit-gatein-prefill'] });
        }
        if (t === 'photo.attach' || t === 'survey.submit') {
          void queryClient.invalidateQueries({ queryKey: ['pending-surveyor-visits', depotId] });
          void queryClient.invalidateQueries({ queryKey: ['pending-surveyor-gateout', depotId] });
          void queryClient.invalidateQueries({ queryKey: ['gate-out-photo-counts', depotId] });
          void queryClient.invalidateQueries({ queryKey: ['visit-gatein-prefill'] });
        }
        if (t.startsWith('ro.') || t.startsWith('letter.')) {
          void queryClient.invalidateQueries({ queryKey: ['release-orders', depotId] });
          void queryClient.invalidateQueries({ queryKey: ['release-letters', depotId] });
          void queryClient.invalidateQueries({ queryKey: ['empty-in-candidates', depotId] });
        }
        void queryClient.invalidateQueries({ queryKey: ['dashboard', depotId] });
        void queryClient.invalidateQueries({ queryKey: ['dashboard-details', depotId] });
        void queryClient.invalidateQueries({ queryKey: ['daily-stock', depotId] });
        void queryClient.invalidateQueries({ queryKey: ['slot-stack', depotId] });
        void queryClient.invalidateQueries({ queryKey: ['surveys-list', depotId] });
        void queryClient.invalidateQueries({ queryKey: ['pending-photos', depotId] });
        void queryClient.invalidateQueries({ queryKey: ['photo-archive', depotId] });
        void queryClient.invalidateQueries({ queryKey: ['container-detail', depotId] });
      },
    });

    // Lazy-load the photo uploader so tus-js-client & canvas code stay out of the critical bundle.
    let active = true;
    void import('@/lib/sync/photos').then(({ configurePhotoUploader, drainPhotoUploads }) => {
      if (!active) return;
      configurePhotoUploader({
        supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL!,
        supabaseAnonKey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
        getAccessToken: async () => {
          const { data } = await supabase.auth.getSession();
          return data.session?.access_token ?? null;
        },
        refreshAccessToken: async () => {
          const { data } = await supabase.auth.refreshSession();
          return data.session?.access_token ?? null;
        },
        onProgress: (payload) => {
          void subRef.current?.sendUploadProgress(payload);
        },
      });
      registerUploadDrainHook(() => drainPhotoUploads({ deviceId: null }));
    });

    const stopLifecycle = startSyncLifecycle();
    return () => {
      active = false;
      stopStatus();
      stopLifecycle();
    };
  }, [configured, queryClient]);

  // Subscribe to private Realtime channel `depot:<id>` & 60s heartbeat when signed in.
  useEffect(() => {
    if (!configured || !activeDepotId || !sessionQuery.data?.user) return;
    const supabase = getSupabaseBrowserClient();

    void supabase.auth.getSession().then(({ data }) => {
      if (data.session?.access_token) {
        void supabase.realtime.setAuth(data.session.access_token);
      }
    });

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
      userId: sessionQuery.data?.user?.id ?? null,
      userEmail: sessionQuery.data?.user?.email ?? null,
      memberships,
      activeMembership,
      activeDepotId,
      setActiveDepotId: (depotId: string) => {
        setSelectedDepotId(depotId);
        try {
          window.localStorage.setItem(ACTIVE_DEPOT_STORAGE_KEY, depotId);
        } catch {
          // Ignore storage errors.
        }
      },
      deviceId: null,
      signOut: async () => {
        if (!configured) return;
        const supabase = getSupabaseBrowserClient();
        if (activeDepotId) {
          const isSurveyor = isSurveyorOnlyMemberships(memberships.map((m) => m.role));
          const surface = isSurveyor
            ? 'surveyor'
            : activeMembership?.role === 'handler'
              ? 'handler'
              : 'desk';
          await logActivityImmediate(supabase, activeDepotId, {
            surface,
            action: 'auth.logout',
            severity: 'info',
            summary: isSurveyor
              ? 'Surveyor signed out'
              : surface === 'handler'
                ? 'Handler signed out'
                : 'Desk user signed out',
            detail: { role: activeMembership?.role ?? 'operator' },
          });
        }
        await supabase.auth.signOut();
        clearSessionCache();
        setSelectedDepotId(null);
        try {
          window.localStorage.removeItem(ACTIVE_DEPOT_STORAGE_KEY);
        } catch {
          // Ignore storage errors.
        }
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
      queryClient,
    ]
  );

  return (
    <DepotSessionContext.Provider value={value}>
      <SyncStatusContext.Provider value={syncStatus}>
        {children}
      </SyncStatusContext.Provider>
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

export function useSyncStatus(): SyncStatusSnapshot {
  return useContext(SyncStatusContext);
}
