'use client';

// Lightweight session & memberships module so AppProviders does not pull
// the entire data-hooks barrel into public routes (/ and /login).

import { useQuery } from '@tanstack/react-query';
import { getSupabaseBrowserClient, isSupabaseConfigured } from '../supabase/client';

export interface MembershipRow {
  id: string;
  company_id: string;
  depot_id: string;
  role: string;
  party_id: string | null;
  active: boolean;
  depot: {
    id: string;
    code: string;
    name: string;
    state_code: string;
    settings: Record<string, unknown>;
  } | null;
  company: {
    id: string;
    legal_name: string;
    is_demo: boolean;
  } | null;
}

export interface CachedSessionUser {
  id: string;
  email?: string | null;
}

export interface SessionMembershipsData {
  user: CachedSessionUser | null;
  memberships: MembershipRow[];
}

export const SESSION_CACHE_KEY = 'eyp-session-cache-v1';

export function readSessionCache(): SessionMembershipsData | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(SESSION_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SessionMembershipsData>;
    if (!parsed || !parsed.user?.id || !Array.isArray(parsed.memberships)) {
      return null;
    }
    return {
      user: { id: parsed.user.id, email: parsed.user.email ?? null },
      memberships: parsed.memberships,
    };
  } catch {
    return null;
  }
}

export function writeSessionCache(data: SessionMembershipsData): void {
  if (typeof window === 'undefined') return;
  try {
    if (!data.user?.id) {
      window.sessionStorage.removeItem(SESSION_CACHE_KEY);
      return;
    }
    // Store only minimal user identity + memberships (never tokens).
    const payload: SessionMembershipsData = {
      user: { id: data.user.id, email: data.user.email ?? null },
      memberships: data.memberships,
    };
    window.sessionStorage.setItem(SESSION_CACHE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota/privacy-mode errors.
  }
}

export function clearSessionCache(): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(SESSION_CACHE_KEY);
  } catch {
    // Ignore storage errors.
  }
}

async function fetchMembershipsForUser(userId: string) {
  const supabase = getSupabaseBrowserClient();
  return supabase
    .from('memberships')
    .select(
      'id, company_id, depot_id, role, party_id, active, depot:depots(id, code, name, state_code, settings), company:companies(id, legal_name, is_demo)'
    )
    .eq('user_id', userId)
    .eq('active', true);
}

export function useSessionMemberships() {
  return useQuery<SessionMembershipsData>({
    queryKey: ['session-memberships'],
    enabled: isSupabaseConfigured(),
    staleTime: 5 * 60_000,
    gcTime: 30 * 60_000,
    queryFn: async () => {
      const supabase = getSupabaseBrowserClient();

      // Local cookie read (<1ms, zero network round-trip) before falling back to getUser().
      const { data: sessionRes } = await supabase.auth.getSession();
      let fromLocalSession = Boolean(sessionRes.session?.user);
      let user: CachedSessionUser | null = sessionRes.session?.user
        ? { id: sessionRes.session.user.id, email: sessionRes.session.user.email ?? null }
        : null;

      if (!user) {
        const { data: userRes, error: userErr } = await supabase.auth.getUser();
        if (!userErr && userRes.user) {
          user = { id: userRes.user.id, email: userRes.user.email ?? null };
          fromLocalSession = false;
        }
      }

      if (!user) {
        clearSessionCache();
        return { user: null, memberships: [] as MembershipRow[] };
      }

      const { data, error } = await fetchMembershipsForUser(user.id);
      if (error) {
        if (fromLocalSession) {
          // Verify once against Auth server in case the local cookie session was stale.
          const { data: verified, error: verErr } = await supabase.auth.getUser();
          if (verErr || !verified.user) {
            clearSessionCache();
            return { user: null, memberships: [] as MembershipRow[] };
          }
          const retry = await fetchMembershipsForUser(verified.user.id);
          if (retry.error) throw retry.error;
          const result: SessionMembershipsData = {
            user: { id: verified.user.id, email: verified.user.email ?? null },
            memberships: (retry.data ?? []) as unknown as MembershipRow[],
          };
          writeSessionCache(result);
          return result;
        }
        throw error;
      }

      const result: SessionMembershipsData = {
        user,
        memberships: (data ?? []) as unknown as MembershipRow[],
      };
      writeSessionCache(result);
      return result;
    },
  });
}
