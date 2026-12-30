'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  Loader2,
  Play,
  RefreshCw,
  ShieldAlert,
  Upload,
  Wrench,
  XCircle,
} from 'lucide-react';
import { useDepotSession } from '@/components/providers';
import { EmptyTableState, ErrorBanner, PageSkeleton } from '@/components/ui/enterprise-states';
import {
  useContinuityPacks,
  useImportBatchDetail,
  useImportBatches,
  useMaintenanceWindows,
  useQuietestHour,
  type ImportConflictDetail,
  type ImportRowDetail,
} from '@/lib/data';
import {
  CONFLICT_META,
  CONTINUITY_SHEETS,
  formatBackupNumber,
  type BackupDocType,
} from '@/lib/domain/continuity';
import { formatIstDateTime } from '@/lib/domain/dates';
import { syncSend } from '@/lib/sync';
import { cn } from '@/lib/utils';

type BackupTab = 'packs' | 'maintenance' | 'import';
type ImportStep = 1 | 2 | 3 | 4 | 5 | 6;

const IMPORT_STEPS: Array<{ id: ImportStep; label: string }> = [
  { id: 1, label: 'Upload' },
  { id: 2, label: 'Clean & Check' },
  { id: 3, label: 'Dry Run' },
  { id: 4, label: 'Conflicts' },
  { id: 5, label: 'Apply' },
  { id: 6, label: 'Report' },
];

const ALLOWED_ROLES = new Set(['depot_manager', 'gate_supervisor', 'company_admin', 'super_admin']);
const MANAGER_ROLES = new Set(['depot_manager', 'company_admin', 'super_admin']);

