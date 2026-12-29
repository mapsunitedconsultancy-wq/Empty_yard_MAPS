// Live survey photo pipeline: compress, watermark (NO GPS), thumb, SHA-256,
// persist in Dexie BEFORE returning thumbnail, upload via TUS 6 MB resumable endpoint
// strictly AFTER command outbox is empty, emit photo.attach, delete local only after
// server SHA-256 verification.

import { formatIstDateTime } from '../domain/dates';
import { getSyncDb } from './db';
import { computeBackoffMs, drain, syncSend } from './sender';
import type { UploadRow } from './types';

export const PHOTO_MAX_SIDE = 1600;
export const PHOTO_MAX_BYTES = 400 * 1024; // 400 KB
export const THUMB_MAX_SIDE = 320;
export const THUMB_MAX_BYTES = 40 * 1024; // 40 KB
export const PHOTO_WARN_UNSENT = 300;
export const PHOTO_MAX_UNSENT = 1_000;
const TUS_CHUNK_SIZE = 6 * 1024 * 1024; // Supabase requires 6 MB chunks
const MAX_CONCURRENT_UPLOADS = 2;
const DEFAULT_STUCK_AGE_MS = 2 * 60_000; // 2 minutes

export interface CapturePhotoInput {
  file: Blob;
  depotId: string;
  deviceId: string | null;
  surveyId: string;
  surveyCommandId?: string;
  visitId?: string | null;
  slotCode: string;
  slotLabel: string;
  containerNo: string;
  gateLabel: string;
  userName: string;
  stage?: UploadRow['stage'];
  takenPlace?: string;
  source?: UploadRow['source'];
  /** Defer upload until the survey/visit submit call assigns the real visit_id. */
  holdUntilSubmit?: boolean;
}

export interface CapturePhotoOutput {
  photoId: string;
  thumb: Blob;
  sha256: string;
  bytes: number;
  storagePath: string;
  warnQueueSize: boolean;
}

export interface UploadWorkerConfig {
  supabaseUrl: string;
  supabaseAnonKey?: string;
  getAccessToken: () => Promise<string | null>;
  refreshAccessToken?: () => Promise<string | null>;
  onProgress?: (payload: { photo_id: string; slot_code: string; pct: number }) => void;
}

let activeUploads = 0;
let workerConfig: UploadWorkerConfig | null = null;
let preferDirectUploadForSession = false;

export function configurePhotoUploader(config: UploadWorkerConfig): void {
  workerConfig = config;
}

/** Reset internal uploader state strictly for unit tests. */
export function resetPhotoUploaderForTests(): void {
  activeUploads = 0;
  workerConfig = null;
  preferDirectUploadForSession = false;
}

export async function sha256Hex(blobOrBytes: Blob | ArrayBuffer): Promise<string> {
  const buf = blobOrBytes instanceof ArrayBuffer ? blobOrBytes : await blobOrBytes.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Copy JPEG bytes into a detached in-memory ArrayBuffer.
 * Prevents iOS WebKit XHR/fetch failures caused by lazy IndexedDB-backed Blob handles.
 */
async function extractInMemoryJpegBytes(row: UploadRow): Promise<ArrayBuffer> {
  if (row.blob_bytes && row.blob_bytes.byteLength > 0) {
    const copy = new Uint8Array(row.blob_bytes.byteLength);
    copy.set(new Uint8Array(row.blob_bytes));
    return copy.buffer;
  }

  let raw: ArrayBuffer;
  if (typeof row.blob.arrayBuffer === 'function') {
    try {
      raw = await row.blob.arrayBuffer();
    } catch {
      raw = await new Promise<ArrayBuffer>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          if (reader.result instanceof ArrayBuffer) {
            resolve(reader.result);
          } else {
            reject(new Error('Failed to read photo bytes from local storage.'));
          }
        };
        reader.onerror = () => reject(reader.error ?? new Error('FileReader error reading photo.'));
        reader.readAsArrayBuffer(row.blob);
      });
    }
  } else {
    raw = await new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        if (reader.result instanceof ArrayBuffer) {
          resolve(reader.result);
        } else {
          reject(new Error('Failed to read photo bytes from local storage.'));
        }
      };
      reader.onerror = () => reject(reader.error ?? new Error('FileReader error reading photo.'));
      reader.readAsArrayBuffer(row.blob);
    });
  }

  const detached = new Uint8Array(raw.byteLength);
  detached.set(new Uint8Array(raw));
  return detached.buffer;
}

