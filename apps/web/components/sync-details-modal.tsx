'use client';

import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  CloudOff,
  Image as ImageIcon,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Trash2,
  Wifi,
  X,
} from 'lucide-react';
import { formatIstDateTime } from '@/lib/domain/dates';
import {
  dismissFailedPhotoUpload,
  dismissOutboxCommand,
  getSyncQueueDetails,
  retryFailedPhotoUpload,
  retryOutboxCommand,
  triggerManualSync,
  type SyncQueueDetails,
} from '@/lib/sync/sender';
import type { OutboxRow, SyncStatusSnapshot } from '@/lib/sync/types';

const COMMAND_LABELS: Record<string, string> = {
  'gate.truck_arrived': 'Gate-In Truck Arrival',
  'gate.in_complete': 'Complete Gate-In',
  'gate.out_complete': 'Complete Gate-Out',
  'gate.details_update': 'Update Gate Details',
  'survey.submit': 'Submit Survey',
  'survey.set_current': 'Set Active Survey',
  'photo.attach': 'Attach Survey Photo',
  'yard.reserve_slot': 'Reserve Yard Slot',
  'yard.place': 'Place Container in Slot',
  'yard.move': 'Move Container',
  'pti.record': 'Record Reefer PTI',
  'work.start': 'Start Equipment Job',
  'work.complete': 'Complete Equipment Job',
  'visit.hold': 'Place Visit on Hold',
  'visit.release_hold': 'Release Visit Hold',
  'flag.clear': 'Clear Container Flag',
  'gatepass.void': 'Void Gate Pass',
  'photo_archive.rebuild': 'Rebuild Photo Archive ZIP',
  'photo_export.request': 'Request Bulk Photo Export',
};

function getCommandLabel(type: string): string {
  return COMMAND_LABELS[type] ?? type.replace(/[._]/g, ' ');
}

/** Extract safe operational context ONLY (no prices, no personal contact details). */
function summarizePayload(payload: Record<string, unknown>): string {
  const parts: string[] = [];
  if (typeof payload.container_no === 'string' && payload.container_no.trim()) {
    parts.push(payload.container_no.trim());
  }
  if (typeof payload.slot_code === 'string' && payload.slot_code.trim()) {
    const tierSuffix =
      typeof payload.tier === 'number' || typeof payload.tier === 'string'
        ? `-${String(payload.tier)}`
        : '';
    parts.push(`Slot ${payload.slot_code.trim()}${tierSuffix}`);
  }
  if (typeof payload.stage === 'string' && payload.stage.trim()) {
    parts.push(payload.stage.trim());
  }
  if (typeof payload.truck_no === 'string' && payload.truck_no.trim()) {
    parts.push(`Truck ${payload.truck_no.trim()}`);
  }
  if (typeof payload.grade === 'string' && payload.grade.trim()) {
    parts.push(`Grade ${payload.grade.trim()}`);
  }
  if (typeof payload.mode === 'string' && payload.mode.trim()) {
    parts.push(payload.mode.trim().toUpperCase());
  }
  return parts.join(' · ');
}

function getRowErrorText(row: OutboxRow): string {
  return (
    row.result?.message?.trim() ||
    row.last_error?.trim() ||
    row.result?.code?.trim() ||
    'Action could not be completed by the server.'
  );
}

