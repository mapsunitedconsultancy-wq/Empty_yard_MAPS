// Single shared Dexie outbox + Web Locks sender for MAPS Empty Yard Pro.
// Enforces .agents/skills/sync-engine/references/outbox-and-realtime.md exactly.

import { getMetaValue, getStoragePersistedStatus, getSyncDb, setMetaValue } from './db';
import { isCurrentlyOnline, probeServerHealth } from './health';
import {
  SYNC_SCHEMA_VERSION,
  type CommandEnvelope,
  type CommandResult,
  type OutboxRow,
  type SyncStatusSnapshot,
  type UploadRow,
} from './types';

export type UploadQueueSummary = Omit<UploadRow, 'blob' | 'thumb'>;

export interface SyncQueueDetails {
  needsAttention: OutboxRow[];
  pendingCommands: OutboxRow[];
  pendingUploads: UploadQueueSummary[];
  recentApplied: OutboxRow[];
}

const LOCK_NAME = 'eyp-outbox';
const RPC_TIMEOUT_MS = 15_000;
const CLOCK_SKEW_WARN_MS = 120_000; // 2 minutes
const APPLIED_RETENTION_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

export interface SyncTransport {
  submitCommand: (cmd: CommandEnvelope, signal: AbortSignal) => Promise<{
    data: CommandResult | null;
    error: { status?: number; message?: string; code?: string } | null;
  }>;
  refreshSession: () => Promise<boolean>;
  onApplied?: (row: OutboxRow, result: CommandResult) => void;
  onUpdateRequired?: () => void;
}

export interface SendOptions {
  id?: string;
  depotId: string;
  deviceId?: string | null;
  dependsOn?: string[];
  baseVersion?: number;
  source?: 'app' | 'portal' | 'bridge' | 'job';
}

type StatusListener = (status: SyncStatusSnapshot) => void;

const statusListeners = new Set<StatusListener>();
let activeTransport: SyncTransport | null = null;
let drainTimer: ReturnType<typeof setTimeout> | null = null;
let periodicTimer: ReturnType<typeof setInterval> | null = null;
let deviceRevoked = false;
let updateWaiting = false;
let cachedClockOffsetMs = 0;
let uploadDrainHook: (() => Promise<void>) | null = null;
let inTabDraining = false;
let inTabDrainAgain = false;
let activeDrainPromise: Promise<void> | null = null;

export function registerSyncTransport(transport: SyncTransport): void {
  activeTransport = transport;
}

export function registerUploadDrainHook(fn: () => Promise<void>): void {
  uploadDrainHook = fn;
}

export function setUpdateWaiting(waiting: boolean): void {
  updateWaiting = waiting;
  void notifyStatus();
}

export function isDeviceRevoked(): boolean {
  return deviceRevoked;
}

export function getClockOffsetMs(): number {
  return cachedClockOffsetMs;
}

export function computeBackoffMs(attempts: number, rng: () => number = Math.random): number {
  const base = Math.min(5 * 60_000, 1_000 * 2 ** Math.max(0, attempts));
  const jitter = 0.8 + rng() * 0.4; // ±20% jitter
  return Math.round(base * jitter);
}

export function toCommandEnvelope(row: OutboxRow, clockOffsetMs: number): CommandEnvelope {
  return {
    id: row.id,
    type: row.type,
    schema_version: row.schema_version,
    depot_id: row.depot_id,
    device_id: row.device_id,
    device_seq: row.device_seq,
    client_created_at: row.created_at,
    clock_offset_ms: clockOffsetMs,
    depends_on: row.depends_on,
    base_version: row.base_version,
    source: row.source,
    payload: row.payload,
  };
}

async function nextDeviceSeq(): Promise<number> {
  const db = getSyncDb();
  return db.transaction('rw', db.meta, async () => {
    const cur = await db.meta.get('next_device_seq');
    const seq = typeof cur?.value === 'number' ? cur.value + 1 : 1;
    await db.meta.put({ key: 'next_device_seq', value: seq });
    return seq;
  });
}

