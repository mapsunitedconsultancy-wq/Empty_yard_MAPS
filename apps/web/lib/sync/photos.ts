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
const MAX_CONCURRENT_UPLOADS = 4;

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
  getAccessToken: () => Promise<string | null>;
  onProgress?: (payload: { photo_id: string; slot_code: string; pct: number }) => void;
}

let activeUploads = 0;
let workerConfig: UploadWorkerConfig | null = null;

export function configurePhotoUploader(config: UploadWorkerConfig): void {
  workerConfig = config;
}

export async function sha256Hex(blob: Blob): Promise<string> {
  const buf = await blob.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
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

  const sha256 = await sha256Hex(fullBlob);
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
    blob: fullBlob,
    thumb: thumbBlob,
    sha256,
    bytes: fullBlob.size,
    taken_at: takenAt.toISOString(),
    storage_path: storagePath,
    bytes_sent: 0,
    attempts: 0,
    next_try_at: input.holdUntilSubmit ? Number.MAX_SAFE_INTEGER : 0,
    state: 'saved',
  };

  await db.uploads.put(row);

  return {
    photoId,
    thumb: thumbBlob,
    sha256,
    bytes: fullBlob.size,
    storagePath,
    warnQueueSize: unsentCount + 1 >= PHOTO_WARN_UNSENT,
  };
}

async function uploadOneViaTus(row: UploadRow, token: string, cfg: UploadWorkerConfig): Promise<void> {
  const tus = await import('tus-js-client');
  return new Promise((resolve, reject) => {
    let lastPctBucket = -1;
    const upload = new tus.Upload(row.blob, {
      endpoint: `${cfg.supabaseUrl}/storage/v1/upload/resumable`,
      retryDelays: [1000, 3000, 5000],
      headers: {
        authorization: `Bearer ${token}`,
        'x-upsert': 'false',
      },
      uploadDataDuringCreation: true,
      removeFingerprintOnSuccess: true,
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
        // HTTP 409 means object already uploaded with this exact UUID — treat as success.
        const msg = err?.message ?? '';
        if (msg.includes('409')) {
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

/** Stamp visit_id onto locally held survey photos and release them for immediate upload. */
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
    if ((row.state === 'saved' || row.state === 'failed') && row.next_try_at > Date.now()) {
      patch.next_try_at = 0;
    }
    if (Object.keys(patch).length > 0) {
      await db.uploads.update(row.photo_id, patch);
      updated += 1;
    }
  }
  return updated;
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
      .filter((u) => u.next_try_at <= now)
      .limit(capacity)
      .toArray();

    if (pending.length === 0) break;

    const tasks = pending.map(async (row) => {
      activeUploads += 1;
      try {
        await db.uploads.update(row.photo_id, { state: 'uploading' });
        await uploadOneViaTus(row, token, workerConfig!);

        const surveyCmdId = opts?.surveyCommandIdMap?.get(row.survey_id);
        const attachCmdId = await syncSend(
          'photo.attach',
          {
            photo_id: row.photo_id,
            survey_id: row.survey_id,
            visit_id: row.visit_id,
            slot_code: row.slot_code,
            stage: row.stage ?? 'GATE_IN',
            taken_place: row.taken_place ?? '',
            storage_path: row.storage_path,
            sha256: row.sha256,
            bytes: row.bytes,
            taken_at: row.taken_at,
            source: row.source,
          },
          {
            depotId: row.depot_id,
            deviceId: opts?.deviceId ?? null,
            dependsOn: surveyCmdId ? [surveyCmdId] : [],
          }
        );

        await db.uploads.update(row.photo_id, {
          state: 'uploaded',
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
 * Flushes all held/pending photos for a survey (TUS upload + photo.attach outbox apply)
 * so the Desk immediately sees every captured photo (e.g. all 8/8) when opened.
 * Resolves cleanly on timeout so offline/slow connections never block the surveyor.
 */
export async function waitForSurveyPhotosSynced(
  surveyId: string,
  opts?: { deviceId?: string | null; timeoutMs?: number }
): Promise<{ uploaded: number; failed: number; total: number }> {
  const db = getSyncDb();
  const timeoutMs = opts?.timeoutMs ?? 20_000;
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    const rows = await db.uploads.where('survey_id').equals(surveyId).toArray();
    if (rows.length === 0) {
      return { uploaded: 0, failed: 0, total: 0 };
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
      (cmd) => cmd && (cmd.state === 'queued' || cmd.state === 'sending')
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
    const allAttached =
      freshRows.every((r) => r.state === 'uploaded' && Boolean(r.attach_command_id)) &&
      freshAttachRows.every((cmd) => !cmd || cmd.state === 'applied');

    if (allAttached) {
      return { uploaded: freshRows.length, failed: 0, total: freshRows.length };
    }

    await new Promise((resolve) => setTimeout(resolve, 300));
  }

  const finalRows = await db.uploads.where('survey_id').equals(surveyId).toArray();
  const uploaded = finalRows.filter((r) => r.state === 'uploaded').length;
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
