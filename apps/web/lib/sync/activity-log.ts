'use client';

// Fire-and-forget activity log writer routed through the shared Dexie outbox -> submit_command('log.record').
// Captures unsynced drafts, deleted photos, abandoned attempts, login/logout, and cancelled entries even while offline.

import type { SupabaseClient } from '@supabase/supabase-js';
import { drain, syncSend } from './sender';

export interface ActivityLogInput {
  surface: 'desk' | 'surveyor' | 'handler' | 'portal' | 'system';
  action: string;
  severity?: 'info' | 'warning' | 'deleted';
  containerNo?: string | null;
  visitId?: string | null;
  surveyId?: string | null;
  photoCount?: number;
  summary: string;
  detail?: Record<string, unknown>;
}

function buildLogPayload(entry: ActivityLogInput) {
  return {
    surface: entry.surface,
    action: entry.action,
    severity: entry.severity ?? 'info',
    container_no: entry.containerNo
      ? entry.containerNo.trim().toUpperCase().replace(/[^A-Z0-9]/g, '')
      : null,
    visit_id: entry.visitId ?? null,
    survey_id: entry.surveyId ?? null,
    photo_count: Math.max(0, Math.trunc(entry.photoCount ?? 0)),
    summary: entry.summary.trim().slice(0, 400),
    detail: entry.detail ?? {},
  };
}

export async function logActivity(
  depotId: string | null | undefined,
  entry: ActivityLogInput
): Promise<void> {
  if (!depotId || !entry.summary.trim()) return;
  try {
    await syncSend('log.record', buildLogPayload(entry), { depotId });
    void drain();
  } catch {
    // Activity logging must never block or crash user operations.
  }
}

/**
 * Direct submit_command write with a short timeout — used right before supabase.auth.signOut()
 * so auth.logout persists while the user's JWT is still valid. Never blocks sign-out on error/offline.
 */
export async function logActivityImmediate(
  supabase: SupabaseClient,
  depotId: string | null | undefined,
  entry: ActivityLogInput,
  timeoutMs = 1200
): Promise<void> {
  if (!depotId || !entry.summary.trim()) return;
  try {
    const cmd = {
      id: typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(16).slice(2)}`,
      type: 'log.record',
      schema_version: 1,
      depot_id: depotId,
      device_id: null,
      client_created_at: new Date().toISOString(),
      payload: buildLogPayload(entry),
    };
    await Promise.race([
      supabase.rpc('submit_command', { cmd }),
      new Promise((resolve) => setTimeout(resolve, timeoutMs)),
    ]);
  } catch {
    // Never block sign-out.
  }
}