/** Take an offline document number from the local Dexie block; auto-request replenishment at 80% used. */
export async function allocateOfflineDocNo(
  docType: string,
  depotId: string,
  deviceId: string | null
): Promise<string | null> {
  const db = getSyncDb();
  let shouldRequestMore = false;
  let allocated: string | null = null;

  await db.transaction('rw', db.numbers, async () => {
    const block = await db.numbers.get(docType);
    if (!block || block.next_no > block.to_no) return;

    allocated = `${block.prefix}${String(block.next_no).padStart(4, '0')}`;
    const total = Math.max(1, block.to_no - block.from_no + 1);
    const usedAfter = block.next_no - block.from_no + 1;
    const pct = usedAfter / total;
    shouldRequestMore = pct >= 0.8 && !block.requesting_more;

    await db.numbers.put({
      ...block,
      next_no: block.next_no + 1,
      requesting_more: block.requesting_more || shouldRequestMore,
    });
  });

  if (shouldRequestMore) {
    await syncSend(
      'numbers.request_block',
      { doc_type: docType },
      { depotId, deviceId }
    );
  }
  return allocated;
}

export async function getSyncStatus(): Promise<SyncStatusSnapshot> {
  const db = getSyncDb();
  const [queuedCount, retryCount, needsAttentionCount, uploadsWaitingCount, lastEventSeq, offset] =
    await Promise.all([
      db.outbox.where('state').anyOf('queued', 'sending').count(),
      db.outbox.where('state').equals('retry').count(),
      db.outbox.where('state').anyOf('needs_attention', 'rejected').count(),
      db.uploads.where('state').anyOf('saved', 'uploading', 'uploaded', 'failed').count(),
      getMetaValue<number>('last_event_seq', 0),
      getMetaValue<number>('clock_offset_ms', cachedClockOffsetMs),
    ]);

  cachedClockOffsetMs = offset;
  return {
    queuedCount,
    retryCount,
    needsAttentionCount,
    uploadsWaitingCount,
    online: isCurrentlyOnline(),
    clockOffsetMs: offset,
    clockSkewWarning: Math.abs(offset) > CLOCK_SKEW_WARN_MS,
    deviceRevoked,
    storagePersisted: getStoragePersistedStatus(),
    updateWaiting,
    lastEventSeq,
  };
}

export function onSyncStatusChange(listener: StatusListener): () => void {
  statusListeners.add(listener);
  void getSyncStatus().then(listener);
  return () => statusListeners.delete(listener);
}

async function notifyStatus(): Promise<void> {
  if (statusListeners.size === 0) return;
  const snap = await getSyncStatus();
  for (const listener of statusListeners) listener(snap);
}

function scheduleDrain(delayMs: number): void {
  if (drainTimer) clearTimeout(drainTimer);
  drainTimer = setTimeout(() => {
    drainTimer = null;
    void drain();
  }, Math.max(50, delayMs));
}

async function runWithSenderLock(fn: () => Promise<void>): Promise<void> {
  if (inTabDraining && activeDrainPromise) {
    inTabDrainAgain = true;
    await activeDrainPromise;
    return;
  }
  inTabDraining = true;
  activeDrainPromise = (async () => {
    try {
      do {
        inTabDrainAgain = false;
        if (typeof navigator !== 'undefined' && navigator.locks?.request) {
          // Guard against iOS Safari Web Locks hanging after returning from the native Camera app.
          let ran = false;
          const lockPromise = navigator.locks.request(
            LOCK_NAME,
            { ifAvailable: true },
            async (lock) => {
              if (!lock) return;
              ran = true;
              await fn();
            }
          );
          const timeoutPromise = new Promise<'timeout'>((resolve) =>
            setTimeout(() => resolve('timeout'), 3_000)
          );
          const raceResult = await Promise.race([lockPromise, timeoutPromise]);
          if (raceResult === 'timeout' && !ran) {
            await fn();
          }
        } else {
          await fn();
        }
      } while (inTabDrainAgain && !deviceRevoked);
    } finally {
      inTabDraining = false;
      activeDrainPromise = null;
    }
  })();
  await activeDrainPromise;
}

async function pruneOldApplied(): Promise<void> {
  const cutoff = new Date(Date.now() - APPLIED_RETENTION_MS).toISOString();
  const db = getSyncDb();
  const stale = await db.outbox
    .where('state')
    .equals('applied')
    .filter((row) => row.created_at < cutoff)
    .primaryKeys();
  if (stale.length > 0) {
    await db.outbox.bulkDelete(stale);
  }
}

