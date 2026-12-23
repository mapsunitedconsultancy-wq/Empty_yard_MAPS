import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  allocateOfflineDocNo,
  computeBackoffMs,
  drain,
  getClockOffsetMs,
  getSyncDb,
  getSyncStatus,
  isCurrentlyOnline,
  isDeviceRevoked,
  probeServerHealth,
  registerSyncTransport,
  resetSenderStateForTests,
  resetSyncDbForTests,
  subscribeDepot,
  syncSend,
  type CommandEnvelope,
  type DepotEvent,
} from './index';

describe('sync outbox & single-sender drain', () => {
  beforeEach(async () => {
    resetSenderStateForTests();
    await resetSyncDbForTests();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('writes to Dexie before sending, sends oldest-first, and keeps applied rows', async () => {
    const sent: CommandEnvelope[] = [];
    registerSyncTransport({
      submitCommand: async (cmd) => {
        sent.push(cmd);
        return {
          data: {
            status: 'applied',
            event_seq: cmd.device_seq,
            server_time: new Date().toISOString(),
          },
          error: null,
        };
      },
      refreshSession: async () => true,
    });

    const id1 = await syncSend('admin.ping', { note: 'one' }, { depotId: 'd-1' });
    const id2 = await syncSend('admin.ping', { note: 'two' }, { depotId: 'd-1' });
    expect(id1).not.toBe(id2);

    await drain();
    expect(sent.map((c) => c.id)).toEqual([id1, id2]);
    expect(sent.map((c) => c.device_seq)).toEqual([1, 2]);

    const status = await getSyncStatus();
    expect(status.queuedCount).toBe(0);
    expect(status.needsAttentionCount).toBe(0);
  });

  it('moves business rejections to needs_attention without blocking unrelated commands', async () => {
    const sentTypes: string[] = [];
    registerSyncTransport({
      submitCommand: async (cmd) => {
        sentTypes.push(cmd.type);
        if (cmd.type === 'yard.reserve_slot') {
          return {
            data: { status: 'rejected', code: 'SLOT_TAKEN', message: 'Slot is occupied' },
            error: null,
          };
        }
        return { data: { status: 'applied', event_seq: 1 }, error: null };
      },
      refreshSession: async () => true,
    });

    const badId = await syncSend('yard.reserve_slot', { slot: 'A-01-01' }, { depotId: 'd-1' });
    const okId = await syncSend('admin.ping', { note: 'ok' }, { depotId: 'd-1' });
    await drain();

    const db = getSyncDb();
    expect((await db.outbox.get(badId))?.state).toBe('needs_attention');
    expect((await db.outbox.get(okId))?.state).toBe('applied');
    expect(sentTypes).toEqual(['yard.reserve_slot', 'admin.ping']);
  });

  it('stops sending and preserves outbox on DEVICE_REVOKED', async () => {
    registerSyncTransport({
      submitCommand: async () => ({
        data: { status: 'rejected', code: 'DEVICE_REVOKED', message: 'Revoked' },
        error: null,
      }),
      refreshSession: async () => true,
    });

    const id = await syncSend('admin.ping', {}, { depotId: 'd-1', deviceId: 'dev-1' });
    await drain();

    expect(isDeviceRevoked()).toBe(true);
    const row = await getSyncDb().outbox.get(id);
    expect(row?.state).toBe('retry');
    expect(row?.last_error).toContain('Revoked');
  });

  it('computes clock offset from server_time and warns past 2 minutes', async () => {
    const tenMinBehind = new Date(Date.now() - 10 * 60_000).toISOString();
    registerSyncTransport({
      submitCommand: async () => ({
        data: { status: 'applied', event_seq: 1, server_time: tenMinBehind },
        error: null,
      }),
      refreshSession: async () => true,
    });

    await syncSend('admin.ping', {}, { depotId: 'd-1' });
    await drain();

    expect(Math.abs(getClockOffsetMs())).toBeGreaterThan(120_000);
    expect((await getSyncStatus()).clockSkewWarning).toBe(true);
  });

  it('allocates offline doc numbers and auto-requests next block at 80%', async () => {
    const db = getSyncDb();
    await db.numbers.put({
      doc_type: 'GP_IN',
      prefix: 'GP-IN-2612-',
      from_no: 1,
      next_no: 8,
      to_no: 10,
      requesting_more: false,
    });

    const docNo = await allocateOfflineDocNo('GP_IN', 'd-1', 'dev-1');
    expect(docNo).toBe('GP-IN-2612-0008');

    const queued = await db.outbox.toArray();
    expect(queued.some((q) => q.type === 'numbers.request_block')).toBe(true);
  });

  it('caps exponential backoff at 5 min with ±20% jitter', () => {
    expect(computeBackoffMs(0, () => 0.5)).toBe(1_000);
    expect(computeBackoffMs(3, () => 0.5)).toBe(8_000);
    expect(computeBackoffMs(20, () => 0.5)).toBe(300_000);
  });
});

describe('online health probe hysteresis', () => {
  it('marks offline only after 2 consecutive failures', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    await probeServerHealth('/api/health');
    expect(isCurrentlyOnline()).toBe(true);
    await probeServerHealth('/api/health');
    expect(isCurrentlyOnline()).toBe(false);

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }));
    await probeServerHealth('/api/health');
    expect(isCurrentlyOnline()).toBe(true);
    vi.unstubAllGlobals();
  });
});

describe('realtime snapshot buffer & gap fill', () => {
  it('buffers events before snapshot ready and gap-fills skipped sequences', async () => {
    await resetSyncDbForTests();
    const handlers = new Map<string, (msg: { event: string; payload: unknown }) => void>();
    const received: number[] = [];
    const rpcSpy = vi.fn().mockResolvedValue({
      data: [
        { seq: 2, type: 'survey.received' },
        { seq: 3, type: 'slot.placed' },
        { seq: 4, type: 'container.gated_in' },
      ] satisfies DepotEvent[],
      error: null,
    });

    const fakeChannel = {
      on: (_type: string, filter: { event: string }, cb: (msg: { event: string; payload: unknown }) => void) => {
        handlers.set(filter.event, cb);
        return fakeChannel;
      },
      subscribe: (cb: (status: string) => void) => {
        cb('SUBSCRIBED');
        return fakeChannel;
      },
      send: vi.fn(),
    };

    const fakeSupabase = {
      channel: () => fakeChannel,
      removeChannel: vi.fn(),
      rpc: rpcSpy,
    } as unknown as Parameters<typeof subscribeDepot>[0]['supabase'];

    const sub = subscribeDepot({
      supabase: fakeSupabase,
      depotId: 'd-1',
      onEvent: (ev) => received.push(ev.seq),
      onFullRefetch: vi.fn(),
    });

    // Event 4 arrives while snapshot is still loading (as_of_seq = 1)
    handlers.get('*')?.({ event: 'container.gated_in', payload: { seq: 4, type: 'container.gated_in' } });
    await sub.markSnapshotReady(1);

    expect(rpcSpy).toHaveBeenCalledWith('events_since', { p_depot: 'd-1', p_after: 1, p_limit: 2000 });
    expect(received).toEqual([2, 3, 4]);
    sub.unsubscribe();
  });
});
