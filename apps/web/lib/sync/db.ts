// Single shared Dexie database (`eyp-sync`) for commands, photos, caches, meta & number blocks.
// Also backs the IndexedDB Supabase auth storage adapter so service workers can drain commands.

import Dexie, { type Table } from 'dexie';
import type { CacheRow, MetaRow, NumberBlockRow, OutboxRow, UploadRow } from './types';

export interface AuthStorageRow {
  key: string;
  value: string;
}

export class EypSyncDatabase extends Dexie {
  outbox!: Table<OutboxRow, string>;
  uploads!: Table<UploadRow, string>;
  cache!: Table<CacheRow, string>;
  meta!: Table<MetaRow, string>;
  numbers!: Table<NumberBlockRow, string>;
  auth_session!: Table<AuthStorageRow, string>;

  constructor() {
    super('eyp-sync');
    this.version(1).stores({
      outbox: 'id, device_seq, state, next_try_at',
      uploads: 'photo_id, state, survey_id, next_try_at',
      cache: 'key',
      meta: 'key',
      numbers: 'doc_type',
      auth_session: 'key',
    });
  }
}

let dbInstance: EypSyncDatabase | null = null;
let persistResult: boolean | null = null;

export function getSyncDb(): EypSyncDatabase {
  if (!dbInstance) {
    dbInstance = new EypSyncDatabase();
  }
  return dbInstance;
}

/** Reset helper strictly for unit tests. */
export async function resetSyncDbForTests(): Promise<void> {
  if (dbInstance) {
    await dbInstance.delete();
    dbInstance = null;
  }
}

export async function requestPersistentStorage(): Promise<boolean | null> {
  if (typeof navigator === 'undefined' || !navigator.storage?.persist) {
    return null;
  }
  try {
    const granted = await navigator.storage.persist();
    persistResult = granted;
    return granted;
  } catch {
    persistResult = false;
    return false;
  }
}

export function getStoragePersistedStatus(): boolean | null {
  return persistResult;
}

export async function getMetaValue<T extends string | number | boolean | null>(
  key: string,
  fallback: T
): Promise<T> {
  const row = await getSyncDb().meta.get(key);
  return row ? (row.value as T) : fallback;
}

export async function setMetaValue(
  key: string,
  value: string | number | boolean | null
): Promise<void> {
  await getSyncDb().meta.put({ key, value });
}