export default function BackupContinuityPage() {
  const queryClient = useQueryClient();
  const { activeDepotId, activeMembership } = useDepotSession();
  const role = activeMembership?.role ?? '';
  const canView = ALLOWED_ROLES.has(role);
  const isManager = MANAGER_ROLES.has(role);

  const packsQuery = useContinuityPacks(canView ? activeDepotId : null);
  const windowsQuery = useMaintenanceWindows(canView ? activeDepotId : null);
  const batchesQuery = useImportBatches(canView ? activeDepotId : null);
  const quietHourQuery = useQuietestHour(canView ? activeDepotId : null);

  const [tab, setTab] = useState<BackupTab>('packs');
  const [selectedBatchId, setSelectedBatchId] = useState<string | null>(null);
  const [step, setStep] = useState<ImportStep>(1);
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState<{ kind: 'ok' | 'err'; text: string; linkBatchId?: string } | null>(null);

  // Maintenance form state
  const [winKind, setWinKind] = useState<'planned' | 'outage'>('planned');
  const [winStart, setWinStart] = useState('');
  const [winEnd, setWinEnd] = useState('');
  const [winMsg, setWinMsg] = useState('');

  // Inline row edit state
  const [editingRowId, setEditingRowId] = useState<string | null>(null);
  const [editContainerNo, setEditContainerNo] = useState('');
  const [editSlot, setEditSlot] = useState('');
  const [editDateTime, setEditDateTime] = useState('');

  // Conflict resolution state
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [patchInputs, setPatchInputs] = useState<Record<string, string>>({});

  // Chunked apply progress
  const [applyProgress, setApplyProgress] = useState<{ done: number; remaining: number } | null>(null);

  const detailQuery = useImportBatchDetail(selectedBatchId);
  const detail = detailQuery.data;

  const openWindow = useMemo(
    () => (windowsQuery.data ?? []).find((w) => w.status !== 'closed' && w.status !== 'cancelled') ?? null,
    [windowsQuery.data]
  );

  const openConflicts = useMemo(
    () => (detail?.conflicts ?? []).filter((c) => !c.resolved_at),
    [detail?.conflicts]
  );

  const errorRows = useMemo(
    () => (detail?.rows ?? []).filter((r) => r.status === 'error'),
    [detail?.rows]
  );

  if (!canView) {
    return (
      <div className="rounded-xl border border-[#E2DBD0] bg-white p-8 dark:border-slate-800 dark:bg-slate-900">
        <EmptyTableState
          title="Restricted to Depot Manager & Gate Supervisor"
          description="You do not have permission to access Excel continuity backups or maintenance imports."
        />
      </div>
    );
  }

  if (packsQuery.isLoading || windowsQuery.isLoading || batchesQuery.isLoading) {
    return <PageSkeleton title="Backup & Import" />;
  }

  async function refreshAll() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['continuity-packs', activeDepotId] }),
      queryClient.invalidateQueries({ queryKey: ['maintenance-windows', activeDepotId] }),
      queryClient.invalidateQueries({ queryKey: ['import-batches', activeDepotId] }),
      selectedBatchId
        ? queryClient.invalidateQueries({ queryKey: ['import-batch-detail', selectedBatchId] })
        : Promise.resolve(),
    ]);
  }

  async function handleMakePack() {
    if (!activeDepotId) return;
    setBusy(true);
    setBanner(null);
    try {
      const res = await fetch('/api/continuity/make-pack', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          depotId: activeDepotId,
          maintenanceWindowId: openWindow?.id ?? null,
        }),
      });
      const json = (await res.json()) as { error?: string; pack_id?: string };
      if (!res.ok) {
        setBanner({ kind: 'err', text: json.error ?? 'Failed to make continuity pack.' });
      } else {
        setBanner({
          kind: 'ok',
          text: `Backup pack ready (${json.pack_id?.slice(0, 8)}). Click Download to save it on the gate PC.`,
        });
        await refreshAll();
      }
    } catch (err) {
      setBanner({ kind: 'err', text: err instanceof Error ? err.message : 'Network error' });
    } finally {
      setBusy(false);
    }
  }

  async function handleAnnounceWindow(e: React.FormEvent) {
    e.preventDefault();
    if (!activeDepotId) return;
    setBusy(true);
    setBanner(null);
    try {
      const startsIso =
        winKind === 'outage'
          ? new Date().toISOString()
          : winStart
            ? new Date(winStart).toISOString()
            : new Date(Date.now() + 2 * 3600_000).toISOString();
      const endsIso = winEnd ? new Date(winEnd).toISOString() : null;
      await syncSend(
        'maintenance.announce',
        { kind: winKind, starts_at: startsIso, ends_at: endsIso, message: winMsg.trim() },
        { depotId: activeDepotId }
      );
      setBanner({ kind: 'ok', text: `${winKind === 'outage' ? 'Outage' : 'Planned maintenance'} window announced.` });
      setWinMsg('');
      setTimeout(() => void refreshAll(), 1000);
    } catch (err) {
      setBanner({ kind: 'err', text: err instanceof Error ? err.message : 'Could not announce window.' });
    } finally {
      setBusy(false);
    }
  }

  async function handleCloseWindow(windowId: string) {
    if (!activeDepotId) return;
    setBusy(true);
    setBanner(null);
    try {
      await syncSend('maintenance.close', { id: windowId }, { depotId: activeDepotId });
      setBanner({ kind: 'ok', text: 'Close maintenance window request submitted.' });
      setTimeout(() => void refreshAll(), 1000);
    } catch (err) {
      setBanner({ kind: 'err', text: err instanceof Error ? err.message : 'Could not close window.' });
    } finally {
      setBusy(false);
    }
  }

  async function handleUploadWorkbook(file: File | null) {
    if (!file || !activeDepotId) return;
    setBusy(true);
    setBanner(null);
    try {
      const form = new FormData();
      form.append('depotId', activeDepotId);
      if (openWindow?.id) form.append('maintenanceWindowId', openWindow.id);
      form.append('file', file);

      const res = await fetch('/api/continuity/parse', { method: 'POST', body: form });
      const json = (await res.json()) as {
        error?: string;
        code?: string;
        batch_id?: string;
        existing_batch_id?: string;
        existing_created_at?: string;
        row_count?: number;
        dry_run?: { status?: string; conflicts?: number };
      };

      if (!res.ok) {
        if (json.code === 'SAME_FILE' && json.existing_batch_id) {
          const when = json.existing_created_at ? formatIstDateTime(json.existing_created_at) : 'earlier';
          setBanner({
            kind: 'err',
            text: `This file was already imported on ${when} IST.`,
            linkBatchId: json.existing_batch_id,
          });
        } else {
          setBanner({ kind: 'err', text: json.error ?? 'Workbook upload failed.' });
        }
        return;
      }

      if (json.batch_id) {
        setSelectedBatchId(json.batch_id);
        setStep(json.dry_run?.conflicts && json.dry_run.conflicts > 0 ? 4 : 2);
        setBanner({
          kind: 'ok',
          text: `Loaded ${json.row_count ?? 0} row(s). Initial dry run completed${
            json.dry_run?.conflicts ? ` with ${json.dry_run.conflicts} conflict(s).` : ' cleanly.'
          }`,
        });
        await refreshAll();
      }
    } catch (err) {
      setBanner({ kind: 'err', text: err instanceof Error ? err.message : 'Upload failed.' });
    } finally {
      setBusy(false);
    }
  }

  async function handleRunDryRun() {
    if (!selectedBatchId) return;
    setBusy(true);
    setBanner(null);
    try {
      const res = await fetch('/api/continuity/dry-run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ batchId: selectedBatchId }),
      });
      const json = (await res.json()) as { error?: string; checked_rows?: number; conflicts?: number };
      if (!res.ok) {
        setBanner({ kind: 'err', text: json.error ?? 'Dry run failed.' });
      } else {
        await refreshAll();
        const cf = json.conflicts ?? 0;
        setStep(cf > 0 ? 4 : 5);
        setBanner({
          kind: cf > 0 ? 'err' : 'ok',
          text:
            cf > 0
              ? `Dry run checked ${json.checked_rows ?? 0} rows — ${cf} conflict(s) need a decision.`
              : `Dry run clean (${json.checked_rows ?? 0} rows). Ready to apply.`,
        });
      }
    } catch (err) {
      setBanner({ kind: 'err', text: err instanceof Error ? err.message : 'Dry run error.' });
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveRowEdit(row: ImportRowDetail) {
    if (!activeDepotId) return;
    setBusy(true);
    setBanner(null);
    try {
      const nextData = {
        ...row.data,
        ...(editContainerNo ? { container_no: editContainerNo.trim().toUpperCase().replace(/[^A-Z0-9]/g, '') } : {}),
        ...(editSlot ? { slot: editSlot.trim().toUpperCase() } : {}),
      };
      await syncSend(
        'import.edit_row',
        {
          row_id: row.id,
          data: nextData,
          occurred_at: editDateTime ? new Date(editDateTime).toISOString() : undefined,
          status: 'ok',
          error_message: null,
        },
        { depotId: activeDepotId }
      );
      setEditingRowId(null);
      setBanner({ kind: 'ok', text: `Row ${row.sheet} #${row.row_no} updated. Re-run Dry Run before applying.` });
      setTimeout(() => void refreshAll(), 800);
    } catch (err) {
      setBanner({ kind: 'err', text: err instanceof Error ? err.message : 'Could not save correction.' });
    } finally {
      setBusy(false);
    }
  }

  async function handleResolveConflict(cf: ImportConflictDetail, choiceCode: string) {
    if (!activeDepotId) return;
    const reason = (reasons[cf.id] ?? '').trim();
    if (!reason) {
      setBanner({ kind: 'err', text: 'Please enter a reason before resolving this conflict.' });
      return;
    }
    const inputVal = (patchInputs[cf.id] ?? '').trim();
    const dataPatch: Record<string, unknown> = {};
    if (choiceCode === 'use_suggested_slot' && inputVal) dataPatch.slot = inputVal.toUpperCase();
    if (choiceCode === 'fix_number' && inputVal) dataPatch.container_no = inputVal.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (choiceCode === 'pick_another_ro' && inputVal) dataPatch.ro_no = inputVal.toUpperCase();

    setBusy(true);
    setBanner(null);
    try {
      await syncSend(
        'import.resolve_conflict',
        {
          conflict_id: cf.id,
          resolution: choiceCode,
          reason,
          data_patch: dataPatch,
          occurred_at: choiceCode === 'fix_time' && inputVal ? new Date(inputVal).toISOString() : undefined,
        },
        { depotId: activeDepotId }
      );
      setBanner({ kind: 'ok', text: 'Conflict decision saved. Re-run Dry Run when all conflicts are resolved.' });
      setTimeout(() => void refreshAll(), 900);
    } catch (err) {
      setBanner({ kind: 'err', text: err instanceof Error ? err.message : 'Could not save resolution.' });
    } finally {
      setBusy(false);
    }
  }

  async function handleApplyChunks() {
    if (!selectedBatchId) return;
    setBusy(true);
    setBanner(null);
    let totalDone = 0;
    try {
      for (let i = 0; i < 60; i += 1) {
        const res = await fetch('/api/continuity/apply', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ batchId: selectedBatchId, chunkSize: 8 }),
        });
        const json = (await res.json()) as {
          error?: string;
          status?: string;
          processed?: number;
          remaining?: number;
        };
        if (!res.ok) {
          setBanner({ kind: 'err', text: json.error ?? 'Apply stopped with an error.' });
          break;
        }
        totalDone += json.processed ?? 0;
        const rem = json.remaining ?? 0;
        setApplyProgress({ done: totalDone, remaining: rem });
        if (rem === 0 || json.status === 'done' || (json.processed ?? 0) === 0) {
          setStep(6);
          setBanner({ kind: 'ok', text: `Apply complete (${totalDone} rows processed). Review reconciliation below.` });
          break;
        }
      }
      await refreshAll();
    } catch (err) {
      setBanner({ kind: 'err', text: err instanceof Error ? err.message : 'Apply network error.' });
    } finally {
      setBusy(false);
    }
  }

  const packs = packsQuery.data ?? [];
  const windows = windowsQuery.data ?? [];
  const batches = batchesQuery.data ?? [];

  const recon = (detail?.batch?.reconciliation ?? {}) as Record<string, unknown>;
  const rBefore = Number(recon.before ?? 0);
  const rIns = Number(recon.gate_ins ?? 0);
  const rOuts = Number(recon.gate_outs ?? 0);
  const rAfter = Number(recon.after ?? 0);
  const rOk = recon.reconciled === undefined ? rAfter === rBefore + rIns - rOuts : Boolean(recon.reconciled);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#0A1628] dark:text-white">
            Backup &amp; Continuity Import
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Keep the gate moving during maintenance or outages with pre-numbered Excel &amp; paper forms.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {isManager && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleMakePack()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#E88B2A] px-3 py-2 text-xs font-semibold text-[#0A1628] hover:bg-[#d67d20] disabled:opacity-60"
            >
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Archive className="h-3.5 w-3.5" />}
              Make backup pack now
            </button>
          )}
        </div>
      </div>

      {banner && (
        <div
          className={cn(
            'flex flex-wrap items-center justify-between gap-2 rounded-xl border px-4 py-2.5 text-xs',
            banner.kind === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200'
              : 'border-red-200 bg-red-50 text-red-900 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200'
          )}
        >
          <span>{banner.text}</span>
          {banner.linkBatchId && (
            <button
              type="button"
              onClick={() => {
                setTab('import');
                setSelectedBatchId(banner.linkBatchId ?? null);
                setStep(6);
              }}
              className="font-semibold underline"
            >
              Open existing batch
            </button>
          )}
        </div>
      )}

      {/* Tabs */}
      <div className="flex flex-wrap gap-1.5 border-b border-[#E2DBD0] pb-2 dark:border-slate-800">
        {(
          [
            { id: 'packs', label: 'Continuity Pack', icon: Archive },
            { id: 'maintenance', label: 'Maintenance Windows', icon: Wrench },
            { id: 'import', label: 'Import Backup Sheet', icon: FileSpreadsheet },
          ] as const
        ).map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors',
                tab === t.id
                  ? 'bg-[#0A1628] text-white dark:bg-[#E88B2A] dark:text-[#0A1628]'
                  : 'text-slate-600 hover:bg-white dark:text-slate-300 dark:hover:bg-slate-800'
              )}
            >
              <Icon className="h-3.5 w-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: Continuity Packs */}
      {tab === 'packs' && (
        <div className="space-y-4">
          {packs.length === 0 ? (
            <div className="rounded-xl border border-[#E2DBD0] bg-white p-8 dark:border-slate-800 dark:bg-slate-900">
              <EmptyTableState
                title="No continuity packs generated yet"
                description="Generate a pack to reserve continuous BKP paper numbers and download the Excel workbook + blank paper forms ZIP."
              />
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-[#E2DBD0] bg-white dark:border-slate-800 dark:bg-slate-900">
              <table className="w-full min-w-[780px] text-left text-xs">
                <thead className="border-b border-[#E2DBD0] bg-slate-50 text-[11px] uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-800/60">
                  <tr>
                    <th className="px-4 py-2.5">Made at (IST)</th>
                    <th className="px-4 py-2.5">Backup Paper Ranges</th>
                    <th className="px-4 py-2.5">Last Downloaded</th>
                    <th className="px-4 py-2.5">SHA-256</th>
                    <th className="px-4 py-2.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {packs.map((p) => {
                    const rng = p.ranges ?? {};
                    const rangeEntries = Object.entries(rng) as Array<[BackupDocType, { from: number; to: number }]>;
                    return (
                      <tr key={p.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="px-4 py-3 font-mono-code font-medium">
                          {formatIstDateTime(p.made_at)}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex flex-wrap gap-1">
                            {rangeEntries.length > 0 ? (
                              rangeEntries.map(([k, r]) => (
                                <span
                                  key={k}
                                  className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono-code text-[10px] dark:border-slate-700 dark:bg-slate-800"
                                >
                                  {formatBackupNumber(k, r.from)}–{String(r.to).padStart(4, '0')}
                                </span>
                              ))
                            ) : (
                              <span className="font-mono-code text-[11px] text-slate-500">
                                {p.number_range_from ?? '—'}–{p.number_range_to ?? '—'}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-slate-600 dark:text-slate-300">
                          {p.last_downloaded_at ? (
                            <>
                              {formatIstDateTime(p.last_downloaded_at)} IST
                              {Array.isArray(p.downloads) && p.downloads.length > 0 && (
                                <div className="text-[10px] text-slate-400">
                                  by {p.downloads[p.downloads.length - 1]?.name ?? 'Operator'} ({p.downloads.length} download{p.downloads.length > 1 ? 's' : ''})
                                </div>
                              )}
                            </>
                          ) : (
                            <span className="font-medium text-amber-700 dark:text-amber-400">Not downloaded yet</span>
                          )}
                        </td>
                        <td className="px-4 py-3 font-mono-code text-[10px] text-slate-400">
                          {p.sha256 ? `${p.sha256.slice(0, 12)}…` : 'building'}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <a
                            href={`/api/continuity/download/${p.id}`}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#E3E5E9] bg-white px-2.5 py-1.5 font-semibold text-[#0A1628] hover:border-[#E88B2A] dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                          >
                            <Download className="h-3.5 w-3.5" />
                            Download ZIP
                          </a>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: Maintenance Windows */}
      {tab === 'maintenance' && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <form
            onSubmit={handleAnnounceWindow}
            className="space-y-3 rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900 lg:col-span-5"
          >
            <h2 className="text-sm font-semibold">Announce maintenance window</h2>
            <p className="text-[11px] text-slate-500">
              Quietest hour (last 30 days):{' '}
              <strong className="text-[#0A1628] dark:text-white">
                {quietHourQuery.data?.label ?? '02:00–03:00 IST'}
              </strong>{' '}
              ({quietHourQuery.data?.count ?? 0} moves)
            </p>
            <div className="grid grid-cols-2 gap-2">
              {(['planned', 'outage'] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setWinKind(k)}
                  className={cn(
                    'rounded-lg border px-3 py-2 text-xs font-semibold capitalize',
                    winKind === k
                      ? 'border-[#E88B2A] bg-amber-50 text-[#0A1628]'
                      : 'border-slate-200 text-slate-600 dark:border-slate-700 dark:text-slate-300'
                  )}
                >
                  {k === 'planned' ? 'Planned upgrade' : 'Unplanned outage'}
                </button>
              ))}
            </div>
            {winKind === 'planned' && (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <label className="block text-[11px] text-slate-500">
                  Start (local)
                  <input
                    type="datetime-local"
                    value={winStart}
                    onChange={(e) => setWinStart(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
                  />
                </label>
                <label className="block text-[11px] text-slate-500">
                  End (optional)
                  <input
                    type="datetime-local"
                    value={winEnd}
                    onChange={(e) => setWinEnd(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
                  />
                </label>
              </div>
            )}
            <label className="block text-[11px] text-slate-500">
              Note for gate staff
              <textarea
                rows={2}
                value={winMsg}
                onChange={(e) => setWinMsg(e.target.value)}
                placeholder="Example: Software upgrade — download today's backup pack before 01:30 IST."
                className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
              />
            </label>
            <button
              type="submit"
              disabled={!isManager || busy}
              className="w-full rounded-lg bg-[#0A1628] px-3 py-2 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50 dark:bg-[#E88B2A] dark:text-[#0A1628]"
            >
              Announce window
            </button>
            {!isManager && (
              <p className="text-[11px] text-amber-700">Only Depot Managers can announce or close windows.</p>
            )}
          </form>

          <div className="space-y-2 lg:col-span-7">
            {windows.length === 0 ? (
              <div className="rounded-xl border border-[#E2DBD0] bg-white p-8 dark:border-slate-800 dark:bg-slate-900">
                <EmptyTableState title="No maintenance windows" description="Past and active planned/outage windows appear here." />
              </div>
            ) : (
              windows.map((w) => {
                const linkedBatches = batches.filter((b) => b.maintenance_window_id === w.id);
                const openCount = linkedBatches.filter((b) => b.status !== 'done' && b.status !== 'cancelled').length;
                return (
                  <div
                    key={w.id}
                    className="rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span
                            className={cn(
                              'rounded px-2 py-0.5 text-[10px] font-bold uppercase',
                              w.kind === 'outage' ? 'bg-red-100 text-red-800' : 'bg-amber-100 text-amber-900'
                            )}
                          >
                            {w.kind}
                          </span>
                          <span className="rounded bg-slate-100 px-2 py-0.5 text-[10px] font-semibold uppercase text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                            {w.status}
                          </span>
                        </div>
                        <div className="mt-1 font-mono-code text-xs text-slate-700 dark:text-slate-200">
                          {formatIstDateTime(w.starts_at)} IST {w.ends_at ? `→ ${formatIstDateTime(w.ends_at)} IST` : ''}
                        </div>
                        {w.message && <p className="mt-1 text-xs text-slate-500">{w.message}</p>}
                        <div className="mt-1 text-[11px] text-slate-400">
                          Linked batches: {linkedBatches.length} ({openCount} open)
                        </div>
                      </div>
                      {isManager && w.status !== 'closed' && w.status !== 'cancelled' && (
                        <button
                          type="button"
                          disabled={busy || openCount > 0}
                          onClick={() => void handleCloseWindow(w.id)}
                          title={openCount > 0 ? 'Finish or cancel all linked import batches first' : 'Close maintenance window'}
                          className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold hover:border-[#E88B2A] disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          Close window
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* TAB 3: Import Backup Sheet (6-step stepper) */}
      {tab === 'import' && (
        <div className="space-y-4">
          {/* Stepper */}
          <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-[#E2DBD0] bg-white p-2.5 dark:border-slate-800 dark:bg-slate-900">
            {IMPORT_STEPS.map((st) => (
              <button
                key={st.id}
                type="button"
                onClick={() => setStep(st.id)}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold',
                  step === st.id
                    ? 'bg-[#E88B2A] text-[#0A1628]'
                    : st.id < step
                      ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300'
                      : 'text-slate-500 hover:bg-slate-50 dark:hover:bg-slate-800'
                )}
              >
                <span className="font-mono-code text-[10px]">{st.id}</span>
                <span>{st.label}</span>
                {st.id === 4 && openConflicts.length > 0 && (
                  <span className="rounded-full bg-red-600 px-1.5 py-0.2 text-[10px] text-white">
                    {openConflicts.length}
                  </span>
                )}
              </button>
            ))}
          </div>

          {/* STEP 1: Upload + Past Batches */}
          {step === 1 && (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
              <div className="rounded-xl border-2 border-dashed border-[#CBD5E1] bg-white p-8 text-center dark:border-slate-700 dark:bg-slate-900 lg:col-span-6">
                <Upload className="mx-auto h-8 w-8 text-[#E88B2A]" />
                <h2 className="mt-2 text-sm font-semibold">Upload filled Excel backup sheet (.xlsx)</h2>
                <p className="mt-1 text-xs text-slate-500">
                  Uploading the same file twice is automatically blocked. The server cleans, checks, orders by IST time, and runs a safe dry run.
                </p>
                <label className="mt-4 inline-flex cursor-pointer items-center gap-2 rounded-lg bg-[#E88B2A] px-4 py-2 text-xs font-semibold text-[#0A1628] hover:bg-[#d67d20]">
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileSpreadsheet className="h-4 w-4" />}
                  Choose .xlsx file
                  <input
                    type="file"
                    accept=".xlsx"
                    className="hidden"
                    disabled={busy}
                    onChange={(e) => {
                      const f = e.target.files?.[0] ?? null;
                      e.target.value = '';
                      void handleUploadWorkbook(f);
                    }}
                  />
                </label>
              </div>

              <div className="rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900 lg:col-span-6">
                <h3 className="mb-2 text-sm font-semibold">Recent Import Batches</h3>
                {batches.length === 0 ? (
                  <p className="text-xs text-slate-500">No backup sheets imported yet.</p>
                ) : (
                  <div className="space-y-2">
                    {batches.map((b) => (
                      <button
                        key={b.id}
                        type="button"
                        onClick={() => {
                          setSelectedBatchId(b.id);
                          setStep(b.status === 'done' ? 6 : b.status === 'needs_review' ? 4 : 2);
                        }}
                        className={cn(
                          'flex w-full items-center justify-between rounded-lg border px-3 py-2 text-left text-xs hover:border-[#E88B2A]',
                          selectedBatchId === b.id ? 'border-[#E88B2A] bg-amber-50/40' : 'border-slate-200 dark:border-slate-700'
                        )}
                      >
                        <div>
                          <div className="font-semibold">{b.file_name}</div>
                          <div className="font-mono-code text-[10px] text-slate-400">
                            {formatIstDateTime(b.created_at)} IST · {b.counts?.rows_in ?? 0} rows
                          </div>
                        </div>
                        <span className="rounded bg-slate-100 px-2 py-0.5 text-[10px] font-bold uppercase text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                          {b.status.replace('_', ' ')}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* STEP 2: Clean & Check (with inline edit) */}
          {step === 2 && detail && (
            <div className="space-y-3 rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold">Cleaned rows in time order ({detail.rows.length})</h2>
                  <p className="text-xs text-slate-500">
                    Errors: {errorRows.length}. Fix any wrong cell inline — original sheet value is preserved for audit.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setStep(3)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#0A1628] px-3 py-1.5 text-xs font-semibold text-white dark:bg-[#E88B2A] dark:text-[#0A1628]"
                >
                  Next: Dry Run
                </button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[760px] text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-[10px] uppercase text-slate-500 dark:border-slate-800 dark:bg-slate-800/60">
                    <tr>
                      <th className="px-3 py-2">Time (IST)</th>
                      <th className="px-3 py-2">Sheet #</th>
                      <th className="px-3 py-2">Container / Ref</th>
                      <th className="px-3 py-2">Slot</th>
                      <th className="px-3 py-2">Status / Check</th>
                      <th className="px-3 py-2 text-right">Edit</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {detail.rows.map((r) => {
                      const isEditing = editingRowId === r.id;
                      return (
                        <tr key={r.id} className={r.status === 'error' ? 'bg-red-50/40' : ''}>
                          <td className="px-3 py-2 font-mono-code text-[11px]">
                            {isEditing ? (
                              <input
                                type="datetime-local"
                                value={editDateTime}
                                onChange={(e) => setEditDateTime(e.target.value)}
                                className="rounded border px-1.5 py-0.5 text-[11px]"
                              />
                            ) : r.occurred_at ? (
                              formatIstDateTime(r.occurred_at)
                            ) : (
                              '—'
                            )}
                          </td>
                          <td className="px-3 py-2 font-mono-code text-[11px]">
                            {r.sheet} #{r.row_no}
                          </td>
                          <td className="px-3 py-2 font-mono-code text-[11px]">
                            {isEditing ? (
                              <input
                                type="text"
                                value={editContainerNo}
                                onChange={(e) => setEditContainerNo(e.target.value)}
                                className="w-32 rounded border px-1.5 py-0.5 text-[11px]"
                              />
                            ) : (
                              String(r.data?.container_no ?? r.data?.ro_no ?? r.data?.receipt_no ?? '—')
                            )}
                          </td>
                          <td className="px-3 py-2 font-mono-code text-[11px]">
                            {isEditing ? (
                              <input
                                type="text"
                                value={editSlot}
                                onChange={(e) => setEditSlot(e.target.value)}
                                className="w-24 rounded border px-1.5 py-0.5 text-[11px]"
                              />
                            ) : (
                              String(r.data?.slot ?? r.data?.to_slot ?? '—')
                            )}
                          </td>
                          <td className="px-3 py-2">
                            <span
                              className={cn(
                                'rounded px-1.5 py-0.5 text-[10px] font-bold uppercase',
                                r.status === 'applied'
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : r.status === 'error' || r.status === 'rejected' || r.status === 'conflict'
                                    ? 'bg-red-100 text-red-800'
                                    : r.status === 'warning'
                                      ? 'bg-amber-100 text-amber-800'
                                      : 'bg-slate-100 text-slate-700'
                              )}
                            >
                              {r.status}
                            </span>
                            {r.error_message && (
                              <div className="mt-0.5 text-[11px] text-red-700">{r.error_message}</div>
                            )}
                          </td>
                          <td className="px-3 py-2 text-right">
                            {isEditing ? (
                              <div className="inline-flex gap-1">
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleSaveRowEdit(r)}
                                  className="rounded bg-[#E88B2A] px-2 py-1 text-[10px] font-bold text-[#0A1628]"
                                >
                                  Save
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingRowId(null)}
                                  className="rounded border px-2 py-1 text-[10px]"
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              r.status !== 'applied' && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingRowId(r.id);
                                    setEditContainerNo(String(r.data?.container_no ?? ''));
                                    setEditSlot(String(r.data?.slot ?? r.data?.to_slot ?? ''));
                                    setEditDateTime(r.occurred_at ? r.occurred_at.slice(0, 16) : '');
                                  }}
                                  className="rounded border border-slate-300 px-2 py-1 text-[10px] font-semibold hover:border-[#E88B2A]"
                                >
                                  Fix
                                </button>
                              )
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* STEP 3: Dry Run */}
          {step === 3 && (
            <div className="space-y-3 rounded-xl border border-[#E2DBD0] bg-white p-6 text-center dark:border-slate-800 dark:bg-slate-900">
              <RefreshCw className="mx-auto h-8 w-8 text-[#E88B2A]" />
              <h2 className="text-sm font-semibold">Practice run (nothing is saved)</h2>
              <p className="mx-auto max-w-lg text-xs text-slate-500">
                Runs every row in time order through the real database command handlers inside a rolled-back sub-transaction, checking slots, open visits, paper backup numbers, release orders, and 2-hour app duplicates.
              </p>
              <button
                type="button"
                disabled={busy || !selectedBatchId}
                onClick={() => void handleRunDryRun()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#E88B2A] px-4 py-2 text-xs font-semibold text-[#0A1628] disabled:opacity-50"
              >
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
                Run dry run now
              </button>
            </div>
          )}

          {/* STEP 4: Resolve Conflicts */}
          {step === 4 && (
            <div className="space-y-3">
              {openConflicts.length === 0 ? (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-6 text-center dark:border-emerald-800 dark:bg-emerald-950/30">
                  <CheckCircle2 className="mx-auto h-7 w-7 text-emerald-600" />
                  <p className="mt-2 text-sm font-semibold text-emerald-900 dark:text-emerald-200">
                    No open conflicts!
                  </p>
                  <button
                    type="button"
                    onClick={() => void handleRunDryRun()}
                    className="mt-3 rounded-lg bg-[#E88B2A] px-3 py-1.5 text-xs font-semibold text-[#0A1628]"
                  >
                    Re-run dry run &amp; continue to Apply
                  </button>
                </div>
              ) : (
                openConflicts.map((cf) => {
                  const row = detail?.rows.find((r) => r.id === cf.row_id);
                  const meta = CONFLICT_META[cf.code] ?? {
                    title: cf.code,
                    description: cf.detail,
                    choices: [{ code: 'skip', label: 'Skip row' }],
                  };
                  return (
                    <div
                      key={cf.id}
                      className="rounded-xl border border-amber-200 bg-white p-4 dark:border-amber-800 dark:bg-slate-900"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2 text-xs font-bold text-red-700">
                            <ShieldAlert className="h-4 w-4" />
                            <span>{meta.title}</span>
                            <span className="font-mono-code rounded bg-red-100 px-1.5 py-0.5 text-[10px]">
                              {cf.code}
                            </span>
                          </div>
                          <div className="mt-1 font-mono-code text-[11px] text-slate-600 dark:text-slate-300">
                            {row ? `${row.sheet} #${row.row_no} · ${String(row.data?.container_no ?? '')}` : cf.row_id}
                          </div>
                          <p className="mt-1 text-xs text-slate-700 dark:text-slate-200">{cf.detail}</p>
                        </div>
                      </div>

                      <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <input
                          type="text"
                          value={reasons[cf.id] ?? ''}
                          onChange={(e) => setReasons((prev) => ({ ...prev, [cf.id]: e.target.value }))}
                          placeholder="Reason for decision (required)…"
                          className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
                        />
                        <input
                          type="text"
                          value={patchInputs[cf.id] ?? ''}
                          onChange={(e) => setPatchInputs((prev) => ({ ...prev, [cf.id]: e.target.value }))}
                          placeholder="New slot / container / RO (if choice needs it)"
                          className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
                        />
                      </div>

                      <div className="mt-2.5 flex flex-wrap gap-2">
                        {meta.choices.map((ch) => (
                          <button
                            key={ch.code}
                            type="button"
                            disabled={busy}
                            onClick={() => void handleResolveConflict(cf, ch.code)}
                            className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-semibold hover:border-[#E88B2A] hover:bg-amber-50 dark:border-slate-700 dark:bg-slate-800"
                          >
                            {ch.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}

          {/* STEP 5: Apply */}
          {step === 5 && (
            <div className="space-y-3 rounded-xl border border-[#E2DBD0] bg-white p-6 text-center dark:border-slate-800 dark:bg-slate-900">
              <AlertTriangle className="mx-auto h-8 w-8 text-[#E88B2A]" />
              <h2 className="text-sm font-semibold">Apply rows via live commands</h2>
              <p className="mx-auto max-w-lg text-xs text-slate-500">
                Each row runs in time order with <span className="font-mono-code">source = excel_backup</span>, its real IST sheet time, and a deterministic UUID v5 id so re-running never duplicates records.
              </p>
              {applyProgress && (
                <div className="font-mono-code text-xs text-slate-700 dark:text-slate-200">
                  Processed: {applyProgress.done} · Remaining: {applyProgress.remaining}
                </div>
              )}
              <button
                type="button"
                disabled={busy || !selectedBatchId || openConflicts.length > 0}
                onClick={() => void handleApplyChunks()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#E88B2A] px-5 py-2 text-xs font-bold text-[#0A1628] disabled:opacity-50"
              >
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                Apply backup batch
              </button>
            </div>
          )}

          {/* STEP 6: Reconciliation Report */}
          {step === 6 && detail?.batch && (
            <div className="space-y-4 rounded-xl border border-[#E2DBD0] bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  {rOk ? (
                    <CheckCircle2 className="h-6 w-6 text-emerald-600" />
                  ) : (
                    <XCircle className="h-6 w-6 text-red-600" />
                  )}
                  <div>
                    <h2 className="text-sm font-bold">
                      Backup Import Report — {rOk ? 'Yard count matches' : 'Check yard counts'}
                    </h2>
                    <div className="font-mono-code text-[11px] text-slate-500">
                      {detail.batch.file_name} · {detail.batch.status.toUpperCase()}
                    </div>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <a
                    href={`/api/docs/backup-report/${detail.batch.id}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold hover:border-[#E88B2A]"
                  >
                    <FileText className="h-3.5 w-3.5" />
                    Report PDF
                  </a>
                  {openWindow && isManager && (
                    <button
                      type="button"
                      onClick={() => void handleCloseWindow(openWindow.id)}
                      className="rounded-lg bg-[#0A1628] px-3 py-1.5 text-xs font-semibold text-white dark:bg-[#E88B2A] dark:text-[#0A1628]"
                    >
                      Close maintenance window
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
                  <div className="text-[11px] text-slate-500">Before</div>
                  <div className="font-mono-code text-xl font-bold">{rBefore}</div>
                </div>
                <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
                  <div className="text-[11px] text-emerald-700">+ Gate Ins</div>
                  <div className="font-mono-code text-xl font-bold text-emerald-700">+{rIns}</div>
                </div>
                <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
                  <div className="text-[11px] text-sky-700">- Gate Outs</div>
                  <div className="font-mono-code text-xl font-bold text-sky-700">-{rOuts}</div>
                </div>
                <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
                  <div className="text-[11px] text-slate-500">After</div>
                  <div className="font-mono-code text-xl font-bold">{rAfter}</div>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full min-w-[520px] text-left text-xs">
                  <thead className="border-b bg-slate-50 text-[10px] uppercase text-slate-500 dark:border-slate-800 dark:bg-slate-800/60">
                    <tr>
                      <th className="px-3 py-2">Sheet</th>
                      <th className="px-3 py-2 text-right">In</th>
                      <th className="px-3 py-2 text-right">Applied</th>
                      <th className="px-3 py-2 text-right">Skipped</th>
                      <th className="px-3 py-2 text-right">Rejected</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {CONTINUITY_SHEETS.map((sheet) => {
                      const sRows = detail.rows.filter((r) => r.sheet === sheet);
                      return (
                        <tr key={sheet}>
                          <td className="px-3 py-2 font-medium">{sheet}</td>
                          <td className="px-3 py-2 text-right font-mono-code">{sRows.length}</td>
                          <td className="px-3 py-2 text-right font-mono-code text-emerald-700">
                            {sRows.filter((r) => r.status === 'applied').length}
                          </td>
                          <td className="px-3 py-2 text-right font-mono-code text-slate-500">
                            {sRows.filter((r) => r.status === 'skipped').length}
                          </td>
                          <td className="px-3 py-2 text-right font-mono-code text-red-700">
                            {sRows.filter((r) => r.status === 'rejected' || r.status === 'error').length}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="flex items-center justify-between border-t border-slate-100 pt-3 text-[11px] text-slate-500 dark:border-slate-800">
                <span>Uploaded {formatIstDateTime(detail.batch.created_at)} IST</span>
                <Link href="/stock" className="font-semibold text-[#E88B2A] hover:underline">
                  Verify in Empty Stock →
                </Link>
              </div>
            </div>
          )}

          {detailQuery.error && <ErrorBanner message="Failed to load import batch details." />}
        </div>
      )}
    </div>
  );
}