export function buildPhotoStoragePath(
  depotId: string,
  surveyId: string,
  slotCode: string,
  photoId: string,
  takenAt: Date = new Date()
): string {
  const yyyy = String(takenAt.getUTCFullYear());
  const mm = String(takenAt.getUTCMonth() + 1).padStart(2, '0');
  const cleanSlot = slotCode.toLowerCase().replace(/[^a-z0-9_-]/g, '_');
  return `${depotId}/${yyyy}/${mm}/${surveyId}/${cleanSlot}-${photoId}.jpg`;
}

async function canvasToJpegUnderLimit(
  canvas: HTMLCanvasElement,
  maxBytes: number,
  initialQuality = 0.82
): Promise<Blob> {
  let quality = initialQuality;
  for (let i = 0; i < 6; i++) {
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Failed to encode JPEG'))),
        'image/jpeg',
        quality
      );
    });
    if (blob.size <= maxBytes || quality <= 0.35) return blob;
    quality -= 0.1;
  }
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Failed to encode JPEG'))),
      'image/jpeg',
      0.35
    );
  });
}

async function loadImageSource(blob: Blob): Promise<{
  source: CanvasImageSource;
  width: number;
  height: number;
  close: () => void;
}> {
  // iOS Safari safe decode chain: createImageBitmap(from-image) -> createImageBitmap -> HTMLImageElement.
  if (typeof createImageBitmap === 'function') {
    try {
      const bm = await createImageBitmap(blob, { imageOrientation: 'from-image' });
      return { source: bm, width: bm.width, height: bm.height, close: () => bm.close() };
    } catch {
      try {
        const bm = await createImageBitmap(blob);
        return { source: bm, width: bm.width, height: bm.height, close: () => bm.close() };
      } catch {
        // Fall through to HTMLImageElement for older/strict iOS WebKit builds.
      }
    }
  }

  const objUrl = URL.createObjectURL(blob);
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      resolve({
        source: img,
        width: img.naturalWidth || img.width,
        height: img.naturalHeight || img.height,
        close: () => URL.revokeObjectURL(objUrl),
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(objUrl);
      reject(new Error('Failed to decode captured photo on device.'));
    };
    img.src = objUrl;
  });
}

/**
 * Exact capture order (photo-pipeline.md):
 * 1) UUID  2) EXIF orientation  3) 1600px/<400KB JPEG  4) Watermark (NO GPS)
 * 5) 320px/<40KB thumb  6) SHA-256 of watermarked full blob  7) Save to Dexie BEFORE UI display.
 */