export function SyncDetailsModal({
  open,
  status,
  onClose,
}: {
  open: boolean;
  status: SyncStatusSnapshot;
  onClose: () => void;
}) {
  const [details, setDetails] = useState<SyncQueueDetails | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [showApplied, setShowApplied] = useState(false);

  const loadDetails = useCallback(async () => {
    try {
      const next = await getSyncQueueDetails();
      setDetails(next);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    void loadDetails();
  }, [open, status, loadDetails]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open || typeof document === 'undefined') return null;

  const needsAttention = details?.needsAttention ?? [];
  const pendingCommands = details?.pendingCommands ?? [];
  const pendingUploads = details?.pendingUploads ?? [];
  const recentApplied = details?.recentApplied ?? [];

  const handleManualSync = async () => {
    setSyncing(true);
    try {
      await triggerManualSync();
      await loadDetails();
    } finally {
      setSyncing(false);
    }
  };

  const handleRetryCommand = async (id: string) => {
    setBusyId(id);
    try {
      await retryOutboxCommand(id);
      await loadDetails();
    } finally {
      setBusyId(null);
    }
  };

  const handleDismissCommand = async (id: string) => {
    setBusyId(id);
    try {
      await dismissOutboxCommand(id);
      await loadDetails();
    } finally {
      setBusyId(null);
    }
  };

  const handleRetryUpload = async (photoId: string) => {
    setBusyId(photoId);
    try {
      await retryFailedPhotoUpload(photoId);
      await loadDetails();
    } finally {
      setBusyId(null);
    }
  };

  const handleDiscardUpload = async (photoId: string) => {
    setBusyId(photoId);
    try {
      await dismissFailedPhotoUpload(photoId);
      await loadDetails();
    } finally {
      setBusyId(null);
    }
  };

  const modal = (
    <div
      className="fixed inset-0 z-[90] flex items-center justify-center bg-[#0A1628]/60 p-3 backdrop-blur-[2px] sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="sync-details-title"
    >
      <div className="fixed inset-0" onClick={onClose} aria-hidden="true" />
      <div className="relative z-10 flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[#E2DBD0] bg-[#FAF8F4] text-[#0A1628] shadow-2xl dark:border-slate-700 dark:bg-[#101928] dark:text-slate-100">
        {/* Header */}
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-[#E2DBD0] bg-white px-4 py-3.5 dark:border-slate-800 dark:bg-[#131D2E] sm:px-5">
          <div className="min-w-0 space-y-1">
            <h2 id="sync-details-title" className="font-display text-lg font-bold">
              Sync &amp; Notifications
            </h2>
            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-semibold ${
                  status.online
                    ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                    : 'bg-amber-50 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300'
                }`}
              >
                {status.online ? <Wifi className="h-3 w-3" /> : <CloudOff className="h-3 w-3" />}
                {status.online ? 'Online' : 'Offline'}
              </span>
              <span className="font-mono-code text-slate-500 dark:text-slate-400">
                Event #{status.lastEventSeq}
              </span>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              disabled={syncing}
              onClick={() => void handleManualSync()}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#E88B2A] px-3 text-xs font-semibold text-[#0A1628] transition hover:bg-[#d67d20] disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
              {syncing ? 'Syncing…' : 'Sync Now'}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close sync notifications"
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[#E2DBD0] bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-4 sm:p-5">
          {status.deviceRevoked && (
            <div className="flex items-start gap-2.5 rounded-xl border border-red-300 bg-red-50 p-3 text-xs text-red-900">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
              <div>
                <div className="font-bold">This device has been switched off</div>
                <div className="mt-0.5 text-red-800">
                  Queued work is safely preserved on this device. Contact your depot manager to re-enable it.
                </div>
              </div>
            </div>
          )}

          {status.clockSkewWarning && (
            <div className="flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
              <Clock className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
              <div>
                <div className="font-bold">Device clock is out of sync</div>
                <div className="mt-0.5 text-amber-800">
                  Set this device to automatic date &amp; time so timestamps stay accurate (server offset:{' '}
                  {Math.round(status.clockOffsetMs / 1000)}s).
                </div>
              </div>
            </div>
          )}

          {loading ? (
            <div className="space-y-2 py-4">
              {[0, 1].map((i) => (
                <div key={i} className="h-20 animate-pulse rounded-xl bg-slate-200/70 dark:bg-slate-800" />
              ))}
            </div>
          ) : (
            <>
              {/* Needs Attention */}
              {needsAttention.length > 0 && (
                <section className="space-y-2.5">
                  <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-red-700 dark:text-red-400">
                    <AlertTriangle className="h-4 w-4" />
                    Needs Attention ({needsAttention.length})
                  </div>
                  <div className="space-y-2.5">
                    {needsAttention.map((row) => {
                      const summary = summarizePayload(row.payload);
                      const isBusy = busyId === row.id;
                      return (
                        <div
                          key={row.id}
                          className="rounded-xl border border-red-200 bg-red-50/70 p-3.5 text-xs dark:border-red-900/60 dark:bg-red-950/30"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-bold text-red-950 dark:text-red-100">
                                  {getCommandLabel(row.type)}
                                </span>
                                <code className="font-mono-code rounded bg-red-100 px-1.5 py-0.5 text-[10px] text-red-800 dark:bg-red-900/50 dark:text-red-200">
                                  {row.type}
                                </code>
                                {row.result?.code && (
                                  <span className="font-mono-code rounded border border-red-300 bg-white px-1.5 py-0.5 text-[10px] font-bold text-red-700 dark:border-red-800 dark:bg-slate-900 dark:text-red-300">
                                    {row.result.code}
                                  </span>
                                )}
                              </div>
                              {summary && (
                                <div className="font-mono-code mt-1 text-[11px] font-medium text-slate-700 dark:text-slate-300">
                                  {summary}
                                </div>
                              )}
                            </div>
                            <span className="font-mono-code shrink-0 text-[10px] text-slate-500">
                              {formatIstDateTime(row.created_at)} IST
                            </span>
                          </div>

                          <div className="mt-2 rounded-lg border border-red-200/80 bg-white/90 p-2.5 text-[12px] leading-snug text-red-800 dark:border-red-900/50 dark:bg-slate-900/80 dark:text-red-200">
                            {getRowErrorText(row)}
                          </div>

                          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                            <span className="text-[10px] text-slate-500">
                              Attempts: {row.attempts} · ID: <code className="font-mono-code">{row.id.slice(0, 8)}</code>
                            </span>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleRetryCommand(row.id)}
                                className="inline-flex min-h-[36px] items-center gap-1 rounded-lg bg-[#0A1628] px-3 text-[11px] font-semibold text-white hover:opacity-90 disabled:opacity-50"
                              >
                                <RotateCcw className="h-3 w-3" /> Retry
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleDismissCommand(row.id)}
                                className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-red-300 bg-white px-3 text-[11px] font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50 dark:border-red-800 dark:bg-slate-900 dark:text-red-300"
                              >
                                <Trash2 className="h-3 w-3" /> Dismiss
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}

              {/* Pending / Retrying Commands */}
              {pendingCommands.length > 0 && (
                <section className="space-y-2">
                  <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-amber-800 dark:text-amber-300">
                    <RefreshCw className="h-3.5 w-3.5" />
                    Pending Commands ({pendingCommands.length})
                  </div>
                  <div className="space-y-2">
                    {pendingCommands.map((row) => {
                      const summary = summarizePayload(row.payload);
                      const isBusy = busyId === row.id;
                      return (
                        <div
                          key={row.id}
                          className="rounded-xl border border-amber-200 bg-white p-3 text-xs dark:border-slate-700 dark:bg-slate-900"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-semibold">{getCommandLabel(row.type)}</span>
                                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold uppercase text-amber-800">
                                  {row.state}
                                </span>
                              </div>
                              {summary && (
                                <div className="font-mono-code mt-0.5 text-[11px] text-slate-600 dark:text-slate-400">
                                  {summary}
                                </div>
                              )}
                              {row.last_error && (
                                <div className="mt-1 text-[11px] text-amber-700 dark:text-amber-300">
                                  {row.last_error}
                                </div>
                              )}
                            </div>
                            <div className="flex shrink-0 items-center gap-2">
                              <span className="font-mono-code text-[10px] text-slate-500">
                                {formatIstDateTime(row.created_at)}
                              </span>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleRetryCommand(row.id)}
                                className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2.5 text-[11px] font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50"
                              >
                                <RotateCcw className="h-3 w-3" /> Retry now
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}

              {/* Photo Uploads Queue */}
              {pendingUploads.length > 0 && (
                <section className="space-y-2">
                  <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-slate-700 dark:text-slate-300">
                    <ImageIcon className="h-3.5 w-3.5" />
                    Photo Uploads Queue ({pendingUploads.length})
                  </div>
                  <div className="space-y-2">
                    {pendingUploads.map((up) => {
                      const isBusy = busyId === up.photo_id;
                      const kb = Math.max(1, Math.round(up.bytes / 1024));
                      return (
                        <div
                          key={up.photo_id}
                          className="rounded-xl border border-[#E2DBD0] bg-white p-3 text-xs dark:border-slate-700 dark:bg-slate-900"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-mono-code font-bold">{up.slot_code}</span>
                                <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                                  {up.stage ?? 'GATE_IN'}
                                </span>
                                <span className="text-[11px] text-slate-500">{kb} KB</span>
                                <span
                                  className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                                    up.state === 'failed'
                                      ? 'bg-red-100 text-red-700'
                                      : 'bg-amber-100 text-amber-800'
                                  }`}
                                >
                                  {up.state}
                                </span>
                              </div>
                              <div className="font-mono-code mt-0.5 text-[10px] text-slate-500">
                                Taken {formatIstDateTime(up.taken_at)} IST
                              </div>
                              {up.last_error && (
                                <div className="mt-1 text-[11px] text-red-600">{up.last_error}</div>
                              )}
                            </div>

                            <div className="flex shrink-0 items-center gap-1.5">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleRetryUpload(up.photo_id)}
                                className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 text-[11px] font-semibold hover:border-[#E88B2A] disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800"
                              >
                                <RotateCcw className="h-3 w-3" /> Retry
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleDiscardUpload(up.photo_id)}
                                className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-red-200 bg-white px-2.5 text-[11px] font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50 dark:border-red-900 dark:bg-slate-800 dark:text-red-300"
                              >
                                <Trash2 className="h-3 w-3" /> Discard
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}

              {/* Clean Empty State */}
              {needsAttention.length === 0 &&
                pendingCommands.length === 0 &&
                pendingUploads.length === 0 && (
                  <div className="flex flex-col items-center justify-center rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-8 text-center dark:border-emerald-900/50 dark:bg-emerald-950/30">
                    <CheckCircle2 className="h-8 w-8 text-emerald-600" />
                    <div className="mt-2 text-sm font-bold text-emerald-900 dark:text-emerald-200">
                      Everything is synced
                    </div>
                    <div className="mt-0.5 text-xs text-emerald-800/80 dark:text-emerald-300/80">
                      No pending actions, failed uploads, or alerts on this device.
                    </div>
                  </div>
                )}

              {/* Recent Synced (Collapsible) */}
              {recentApplied.length > 0 && (
                <section className="border-t border-[#E2DBD0] pt-3 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => setShowApplied((v) => !v)}
                    className="flex w-full items-center justify-between text-left text-xs font-semibold text-slate-600 hover:text-[#0A1628] dark:text-slate-400 dark:hover:text-slate-200"
                  >
                    <span className="inline-flex items-center gap-1.5">
                      {showApplied ? (
                        <ChevronDown className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5" />
                      )}
                      Recent Synced ({recentApplied.length})
                    </span>
                  </button>
                  {showApplied && (
                    <div className="mt-2 space-y-1.5">
                      {recentApplied.map((row) => {
                        const summary = summarizePayload(row.payload);
                        return (
                          <div
                            key={row.id}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white px-3 py-2 text-[11px] dark:bg-slate-900"
                          >
                            <div className="flex min-w-0 items-center gap-2">
                              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                              <span className="font-medium">{getCommandLabel(row.type)}</span>
                              {summary && (
                                <span className="font-mono-code truncate text-slate-500">
                                  · {summary}
                                </span>
                              )}
                            </div>
                            <span className="font-mono-code shrink-0 text-[10px] text-slate-400">
                              {formatIstDateTime(row.created_at)}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );

  return createPortal(modal, document.body);
}
