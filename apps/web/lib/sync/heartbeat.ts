// 60-second device heartbeat sender calling public.device_heartbeat (never submit_command).

import type { SupabaseClient } from '@supabase/supabase-js';
import { getSyncDb } from './db';
import { getClockOffsetMs } from './sender';

const HEARTBEAT_INTERVAL_MS = 60_000;

export function startDeviceHeartbeat(opts: {
  supabase: SupabaseClient;
  depotId: string;
  deviceId: string | null;
  appVersion: string;
}): () => void {
  if (!opts.deviceId) return () => undefined;

  const beat = async () => {
    try {
      const db = getSyncDb();
      const waiting = await db.outbox
        .where('state')
        .anyOf('queued', 'sending', 'retry')
        .sortBy('created_at');
      const uploadsWaiting = await db.uploads
        .where('state')
        .anyOf('saved', 'uploading', 'failed')
        .count();

      await opts.supabase.rpc('device_heartbeat', {
        p_depot_id: opts.depotId,
        p_device_id: opts.deviceId,
        p_outbox_count: waiting.length,
        p_oldest_waiting_at: waiting[0]?.created_at ?? null,
        p_uploads_waiting: uploadsWaiting,
        p_clock_offset_ms: getClockOffsetMs(),
        p_app_version: opts.appVersion,
      });
    } catch {
      // Heartbeats are best-effort telemetry and must never disrupt device work.
    }
  };

  void beat();
  const timer = setInterval(() => void beat(), HEARTBEAT_INTERVAL_MS);
  return () => clearInterval(timer);
}