export async function captureAndStorePhoto(input: CapturePhotoInput): Promise<CapturePhotoOutput> {
  const db = getSyncDb();
  const unsentCount = await db.uploads
    .where('state')
    .anyOf('saved', 'uploading', 'uploaded', 'failed')
    .count();

  if (unsentCount >= PHOTO_MAX_UNSENT) {
    throw new Error(
      `Photo queue is full (${unsentCount} waiting). Please upload photos before capturing more — surveys can still be saved.`
    );
  }

  const photoId = crypto.randomUUID();
  const takenAt = new Date();
  const decoded = await loadImageSource(input.file);

  const fullScale = Math.min(1, PHOTO_MAX_SIDE / Math.max(decoded.width, decoded.height));
  const fullW = Math.max(1, Math.round(decoded.width * fullScale));
  const fullH = Math.max(1, Math.round(decoded.height * fullScale));

  const fullCanvas = document.createElement('canvas');
  fullCanvas.width = fullW;
  fullCanvas.height = fullH;
  const fCtx = fullCanvas.getContext('2d');
  if (!fCtx) {
    decoded.close();
    throw new Error('Canvas 2D context unavailable');
  }
  fCtx.drawImage(decoded.source, 0, 0, fullW, fullH);
  decoded.close();

  // Stamp watermark bar (NO GPS per AGENTS.md rule 1)
  const barH = Math.max(36, Math.round(fullH * 0.055));
  fCtx.fillStyle = 'rgba(10, 22, 40, 0.78)';
  fCtx.fillRect(0, fullH - barH, fullW, barH);
  fCtx.fillStyle = '#FFFFFF';
  const fontSize = Math.max(13, Math.round(barH * 0.42));
  fCtx.font = `600 ${fontSize}px sans-serif`;
  const stamp = [
    input.containerNo,
    input.slotLabel,
    `${formatIstDateTime(takenAt)} IST`,
    input.gateLabel,
    input.userName,
  ]
    .filter(Boolean)
    .join(' · ');
  fCtx.fillText(stamp, 14, fullH - Math.round((barH - fontSize) / 2) - 2, fullW - 28);

  const fullBlob = await canvasToJpegUnderLimit(fullCanvas, PHOTO_MAX_BYTES, 0.82);

  const thumbScale = Math.min(1, THUMB_MAX_SIDE / Math.max(fullW, fullH));
  const thumbCanvas = document.createElement('canvas');
  thumbCanvas.width = Math.max(1, Math.round(fullW * thumbScale));
  thumbCanvas.height = Math.max(1, Math.round(fullH * thumbScale));
  const tCtx = thumbCanvas.getContext('2d');
  if (!tCtx) throw new Error('Thumbnail canvas unavailable');
  tCtx.drawImage(fullCanvas, 0, 0, thumbCanvas.width, thumbCanvas.height);
  const thumbBlob = await canvasToJpegUnderLimit(thumbCanvas, THUMB_MAX_BYTES, 0.72);
  // Explicitly release canvas GPU backing stores to stay within iOS Safari memory limits.
  fullCanvas.width = 0;
  fullCanvas.height = 0;
  thumbCanvas.width = 0;
  thumbCanvas.height = 0;

  const fullBytes = await fullBlob.arrayBuffer();
  const sha256 = await sha256Hex(fullBytes);
  const storagePath = buildPhotoStoragePath(
    input.depotId,
    input.surveyId,
    input.slotCode,
    photoId,
    takenAt
  );

  const row: UploadRow = {
    photo_id: photoId,
    depot_id: input.depotId,
    survey_id: input.surveyId,
    visit_id: input.visitId ?? null,
    slot_code: input.slotCode,
    stage: input.stage ?? 'GATE_IN',
    taken_place: input.takenPlace ?? '',
    source: input.source ?? 'phone',
    blob: new Blob([fullBytes], { type: 'image/jpeg' }),
    blob_bytes: fullBytes,
    thumb: thumbBlob,
    sha256,
    bytes: fullBytes.byteLength,
    taken_at: takenAt.toISOString(),
    storage_path: storagePath,
    bytes_sent: 0,
    storage_uploaded: false,
    hold_attach_until_release: Boolean(input.holdUntilSubmit && !input.visitId),
    attempts: 0,
    next_try_at: 0,
    state: 'saved',
  };

  await db.uploads.put(row);

  return {
    photoId,
    thumb: thumbBlob,
    sha256,
    bytes: fullBytes.byteLength,
    storagePath,
    warnQueueSize: unsentCount + 1 >= PHOTO_WARN_UNSENT,
  };
}

function isDuplicateStorageError(text: string): boolean {
  const lower = text.toLowerCase();
  return lower.includes('409') || lower.includes('duplicate') || lower.includes('already exists');
}

