// Shared sync engine types matching public.submit_command and .agents/skills/sync-engine.

export const SYNC_SCHEMA_VERSION = 1;

export type OutboxState =
  | 'queued'
  | 'sending'
  | 'retry'
  | 'applied'
  | 'rejected'
  | 'needs_attention';

export type UploadState = 'saved' | 'uploading' | 'uploaded' | 'attached' | 'failed';

export interface CommandEnvelope {
  id: string;
  type: string;
  schema_version: number;
  depot_id: string;
  device_id: string | null;
  device_seq: number;
  client_created_at: string;
  clock_offset_ms: number;
  depends_on: string[];
  base_version?: number;
  source?: 'app' | 'portal' | 'bridge' | 'job';
  payload: Record<string, unknown>;
}

export interface CommandResult {
  status: 'applied' | 'rejected' | 'waiting';
  code?: string;
  message?: string;
  next?: Record<string, unknown>;
  duplicate?: boolean;
  event_seq?: number;
  server_time?: string;
  [key: string]: unknown;
}

export interface OutboxRow {
  id: string;
  device_seq: number;
  depot_id: string;
  device_id: string | null;
  type: string;
  schema_version: number;
  payload: Record<string, unknown>;
  depends_on: string[];
  base_version?: number;
  source?: 'app' | 'portal' | 'bridge' | 'job';
  created_at: string;
  next_try_at: number;
  attempts: number;
  state: OutboxState;
  last_error?: string;
  result?: CommandResult;
}

export interface UploadRow {
  photo_id: string;
  depot_id: string;
  survey_id: string;
  visit_id?: string | null;
  slot_code: string;
  stage?: 'GATE_IN' | 'GATE_OUT' | 'ADDED_LATER' | 'WASH' | 'MR_BEFORE' | 'MR_AFTER' | 'PTI';
  taken_place?: string;
  source: 'phone' | 'desk_webcam' | 'file' | 'gate_camera';
  blob: Blob;
  /** Raw in-memory JPEG bytes so iOS WebKit never hands a lazy IndexedDB Blob to XHR/fetch. */
  blob_bytes?: ArrayBuffer;
  thumb: Blob;
  sha256: string;
  bytes: number;
  taken_at: string;
  storage_path: string;
  bytes_sent: number;
  /** True once binary JPEG is confirmed in Supabase Storage `photos` bucket. */
  storage_uploaded?: boolean;
  /** Defer photo.attach until visit_id is stamped at submit while allowing immediate binary pre-upload. */
  hold_attach_until_release?: boolean;
  attempts: number;
  next_try_at: number;
  state: UploadState;
  attach_command_id?: string;
  last_error?: string;
  verified_at?: string | null;
}

export interface CacheRow {
  key: string;
  value: unknown;
  as_of_seq: number;
  updated_at: string;
}

export interface MetaRow {
  key: string;
  value: string | number | boolean | null;
}

export interface NumberBlockRow {
  doc_type: string;
  prefix: string;
  next_no: number;
  from_no: number;
  to_no: number;
  requesting_more?: boolean;
}

export interface DepotEvent {
  seq: number;
  depot_id?: string;
  type: string;
  visit_id?: string | null;
  container_no?: string | null;
  data?: Record<string, unknown>;
  occurred_at?: string;
}

export interface SyncStatusSnapshot {
  queuedCount: number;
  retryCount: number;
  needsAttentionCount: number;
  uploadsWaitingCount: number;
  online: boolean;
  clockOffsetMs: number;
  clockSkewWarning: boolean;
  deviceRevoked: boolean;
  storagePersisted: boolean | null;
  updateWaiting: boolean;
  lastEventSeq: number;
}
