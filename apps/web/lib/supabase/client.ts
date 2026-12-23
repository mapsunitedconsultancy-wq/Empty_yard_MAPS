'use client';

import { createBrowserClient } from '@supabase/ssr';
import type { SupabaseClient } from '@supabase/supabase-js';
import { indexedDbAuthStorage } from './idb-storage';

let browserClient: SupabaseClient | null = null;

export function isSupabaseConfigured(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL &&
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY &&
      !process.env.NEXT_PUBLIC_SUPABASE_URL.includes('YOUR-PROJECT-REF')
  );
}

/**
 * Single browser Supabase client using SSR cookies for Next.js Route Handlers /
 * Server Components AND mirroring the session to IndexedDB (never localStorage)
 * so offline PWA workers can drain queued commands and keep Realtime auth fresh.
 */
export function getSupabaseBrowserClient(): SupabaseClient {
  if (browserClient) return browserClient;

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) {
    throw new Error(
      'Missing NEXT_PUBLIC_SUPABASE_URL or NEXT_PUBLIC_SUPABASE_ANON_KEY. Copy apps/web/.env.local.example to apps/web/.env.local.'
    );
  }

  browserClient = createBrowserClient(url, anonKey);

  browserClient.auth.onAuthStateChange((_event, session) => {
    if (session?.access_token) {
      browserClient?.realtime.setAuth(session.access_token);
      void indexedDbAuthStorage.setItem('eyp-session-snapshot', JSON.stringify({
        access_token: session.access_token,
        expires_at: session.expires_at,
        user_id: session.user.id,
      }));
    } else {
      void indexedDbAuthStorage.removeItem('eyp-session-snapshot');
    }
  });

  return browserClient;
}