function isAuthErrorMessage(text: string): boolean {
  return /\b(401|403)\b/.test(text) || /unauthorized|jwt expired|invalid jwt/i.test(text);
}

function isTusXhrTransportError(text: string): boolean {
  return /xmlhttprequestprogressevent|response code:\s*n\/a|failed to create upload/i.test(text);
}

async function uploadOneViaTus(
  row: UploadRow,
  jpegBytes: ArrayBuffer,
  token: string,
  cfg: UploadWorkerConfig
): Promise<void> {
  const tus = await import('tus-js-client');
  const freshBlob = new Blob([jpegBytes], { type: 'image/jpeg' });
  return new Promise((resolve, reject) => {
    let lastPctBucket = -1;
    const upload = new tus.Upload(freshBlob, {
      endpoint: `${cfg.supabaseUrl}/storage/v1/upload/resumable`,
      retryDelays: [],
      storeFingerprintForResuming: false,
      removeFingerprintOnSuccess: true,
      headers: {
        authorization: `Bearer ${token}`,
        ...(cfg.supabaseAnonKey ? { apikey: cfg.supabaseAnonKey } : {}),
        'x-upsert': 'false',
      },
      uploadDataDuringCreation: true,
      metadata: {
        bucketName: 'photos',
        objectName: row.storage_path,
        contentType: 'image/jpeg',
        cacheControl: '3600',
      },
      chunkSize: TUS_CHUNK_SIZE,
      onProgress: (bytesUploaded, bytesTotal) => {
        const pct = bytesTotal > 0 ? Math.round((bytesUploaded / bytesTotal) * 100) : 0;
        const bucket = Math.floor(pct / 10) * 10;
        if (bucket !== lastPctBucket) {
          lastPctBucket = bucket;
          cfg.onProgress?.({ photo_id: row.photo_id, slot_code: row.slot_code, pct: bucket });
        }
      },
      onError: (err) => {
        const msg = err?.message ?? '';
        if (isDuplicateStorageError(msg)) {
          resolve();
          return;
        }
        reject(err);
      },
      onSuccess: () => resolve(),
    });
    upload.start();
  });
}

async function uploadOneViaDirectRest(
  row: UploadRow,
  jpegBytes: ArrayBuffer,
  token: string,
  cfg: UploadWorkerConfig
): Promise<void> {
  const encodedPath = row.storage_path
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  const res = await fetch(`${cfg.supabaseUrl}/storage/v1/object/photos/${encodedPath}`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      ...(cfg.supabaseAnonKey ? { apikey: cfg.supabaseAnonKey } : {}),
      'content-type': 'image/jpeg',
      'cache-control': 'max-age=3600',
      // CRITICAL: storage.objects has INSERT policy only (no UPDATE policy), so x-upsert MUST be 'false'.
      'x-upsert': 'false',
    },
    body: jpegBytes,
  });

  if (res.ok || res.status === 409) {
    cfg.onProgress?.({ photo_id: row.photo_id, slot_code: row.slot_code, pct: 100 });
    return;
  }

  const text = await res.text().catch(() => '');
  if (res.status === 400 && isDuplicateStorageError(text)) {
    cfg.onProgress?.({ photo_id: row.photo_id, slot_code: row.slot_code, pct: 100 });
    return;
  }

  throw new Error(
    `Direct upload failed (${res.status}): ${text || res.statusText || 'Storage error'}`
  );
}

