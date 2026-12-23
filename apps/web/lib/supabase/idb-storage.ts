// IndexedDB-backed Supabase session storage adapter (never uses localStorage).
// Allows PWA / Android service workers to access session state consistently.

import { getSyncDb } from '../sync/db';

export const indexedDbAuthStorage = {
  async getItem(key: string): Promise<string | null> {
    if (typeof window === 'undefined' || typeof indexedDB === 'undefined') return null;
    try {
      const row = await getSyncDb().auth_session.get(key);
      return row?.value ?? null;
    } catch {
      return null;
    }
  },
  async setItem(key: string, value: string): Promise<void> {
    if (typeof window === 'undefined' || typeof indexedDB === 'undefined') return;
    try {
      await getSyncDb().auth_session.put({ key, value });
    } catch {
      // Ignore transient quota/closed errors; caller will retry on next auth event.
    }
  },
  async removeItem(key: string): Promise<void> {
    if (typeof window === 'undefined' || typeof indexedDB === 'undefined') return;
    try {
      await getSyncDb().auth_session.delete(key);
    } catch {
      // Ignore cleanup errors.
    }
  },
};