/**
 * Primary write entry point for every screen in MAPS Empty Yard Pro.
 * Writes the OutboxRow to Dexie FIRST, returns its UUID immediately, and kicks drain().
 */
export async function syncSend(
  type: string,
  payload: Record<string, unknown>,
  opts: SendOptions
): Promise<string> {
  const db = getSyncDb();
  const id = opts.id ?? crypto.randomUUID();
  const seq = await nextDeviceSeq();

  const row: OutboxRow = {
    id,
    device_seq: seq,
    depot_id: opts.depotId,
    device_id: opts.deviceId ?? null,
    type,
    schema_version: SYNC_SCHEMA_VERSION,
    payload,
    depends_on: opts.dependsOn ?? [],
    base_version: opts.baseVersion,
    source: opts.source ?? 'app',
    created_at: new Date().toISOString(),
    next_try_at: 0,
    attempts: 0,
    state: 'queued',
  };

  await db.outbox.put(row);
  await notifyStatus();
  void drain();
  return id;
}

/**
 * Write a command to the Dexie outbox FIRST, trigger drain(), and wait briefly
 * for the server outcome so interactive wizards (e.g. Issue Release Letter) can
 * immediately surface exact refusal codes or the assigned RL number when online.
 */
export async function sendAndWaitForCommand(
  type: string,
  payload: Record<string, unknown>,
  opts: SendOptions,
  timeoutMs = 8_000
): Promise<{ id: string; queued: boolean; result?: CommandResult; state: OutboxRow['state'] }> {
  const id = await syncSend(type, payload, opts);
  const db = getSyncDb();
  const started = Date.now();

  while (Date.now() - started < timeoutMs) {
    const row = await db.outbox.get(id);
    if (!row) break;
    if (row.state === 'applied' || row.state === 'needs_attention' || row.state === 'rejected') {
      return { id, queued: false, result: row.result, state: row.state };
    }
    await new Promise((r) => setTimeout(r, 120));
  }

  const finalRow = await db.outbox.get(id);
  return {
    id,
    queued: finalRow?.state !== 'applied' && finalRow?.state !== 'needs_attention' && finalRow?.state !== 'rejected',
    result: finalRow?.result,
    state: finalRow?.state ?? 'queued',
  };
}

/** Retry a rejected / needs_attention row manually after operator review. */
export async function retryOutboxCommand(id: string): Promise<void> {
  const db = getSyncDb();
  await db.outbox.update(id, {
    state: 'queued',
    next_try_at: 0,
    attempts: 0,
    last_error: undefined,
  });
  await notifyStatus();
  void drain();
}

/** Remove a local rejected/needs_attention outbox item (never deletes server records). */
export async function dismissOutboxCommand(id: string): Promise<void> {
  const db = getSyncDb();
  await db.outbox.delete(id);
  await notifyStatus();
}

/** Reset a failed local photo upload so it retries immediately (and flushes photo.attach). */
export async function retryFailedPhotoUpload(photoId: string): Promise<void> {
  const db = getSyncDb();
  await db.uploads.update(photoId, {
    state: 'saved',
    attempts: 0,
    hold_attach_until_release: false,
    next_try_at: 0,
    last_error: undefined,
  });
  await notifyStatus();
  if (!activeTransport) return;
  await drain();
  if (uploadDrainHook) {
    await uploadDrainHook();
    await drain();
  }
  await notifyStatus();
}

/** Remove a failed/queued local photo upload from this device queue. */
export async function dismissFailedPhotoUpload(photoId: string): Promise<void> {
  const db = getSyncDb();
  await db.uploads.delete(photoId);
  await notifyStatus();
}