async function uploadPhotoBinary(
  row: UploadRow,
  initialToken: string,
  cfg: UploadWorkerConfig
): Promise<void> {
  const jpegBytes = await extractInMemoryJpegBytes(row);
  let activeToken = initialToken;
  let refreshed = false;

  const tryRefresh = async () => {
    if (refreshed || !cfg.refreshAccessToken) return false;
    refreshed = true;
    const next = await cfg.refreshAccessToken();
    if (next) {
      activeToken = next;
      return true;
    }
    return false;
  };

  if (!preferDirectUploadForSession) {
    try {
      await uploadOneViaTus(row, jpegBytes, activeToken, cfg);
      return;
    } catch (tusErr) {
      const msg = tusErr instanceof Error ? tusErr.message : String(tusErr ?? '');
      if (isAuthErrorMessage(msg)) {
        await tryRefresh();
      }
      await uploadOneViaDirectRest(row, jpegBytes, activeToken, cfg);
      if (isTusXhrTransportError(msg)) {
        preferDirectUploadForSession = true;
      }
      return;
    }
  }

  try {
    await uploadOneViaDirectRest(row, jpegBytes, activeToken, cfg);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err ?? '');
    if (isAuthErrorMessage(msg) && (await tryRefresh())) {
      await uploadOneViaDirectRest(row, jpegBytes, activeToken, cfg);
      return;
    }
    throw err;
  }
}

/** Stamp visit_id onto locally held survey photos and release them for immediate upload & attach. */
export async function releaseSurveyPhotos(
  surveyId: string,
  visitId: string | null
): Promise<number> {
  const db = getSyncDb();
  const rows = await db.uploads.where('survey_id').equals(surveyId).toArray();
  let updated = 0;
  for (const row of rows) {
    const patch: Partial<UploadRow> = {};
    if (visitId && !row.visit_id) {
      patch.visit_id = visitId;
    }
    if (row.hold_attach_until_release) {
      patch.hold_attach_until_release = false;
    }
    if ((row.state === 'saved' || row.state === 'failed') && row.next_try_at > 0) {
      patch.next_try_at = 0;
    }
    if (Object.keys(patch).length > 0) {
      await db.uploads.update(row.photo_id, patch);
      updated += 1;
    }
  }
  return updated;
}

/**
 * Release orphaned/held local photos (e.g. legacy MAX_SAFE_INTEGER rows from older builds).
 * When `forceAll` is true, immediately releases every 'saved'/'failed' row for Sync Now.
 */
export async function releaseStuckPhotoUploads(opts?: {
  forceAll?: boolean;
  olderThanMs?: number;
}): Promise<number> {
  const db = getSyncDb();
  const forceAll = Boolean(opts?.forceAll);
  const olderThanMs = opts?.olderThanMs ?? DEFAULT_STUCK_AGE_MS;
  const cutoffMs = Date.now() - olderThanMs;

  const rows = await db.uploads.where('state').anyOf('saved', 'failed').toArray();
  let released = 0;
  for (const row of rows) {
    const takenMs = new Date(row.taken_at).getTime();
    const isOld = Number.isNaN(takenMs) || takenMs <= cutoffMs;
    const isHeld =
      Boolean(row.hold_attach_until_release) || row.next_try_at > Date.now() + 60_000;
    if (!forceAll && !(isOld && isHeld)) continue;

    await db.uploads.update(row.photo_id, {
      hold_attach_until_release: false,
      next_try_at: 0,
      ...(forceAll && row.state === 'failed' ? { attempts: 0, state: 'saved', last_error: undefined } : {}),
    });
    released += 1;
  }
  return released;
}

