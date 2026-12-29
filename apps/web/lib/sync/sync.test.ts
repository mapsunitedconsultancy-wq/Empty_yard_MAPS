import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockTusStart = vi.fn();

vi.mock('tus-js-client', () => {
  return {
    Upload: class MockTusUpload {
      private opts: {
        onError?: (err: Error) => void;
        onSuccess?: () => void;
      };
      constructor(_file: unknown, opts: { onError?: (err: Error) => void; onSuccess?: () => void }) {
        this.opts = opts;
      }
      start() {
        mockTusStart(this.opts);
      }
    },
  };
});

import {
  allocateOfflineDocNo,
  computeBackoffMs,
  configurePhotoUploader,
  dismissOutboxCommand,
  drain,
  drainPhotoUploads,
  getClockOffsetMs,
  getSyncDb,
  getSyncQueueDetails,
  getSyncStatus,
  isCurrentlyOnline,
  isDeviceRevoked,
  probeServerHealth,
  registerSyncTransport,
  releaseSurveyPhotos,
  resetPhotoUploaderForTests,
  resetSenderStateForTests,
  resetSyncDbForTests,
  retryFailedPhotoUpload,
  subscribeDepot,
  syncSend,
  waitForSurveyPhotosSynced,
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

  it('releases held survey photos with visit_id and marks upload attached when photo.attach applies', async () => {
    const db = getSyncDb();
    const photoId = 'p-1';
    await db.uploads.put({
      photo_id: photoId,
      depot_id: 'd-1',
      survey_id: 's-1',
      visit_id: null,
      slot_code: 'FRONT',
      stage: 'GATE_IN',
      source: 'phone',
      blob: new Blob(['img'], { type: 'image/jpeg' }),
      thumb: new Blob(['th'], { type: 'image/jpeg' }),
      sha256: 'abc',
      bytes: 3,
      taken_at: new Date().toISOString(),
      storage_path: 'd-1/2026/12/s-1/front-p-1.jpg',
      bytes_sent: 0,
      attempts: 0,
      next_try_at: Number.MAX_SAFE_INTEGER,
      state: 'saved',
    });

    const released = await releaseSurveyPhotos('s-1', 'v-1');
    expect(released).toBe(1);
    const afterRelease = await db.uploads.get(photoId);
    expect(afterRelease?.visit_id).toBe('v-1');
    expect(afterRelease?.next_try_at).toBe(0);

    await db.uploads.update(photoId, { state: 'uploaded', bytes_sent: 3 });
    registerSyncTransport({
      submitCommand: async () => ({
        data: { status: 'applied', event_seq: 9 },
        error: null,
      }),
      refreshSession: async () => true,
    });

    await syncSend(
      'photo.attach',
      { photo_id: photoId, survey_id: 's-1', visit_id: 'v-1', slot_code: 'FRONT', storage_path: 'd-1/2026/12/s-1/front-p-1.jpg' },
      { depotId: 'd-1' }
    );
    await drain();

    const afterAttach = await db.uploads.get(photoId);
    expect(afterAttach?.state).toBe('attached');
    const status = await getSyncStatus();
    expect(status.uploadsWaitingCount).toBe(0);
  });

  it('lists needs-attention details, dismisses outbox rows, and retries failed uploads', async () => {
    registerSyncTransport({
      submitCommand: async () => ({
        data: { status: 'rejected', code: 'NOT_ALLOWED', message: 'Role lacks permission' },
        error: null,
      }),
      refreshSession: async () => true,
    });

    const badId = await syncSend(
      'gate.in_complete',
      { container_no: 'MSKU9070323', slot_code: 'A-01-01', tier: 1 },
      { depotId: 'd-1' }
    );
    await drain();

    const db = getSyncDb();
    await db.uploads.put({
      photo_id: 'p-fail',
      depot_id: 'd-1',
      survey_id: 's-fail',
      visit_id: 'v-1',
      slot_code: 'REAR',
      stage: 'GATE_IN',
      source: 'phone',
      blob: new Blob(['img'], { type: 'image/jpeg' }),
      thumb: new Blob(['th'], { type: 'image/jpeg' }),
      sha256: 'def',
      bytes: 3,
      taken_at: new Date().toISOString(),
      storage_path: 'd-1/2026/12/s-fail/rear-p-fail.jpg',
      bytes_sent: 0,
      attempts: 2,
      next_try_at: Date.now() + 60_000,
      state: 'failed',
      last_error: 'Temporary network drop',
    });

    const details = await getSyncQueueDetails();
    expect(details.needsAttention).toHaveLength(1);
    expect(details.needsAttention[0]?.id).toBe(badId);
    expect(details.needsAttention[0]?.result?.code).toBe('NOT_ALLOWED');
    expect(details.needsAttention[0]?.last_error).toBe('Role lacks permission');
    expect(details.pendingUploads).toHaveLength(1);
    expect(details.pendingUploads[0]?.photo_id).toBe('p-fail');

    await dismissOutboxCommand(badId);
    expect((await getSyncStatus()).needsAttentionCount).toBe(0);

    // Clear active transport so retryFailedPhotoUpload's background drain() does not outlive the test.
    resetSenderStateForTests();
    await retryFailedPhotoUpload('p-fail');
    const retried = await db.uploads.get('p-fail');
    expect(retried?.state).toBe('saved');
    expect(retried?.next_try_at).toBe(0);
    expect(retried?.last_error).toBeUndefined();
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

describe('iOS WebKit photo upload fallback & deferred attach', () => {
  beforeEach(async () => {
    resetSenderStateForTests();
    resetPhotoUploaderForTests();
    await resetSyncDbForTests();
    mockTusStart.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    resetPhotoUploaderForTests();
  });

  it('falls back to Direct REST fetch with ArrayBuffer, apikey & x-upsert=false when TUS XHR aborts', async () => {
    mockTusStart.mockImplementation((opts: { onError?: (err: Error) => void }) => {
      opts.onError?.(
        new Error(
          'tus: failed to create upload, caused by [object XMLHttpRequestProgressEvent], originated from request (method: POST, url: https://proj.supabase.co/storage/v1/upload/resumable, response code: n/a, response text: n/a, request id: n/a)'
        )
      );
    });

    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => '{"Key":"photos/d-1/p-ios.jpg"}',
    });
    vi.stubGlobal('fetch', fetchSpy);

    const progressEvents: number[] = [];
    configurePhotoUploader({
      supabaseUrl: 'https://proj.supabase.co',
      supabaseAnonKey: 'anon-test-key',
      getAccessToken: async () => 'jwt-token-123',
      onProgress: (p) => progressEvents.push(p.pct),
    });

    registerSyncTransport({
      submitCommand: async (cmd) => ({
        data: { status: 'applied', event_seq: cmd.device_seq },
        error: null,
      }),
      refreshSession: async () => true,
    });

    const jpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]).buffer;
    const db = getSyncDb();
    await db.uploads.put({
      photo_id: 'p-ios',
      depot_id: 'd-1',
      survey_id: 's-ios',
      visit_id: 'v-ios',
      slot_code: 'doors_open',
      stage: 'GATE_IN',
      source: 'phone',
      blob: new Blob([jpegBytes], { type: 'image/jpeg' }),
      blob_bytes: jpegBytes,
      thumb: new Blob([new Uint8Array([1, 2])], { type: 'image/jpeg' }),
      sha256: 'deadbeef',
      bytes: jpegBytes.byteLength,
      taken_at: new Date().toISOString(),
      storage_path: 'd-1/2026/12/s-ios/doors_open-p-ios.jpg',
      bytes_sent: 0,
      storage_uploaded: false,
      attempts: 0,
      next_try_at: 0,
      state: 'saved',
    });

    await drainPhotoUploads();
    expect(mockTusStart).toHaveBeenCalledTimes(1);
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://proj.supabase.co/storage/v1/object/photos/d-1/2026/12/s-ios/doors_open-p-ios.jpg');
    expect(init.method).toBe('POST');
    expect(init.body).toBeInstanceOf(ArrayBuffer);
    const headers = init.headers as Record<string, string>;
    expect(headers.authorization).toBe('Bearer jwt-token-123');
    expect(headers.apikey).toBe('anon-test-key');
    expect(headers['x-upsert']).toBe('false');
    expect(progressEvents).toContain(100);

    await drain();
    const after = await db.uploads.get('p-ios');
    expect(after?.storage_uploaded).toBe(true);
    expect(after?.state).toBe('attached');
  });

  it('pre-uploads binary immediately while deferring photo.attach until releaseSurveyPhotos + waitForSurveyPhotosSynced', async () => {
    mockTusStart.mockImplementation((opts: { onSuccess?: () => void }) => {
      opts.onSuccess?.();
    });

    const sentCmds: CommandEnvelope[] = [];
    registerSyncTransport({
      submitCommand: async (cmd) => {
        sentCmds.push(cmd);
        return { data: { status: 'applied', event_seq: cmd.device_seq }, error: null };
      },
      refreshSession: async () => true,
    });

    configurePhotoUploader({
      supabaseUrl: 'https://proj.supabase.co',
      supabaseAnonKey: 'anon-test-key',
      getAccessToken: async () => 'jwt-token-123',
    });

    const jpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 9, 8, 7]).buffer;
    const db = getSyncDb();
    await db.uploads.put({
      photo_id: 'p-pre',
      depot_id: 'd-1',
      survey_id: 's-pre',
      visit_id: null,
      slot_code: 'right_side',
      stage: 'GATE_IN',
      source: 'phone',
      blob: new Blob([jpegBytes], { type: 'image/jpeg' }),
      blob_bytes: jpegBytes,
      thumb: new Blob([new Uint8Array([1])], { type: 'image/jpeg' }),
      sha256: 'cafebabe',
      bytes: jpegBytes.byteLength,
      taken_at: new Date().toISOString(),
      storage_path: 'd-1/2026/12/s-pre/right_side-p-pre.jpg',
      bytes_sent: 0,
      storage_uploaded: false,
      hold_attach_until_release: true,
      attempts: 0,
      next_try_at: 0,
      state: 'saved',
    });

    // Background upload runs while surveyor is still walking around the container
    await drainPhotoUploads();
    const afterPre = await db.uploads.get('p-pre');
    expect(mockTusStart).toHaveBeenCalledTimes(1);
    expect(afterPre?.storage_uploaded).toBe(true);
    expect(afterPre?.state).toBe('saved');
    expect(sentCmds).toHaveLength(0);

    // On Submit, stamp real visit_id and flush photo.attach WITHOUT re-uploading binary
    await releaseSurveyPhotos('s-pre', 'v-real');
    const syncRes = await waitForSurveyPhotosSynced('s-pre', { timeoutMs: 5_000 });
    expect(syncRes).toEqual({ uploaded: 1, failed: 0, total: 1 });
    expect(mockTusStart).toHaveBeenCalledTimes(1);
    expect(sentCmds).toHaveLength(1);
    expect(sentCmds[0]?.type).toBe('photo.attach');
    expect(sentCmds[0]?.payload.visit_id).toBe('v-real');
  });

  it('does not block newer Gate-In / Gate-Out commands behind an unrelated retrying command', async () => {
    const sentTypes: string[] = [];
    registerSyncTransport({
      submitCommand: async (cmd) => {
        sentTypes.push(cmd.type);
        return { data: { status: 'applied', event_seq: cmd.device_seq }, error: null };
      },
      refreshSession: async () => true,
    });

    const db = getSyncDb();
    const olderRetryId = crypto.randomUUID();
    await db.outbox.put({
      id: olderRetryId,
      device_seq: 1,
      depot_id: 'd-1',
      device_id: null,
      type: 'yard.block_slot',
      schema_version: 1,
      payload: { slot_code: 'A-01' },
      depends_on: [],
      created_at: new Date().toISOString(),
      next_try_at: Date.now() + 120_000, // backed off for 2 minutes
      attempts: 3,
      state: 'retry',
      last_error: 'Temporary error',
    });

    await db.outbox.put({
      id: crypto.randomUUID(),
      device_seq: 2,
      depot_id: 'd-1',
      device_id: null,
      type: 'survey.submit',
      schema_version: 1,
      payload: { kind: 'gate_out', visit_id: 'v-2' },
      depends_on: [],
      created_at: new Date().toISOString(),
      next_try_at: 0,
      attempts: 0,
      state: 'queued',
    });

    await drain();
    expect(sentTypes).toEqual(['survey.submit']);
    const stillRetrying = await db.outbox.get(olderRetryId);
    expect(stillRetrying?.state).toBe('retry');
  });

  it('attaches immediately when releaseSurveyPhotos runs while binary upload is mid-flight', async () => {
    const sentCmds: CommandEnvelope[] = [];
    registerSyncTransport({
      submitCommand: async (cmd) => {
        sentCmds.push(cmd);
        return { data: { status: 'applied', event_seq: cmd.device_seq }, error: null };
      },
      refreshSession: async () => true,
    });

    configurePhotoUploader({
      supabaseUrl: 'https://proj.supabase.co',
      supabaseAnonKey: 'anon-test-key',
      getAccessToken: async () => 'jwt-token-123',
    });

    mockTusStart.mockImplementation((opts: { onSuccess?: () => void }) => {
      setTimeout(() => opts.onSuccess?.(), 40);
    });

    const jpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 4, 5, 6]).buffer;
    const db = getSyncDb();
    await db.uploads.put({
      photo_id: 'p-race',
      depot_id: 'd-1',
      survey_id: 's-race',
      visit_id: null,
      slot_code: 'FRONT',
      stage: 'GATE_IN',
      source: 'phone',
      blob: new Blob([jpegBytes], { type: 'image/jpeg' }),
      blob_bytes: jpegBytes,
      thumb: new Blob([new Uint8Array([1])], { type: 'image/jpeg' }),
      sha256: 'feedface',
      bytes: jpegBytes.byteLength,
      taken_at: new Date().toISOString(),
      storage_path: 'd-1/2026/12/s-race/FRONT-p-race.jpg',
      bytes_sent: 0,
      storage_uploaded: false,
      hold_attach_until_release: true,
      attempts: 0,
      next_try_at: 0,
      state: 'saved',
    });

    const uploadPromise = drainPhotoUploads();
    // Simulate surveyor pressing Submit while JPEG #1 is still uploading
    await new Promise((r) => setTimeout(r, 10));
    await releaseSurveyPhotos('s-race', 'v-race');
    await uploadPromise;
    await drain();

    const rowAfter = await db.uploads.get('p-race');
    expect(mockTusStart).toHaveBeenCalledTimes(1);
    expect(rowAfter?.last_error).toBeUndefined();
    expect(sentCmds).toHaveLength(1);
    expect(sentCmds[0]?.type).toBe('photo.attach');
    expect(sentCmds[0]?.payload.visit_id).toBe('v-race');
  });
});