/** Lightweight snapshot of local outbox and photo upload queues for the notification modal. */
export async function getSyncQueueDetails(): Promise<SyncQueueDetails> {
  const db = getSyncDb();
  const [needsAttentionRaw, pendingCommands, pendingUploadsRaw, appliedRaw] = await Promise.all([
    db.outbox.where('state').anyOf('needs_attention', 'rejected').sortBy('device_seq'),
    db.outbox.where('state').anyOf('queued', 'sending', 'retry').sortBy('device_seq'),
    db.uploads.where('state').anyOf('saved', 'uploading', 'uploaded', 'failed').toArray(),
    db.outbox.where('state').equals('applied').sortBy('device_seq'),
  ]);

  const pendingUploads: UploadQueueSummary[] = pendingUploadsRaw.map((row) => {
    const rest: Record<string, unknown> = { ...row };
    delete rest.blob;
    delete rest.blob_bytes;
    delete rest.thumb;
    return rest as UploadQueueSummary;
  });

  return {
    needsAttention: needsAttentionRaw.reverse(),
    pendingCommands,
    pendingUploads: pendingUploads.sort((a, b) => b.taken_at.localeCompare(a.taken_at)),
    recentApplied: appliedRaw.reverse().slice(0, 10),
  };
}

/** Manual sync trigger: release held/failed photos, drain commands, upload photos, then drain photo.attach. */
export async function triggerManualSync(): Promise<void> {
  const db = getSyncDb();
  const waitingRows = await db.uploads.where('state').anyOf('saved', 'failed').toArray();
  for (const row of waitingRows) {
    await db.uploads.update(row.photo_id, {
      hold_attach_until_release: false,
      next_try_at: 0,
      ...(row.state === 'failed' ? { attempts: 0, state: 'saved', last_error: undefined } : {}),
    });
  }
  await reconcileAppliedPhotoUploads();
  await drain();
  if (uploadDrainHook) {
    await uploadDrainHook();
    await drain();
  }
  await notifyStatus();
}