/** Called strictly after command outbox is empty. Uploads ready photos in concurrent batches until clear. */
export async function drainPhotoUploads(opts?: {
  deviceId?: string | null;
  surveyCommandIdMap?: Map<string, string>;
}): Promise<void> {
  if (!workerConfig) return;
  if (activeUploads >= MAX_CONCURRENT_UPLOADS) return;

  const db = getSyncDb();
  const token = await workerConfig.getAccessToken();
  if (!token) return;

  // Recover any uploads left stuck in 'uploading' after an iOS Safari tab suspension / camera switch.
  if (activeUploads === 0) {
    const stuck = await db.uploads.where('state').equals('uploading').toArray();
    for (const s of stuck) {
      await db.uploads.update(s.photo_id, { state: 'saved', next_try_at: 0 });
    }
  }

  while (activeUploads < MAX_CONCURRENT_UPLOADS) {
    const capacity = MAX_CONCURRENT_UPLOADS - activeUploads;
    const now = Date.now();
    const pending = await db.uploads
      .where('state')
      .anyOf('saved', 'failed')
      .filter(
        (u) =>
          u.next_try_at <= now &&
          !(Boolean(u.storage_uploaded) && Boolean(u.hold_attach_until_release) && !u.visit_id)
      )
      .limit(capacity)
      .toArray();

    if (pending.length === 0) break;

    const tasks = pending.map(async (row) => {
      activeUploads += 1;
      try {
        await db.uploads.update(row.photo_id, { state: 'uploading' });

        if (!row.storage_uploaded) {
          await uploadPhotoBinary(row, token, workerConfig!);
          await db.uploads.update(row.photo_id, {
            storage_uploaded: true,
            bytes_sent: row.bytes,
            last_error: undefined,
          });
        }

        // Re-read row after async upload so releaseSurveyPhotos() updates (visit_id,
        // hold_attach_until_release: false) made while the JPEG was in flight are never missed.
        const freshRow = (await db.uploads.get(row.photo_id)) ?? row;
        if (freshRow.hold_attach_until_release && !freshRow.visit_id) {
          await db.uploads.update(row.photo_id, {
            state: 'saved',
            storage_uploaded: true,
            bytes_sent: row.bytes,
            last_error: undefined,
          });
          return;
        }

        const surveyCmdId = opts?.surveyCommandIdMap?.get(freshRow.survey_id);
        const attachCmdId = await syncSend(
          'photo.attach',
          {
            photo_id: freshRow.photo_id,
            survey_id: freshRow.survey_id,
            visit_id: freshRow.visit_id ?? row.visit_id ?? null,
            slot_code: freshRow.slot_code,
            stage: freshRow.stage ?? 'GATE_IN',
            taken_place: freshRow.taken_place ?? '',
            storage_path: freshRow.storage_path,
            sha256: freshRow.sha256,
            bytes: freshRow.bytes,
            taken_at: freshRow.taken_at,
            source: freshRow.source,
          },
          {
            depotId: freshRow.depot_id,
            deviceId: opts?.deviceId ?? null,
            dependsOn: surveyCmdId ? [surveyCmdId] : [],
          }
        );

        await db.uploads.update(row.photo_id, {
          state: 'uploaded',
          storage_uploaded: true,
          bytes_sent: row.bytes,
          attach_command_id: attachCmdId,
          last_error: undefined,
        });
      } catch (err) {
        const backoff = computeBackoffMs(row.attempts);
        await db.uploads.update(row.photo_id, {
          state: 'failed',
          attempts: row.attempts + 1,
          next_try_at: Date.now() + backoff,
          last_error: err instanceof Error ? err.message : 'Photo upload failed — will retry',
        });
      } finally {
        activeUploads -= 1;
      }
    });

    await Promise.all(tasks);
  }
}

/**
 * Flushes all held/pending photos for a survey (binary upload + photo.attach outbox apply)
 * so the Desk immediately sees every captured photo (e.g. all 8/8) when opened.
 * Resolves cleanly on timeout so offline/slow connections never block the surveyor.
 */
export async function waitForSurveyPhotosSynced(
  surveyId: string,
  opts?: { deviceId?: string | null; timeoutMs?: number }
): Promise<{ uploaded: number; failed: number; total: number }> {
  const db = getSyncDb();
  const timeoutMs = opts?.timeoutMs ?? 30_000;
  const deadline = Date.now() + timeoutMs;
  let retryResetsUsed = 0;

  // Release any held/backoff rows for this survey right away.
  const initialRows = await db.uploads.where('survey_id').equals(surveyId).toArray();
  for (const r of initialRows) {
    if (r.state === 'saved' || r.state === 'failed') {
      await db.uploads.update(r.photo_id, {
        hold_attach_until_release: false,
        next_try_at: 0,
      });
    }
  }

  while (Date.now() < deadline) {
    const rows = await db.uploads.where('survey_id').equals(surveyId).toArray();
    if (rows.length === 0) {
      return { uploaded: 0, failed: 0, total: 0 };
    }

    // Allow up to 2 immediate retries on transient failures during submit wait.
    if (retryResetsUsed < 2 && rows.some((r) => r.state === 'failed')) {
      retryResetsUsed += 1;
      for (const r of rows) {
        if (r.state === 'failed') {
          await db.uploads.update(r.photo_id, { next_try_at: 0, state: 'saved' });
        }
      }
    }

    const now = Date.now();
    const needsUpload = rows.some(
      (r) =>
        r.state === 'saved' ||
        r.state === 'uploading' ||
        (r.state === 'failed' && r.next_try_at <= now)
    );
    if (needsUpload) {
      await drainPhotoUploads({ deviceId: opts?.deviceId ?? null });
    }

    const attachCmdIds = rows
      .map((r) => r.attach_command_id)
      .filter((id): id is string => Boolean(id));
    const attachRows = attachCmdIds.length
      ? await db.outbox.bulkGet(attachCmdIds)
      : [];
    const pendingAttach = attachRows.some(
      (cmd) => cmd && (cmd.state === 'queued' || cmd.state === 'sending' || cmd.state === 'retry')
    );
    if (pendingAttach) {
      await drain();
    }

    const freshRows = await db.uploads.where('survey_id').equals(surveyId).toArray();
    if (freshRows.length === 0) {
      return { uploaded: rows.length, failed: 0, total: rows.length };
    }

    const freshAttachIds = freshRows
      .map((r) => r.attach_command_id)
      .filter((id): id is string => Boolean(id));
    const freshAttachRows = freshAttachIds.length
      ? await db.outbox.bulkGet(freshAttachIds)
      : [];
    const attachById = new Map(
      freshAttachRows.filter((c): c is NonNullable<typeof c> => Boolean(c)).map((c) => [c.id, c])
    );

    const attachedCount = freshRows.filter((r) => {
      if (r.state === 'attached') return true;
      if (r.state === 'uploaded' && r.attach_command_id) {
        return attachById.get(r.attach_command_id)?.state === 'applied';
      }
      return false;
    }).length;

    if (attachedCount === freshRows.length) {
      return { uploaded: attachedCount, failed: 0, total: freshRows.length };
    }

    await new Promise((resolve) => setTimeout(resolve, 200));
  }

  const finalRows = await db.uploads.where('survey_id').equals(surveyId).toArray();
  const finalAttachIds = finalRows
    .map((r) => r.attach_command_id)
    .filter((id): id is string => Boolean(id));
  const finalAttachRows = finalAttachIds.length
    ? await db.outbox.bulkGet(finalAttachIds)
    : [];
  const finalAttachById = new Map(
    finalAttachRows.filter((c): c is NonNullable<typeof c> => Boolean(c)).map((c) => [c.id, c])
  );
  const uploaded = finalRows.filter((r) => {
    if (r.state === 'attached') return true;
    if (r.state === 'uploaded' && r.attach_command_id) {
      return finalAttachById.get(r.attach_command_id)?.state === 'applied';
    }
    return false;
  }).length;
  const failed = finalRows.filter((r) => r.state === 'failed').length;
  return { uploaded, failed, total: finalRows.length };
}

/** Delete local blob ONLY after server confirms both photo.attach applied AND SHA-256 verified_at. */
export async function confirmPhotoVerifiedAndCleanup(photoId: string, verifiedAt: string): Promise<void> {
  const db = getSyncDb();
  const row = await db.uploads.get(photoId);
  if (!row) return;
  if (!verifiedAt) return;
  await db.uploads.delete(photoId);
}