export async function drain(): Promise<void> {
  if (!activeTransport || deviceRevoked) return;
  const transport = activeTransport;

  await runWithSenderLock(async () => {
    const db = getSyncDb();

    // Recover any outbox rows left stuck in 'sending' from an iOS Safari suspension.
    const stuckSending = await db.outbox.where('state').equals('sending').toArray();
    for (const s of stuckSending) {
      await db.outbox.update(s.id, { state: 'queued', next_try_at: 0 });
    }

    while (!deviceRevoked) {
      const claim = await db.transaction('rw', db.outbox, async () => {
        const now = Date.now();
        const candidates = await db.outbox
          .where('state')
          .anyOf('queued', 'retry')
          .sortBy('device_seq');
        if (candidates.length === 0) return { kind: 'empty' as const };

        const inFlight = await db.outbox.where('state').equals('sending').primaryKeys();
        const pendingIds = new Set<string>([
          ...inFlight.map(String),
          ...candidates.map((c) => c.id),
        ]);

        // Respect explicit depends_on ordering without letting an unrelated retrying
        // command freeze newer Gate-In / Gate-Out / survey.submit / photo.attach commands.
        const ready = candidates.find((c) => {
          if (c.next_try_at > now) return false;
          const deps = c.depends_on ?? [];
          return deps.every((depId) => !pendingIds.has(depId));
        });

        if (!ready) {
          const earliestDue = Math.min(
            ...candidates.map((c) => (c.next_try_at > now ? c.next_try_at - now : 250))
          );
          return { kind: 'wait' as const, delayMs: Math.max(50, earliestDue) };
        }

        await db.outbox.update(ready.id, { state: 'sending' });
        return { kind: 'claimed' as const, row: ready };
      });

      if (claim.kind === 'empty') {
        await pruneOldApplied();
        // Run photo uploads strictly AFTER command outbox is empty.
        if (uploadDrainHook) {
          await uploadDrainHook();
        }
        await notifyStatus();
        return;
      }

      if (claim.kind === 'wait') {
        // Still allow independent photo uploads to make progress while delayed commands back off.
        if (uploadDrainHook) {
          await uploadDrainHook();
        }
        scheduleDrain(claim.delayMs);
        await notifyStatus();
        return;
      }

      const head = claim.row;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), RPC_TIMEOUT_MS);
      const t0 = Date.now();

      try {
        const envelope = toCommandEnvelope(head, cachedClockOffsetMs);
        const { data, error } = await transport.submitCommand(envelope, controller.signal);
        const rtt = Date.now() - t0;

        if (error) {
          if (error.status === 401) {
            const refreshed = await transport.refreshSession();
            await db.outbox.update(head.id, {
              state: 'retry',
              attempts: 0,
              next_try_at: refreshed ? Date.now() + 250 : Date.now() + 15_000,
              last_error: refreshed ? undefined : 'Session expired. Please sign in again.',
            });
            if (!refreshed) {
              await notifyStatus();
              return;
            }
            continue;
          }

          if (error.status === 403 && error.code === 'DEVICE_REVOKED') {
            deviceRevoked = true;
            await db.outbox.update(head.id, {
              state: 'retry',
              last_error: 'This phone was switched off by your manager',
            });
            await notifyStatus();
            return;
          }

          const backoff = computeBackoffMs(head.attempts);
          await db.outbox.update(head.id, {
            state: 'retry',
            attempts: head.attempts + 1,
            next_try_at: Date.now() + backoff,
            last_error: error.message ?? 'Connection issue — retrying automatically',
          });
          scheduleDrain(backoff);
          await notifyStatus();
          return;
        }

        if (!data) {
          const backoff = computeBackoffMs(head.attempts);
          await db.outbox.update(head.id, {
            state: 'retry',
            attempts: head.attempts + 1,
            next_try_at: Date.now() + backoff,
            last_error: 'Empty server response — retrying automatically',
          });
          scheduleDrain(backoff);
          await notifyStatus();
          return;
        }

        // Update clock offset using server_time corrected for half round-trip time.
        if (typeof data.server_time === 'string') {
          const serverMs = new Date(data.server_time).getTime();
          if (!Number.isNaN(serverMs)) {
            const deviceMidMs = t0 + rtt / 2;
            cachedClockOffsetMs = Math.round(deviceMidMs - serverMs);
            await setMetaValue('clock_offset_ms', cachedClockOffsetMs);
          }
        }

        if (data.status === 'applied') {
          await db.outbox.update(head.id, {
            state: 'applied',
            result: data,
            last_error: undefined,
          });
          if (head.type === 'photo.attach' && typeof head.payload.photo_id === 'string') {
            await db.uploads.update(head.payload.photo_id, {
              state: 'attached',
              last_error: undefined,
            });
          }
          transport.onApplied?.(head, data);
          await notifyStatus();
          continue;
        }

        if (data.status === 'waiting') {
          const backoff = computeBackoffMs(head.attempts);
          await db.outbox.update(head.id, {
            state: 'retry',
            attempts: head.attempts + 1,
            next_try_at: Date.now() + backoff,
          });
          scheduleDrain(backoff);
          await notifyStatus();
          return;
        }

        // Business refusals & special codes
        if (data.code === 'DEVICE_REVOKED') {
          deviceRevoked = true;
          await db.outbox.update(head.id, {
            state: 'retry',
            result: data,
            last_error: data.message ?? 'This phone was switched off by your manager',
          });
          await notifyStatus();
          return;
        }

        if (data.code === 'SCHEMA_TOO_OLD') {
          updateWaiting = true;
          await db.outbox.update(head.id, {
            state: 'retry',
            result: data,
            next_try_at: Date.now() + 60_000,
            last_error: 'Updating the app, your work is safe',
          });
          transport.onUpdateRequired?.();
          await notifyStatus();
          return;
        }

        // If storage object wasn't ready yet or mismatched, re-queue the local photo upload.
        if (
          head.type === 'photo.attach' &&
          (data.code === 'OBJECT_MISSING' || data.code === 'SIZE_MISMATCH') &&
          typeof head.payload.photo_id === 'string'
        ) {
          await db.uploads.update(head.payload.photo_id, {
            state: 'failed',
            storage_uploaded: false,
            next_try_at: Date.now() + 5_000,
            last_error: data.message ?? data.code,
          });
        }

        // Business refusal: stop retrying, move to Needs Attention, let unrelated commands proceed.
        await db.outbox.update(head.id, {
          state: 'needs_attention',
          result: data,
          last_error: data.message ?? data.code ?? 'Action rejected by server',
        });
        await notifyStatus();
      } catch (err) {
        const backoff = computeBackoffMs(head.attempts);
        await db.outbox.update(head.id, {
          state: 'retry',
          attempts: head.attempts + 1,
          next_try_at: Date.now() + backoff,
          last_error: err instanceof Error ? err.message : 'Network error — will retry',
        });
        scheduleDrain(backoff);
        await notifyStatus();
        return;
      } finally {
        clearTimeout(timeout);
      }
    }
  });
}

/**
 * Reconcile upload rows stuck in 'uploaded' whose photo.attach already applied,
 * and release any orphaned held/saved rows older than 2 minutes so iPhone photos never stall forever.
 */
async function reconcileAppliedPhotoUploads(): Promise<void> {
  const db = getSyncDb();
  const stuck = await db.uploads.where('state').equals('uploaded').toArray();
  for (const row of stuck) {
    if (!row.attach_command_id) continue;
    const cmd = await db.outbox.get(row.attach_command_id);
    if (cmd?.state === 'applied') {
      await db.uploads.update(row.photo_id, {
        state: 'attached',
        last_error: undefined,
      });
    }
  }

  const cutoffMs = Date.now() - 2 * 60_000;
  const heldRows = await db.uploads.where('state').anyOf('saved', 'failed').toArray();
  for (const row of heldRows) {
    const takenMs = new Date(row.taken_at).getTime();
    const isOld = Number.isNaN(takenMs) || takenMs <= cutoffMs;
    const isHeld =
      Boolean(row.hold_attach_until_release) || row.next_try_at > Date.now() + 60_000;
    if (isOld && isHeld) {
      await db.uploads.update(row.photo_id, {
        hold_attach_until_release: false,
        next_try_at: 0,
      });
    }
  }
}

const IDLE_HEALTH_PROBE_MS = 60_000;
const INITIAL_HEALTH_PROBE_DELAY_MS = 1_500;

/** Start browser wake triggers (online, visibilitychange, throttled health probe). */
export function startSyncLifecycle(): () => void {
  if (typeof window === 'undefined') return () => undefined;

  let lastHealthProbeAt = 0;

  const probeAndDrain = (force = false) => {
    void (async () => {
      if (!force && isCurrentlyOnline()) {
        const db = getSyncDb();
        const [outboxWaiting, uploadsWaiting] = await Promise.all([
          db.outbox.where('state').anyOf('queued', 'sending', 'retry').count(),
          db.uploads.where('state').anyOf('saved', 'uploading', 'failed').count(),
        ]);
        if (
          outboxWaiting === 0 &&
          uploadsWaiting === 0 &&
          Date.now() - lastHealthProbeAt < IDLE_HEALTH_PROBE_MS
        ) {
          return;
        }
      }
      lastHealthProbeAt = Date.now();
      const ok = await probeServerHealth();
      if (ok) void drain();
      void notifyStatus();
    })();
  };

  const onOnline = () => probeAndDrain(true);
  const onVisibility = () => {
    if (document.visibilityState === 'visible') {
      probeAndDrain(true);
    }
  };

  window.addEventListener('online', onOnline);
  window.addEventListener('pageshow', onOnline);
  document.addEventListener('visibilitychange', onVisibility);

  // Defer the first health probe slightly so it does not compete with initial Supabase queries.
  const initialProbeTimer = setTimeout(() => {
    probeAndDrain(true);
  }, INITIAL_HEALTH_PROBE_DELAY_MS);

  if (periodicTimer) clearInterval(periodicTimer);
  periodicTimer = setInterval(() => {
    probeAndDrain(false);
  }, 15_000);

  void reconcileAppliedPhotoUploads().then(() => notifyStatus());
  void drain();

  return () => {
    clearTimeout(initialProbeTimer);
    window.removeEventListener('online', onOnline);
    window.removeEventListener('pageshow', onOnline);
    document.removeEventListener('visibilitychange', onVisibility);
    if (periodicTimer) {
      clearInterval(periodicTimer);
      periodicTimer = null;
    }
    if (drainTimer) {
      clearTimeout(drainTimer);
      drainTimer = null;
    }
  };
}

/** Reset internal module state strictly for unit tests. */
export function resetSenderStateForTests(): void {
  deviceRevoked = false;
  updateWaiting = false;
  cachedClockOffsetMs = 0;
  activeTransport = null;
  uploadDrainHook = null;
  inTabDraining = false;
  inTabDrainAgain = false;
  activeDrainPromise = null;
  if (drainTimer) {
    clearTimeout(drainTimer);
    drainTimer = null;
  }
  if (periodicTimer) {
    clearInterval(periodicTimer);
    periodicTimer = null;
  }
}
