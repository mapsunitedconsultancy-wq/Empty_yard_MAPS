'use client';

import { useMemo, useState, type FormEvent } from 'react';
import Link from 'next/link';
import {
  CheckCircle2,
  Droplets,
  FileText,
  MapPin,
  Plus,
  Search,
  X,
  XCircle,
} from 'lucide-react';
import { useDepotSession } from '@/components/providers';
import { ErrorBanner, PageSkeleton } from '@/components/ui/enterprise-states';
import { GradeChip, StatusChip } from '@/components/ui/status-chip';
import { useDailyStock, useWashData } from '@/lib/data';
import { formatIstDateTime } from '@/lib/domain/dates';
import { formatContainerNo } from '@/lib/domain/iso6346';
import { formatInrFromPaise } from '@/lib/domain/money';
import { syncSend } from '@/lib/sync';

export default function WashingPage() {
  const { activeDepotId } = useDepotSession();
  const washQuery = useWashData(activeDepotId);
  const stockQuery = useDailyStock(activeDepotId);

  const [showDrawer, setShowDrawer] = useState(false);
  const [visitId, setVisitId] = useState('');
  const [washType, setWashType] = useState('');
  const [search, setSearch] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const jobs = washQuery.data?.jobs ?? [];
  const types = washQuery.data?.washTypes ?? [];
  const stock = stockQuery.data ?? [];

  const stockByVisit = useMemo(() => {
    const map = new Map<string, (typeof stock)[number]>();
    for (const s of stock) map.set(s.visit_id, s);
    return map;
  }, [stock]);

  const activeWashVisitIds = useMemo(
    () => new Set(jobs.filter((j) => j.status === 'in_wash').map((j) => j.visit_id)),
    [jobs]
  );

  const eligible = useMemo(
    () =>
      stock.filter(
        (b) =>
          !activeWashVisitIds.has(b.visit_id) &&
          ['Awaiting wash', 'Surveyed', 'Available', 'In stack'].includes(b.status)
      ),
    [stock, activeWashVisitIds]
  );

  const selectedWashType = washType || types[0]?.code || '';

  const q = search.trim().toLowerCase();

  const queueItems = useMemo(
    () =>
      stock
        .filter(
          (b) =>
            !activeWashVisitIds.has(b.visit_id) &&
            (b.status === 'Awaiting wash' || b.cleanliness === 'needs_wash')
        )
        .filter((b) => !q || b.container_no.toLowerCase().includes(q) || (b.owner_name ?? '').toLowerCase().includes(q)),
    [stock, activeWashVisitIds, q]
  );

  const inWashJobs = useMemo(
    () =>
      jobs
        .filter((j) => j.status === 'in_wash')
        .filter((j) => !q || (j.visit?.container?.number ?? '').toLowerCase().includes(q)),
    [jobs, q]
  );

  const doneJobs = useMemo(
    () =>
      jobs
        .filter((j) => j.status === 'done')
        .filter((j) => !q || (j.visit?.container?.number ?? '').toLowerCase().includes(q)),
    [jobs, q]
  );

  const cancelledJobs = useMemo(
    () =>
      jobs
        .filter((j) => j.status === 'cancelled')
        .filter((j) => !q || (j.visit?.container?.number ?? '').toLowerCase().includes(q)),
    [jobs, q]
  );

  async function handleStart(e: FormEvent) {
    e.preventDefault();
    if (!activeDepotId || !visitId || !selectedWashType) return;
    setBusyId('new');
    try {
      await syncSend('wash.start', { visit_id: visitId, wash_type_code: selectedWashType }, { depotId: activeDepotId });
      setVisitId('');
      setShowDrawer(false);
      setNote('Wash job started on device — syncing to Supabase.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleQuickStart(targetVisitId: string) {
    if (!activeDepotId || !selectedWashType) {
      setVisitId(targetVisitId);
      setShowDrawer(true);
      return;
    }
    setBusyId(targetVisitId);
    try {
      await syncSend('wash.start', { visit_id: targetVisitId, wash_type_code: selectedWashType }, { depotId: activeDepotId });
      setNote('Wash job moved to In Wash Bay.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleDone(id: string) {
    if (!activeDepotId) return;
    setBusyId(id);
    try {
      await syncSend('wash.done', { wash_job_id: id }, { depotId: activeDepotId });
      setNote('Wash completion queued (auto-issues CC certificate & grade upgrade).');
    } finally {
      setBusyId(null);
    }
  }

  async function handleCancel(id: string) {
    if (!activeDepotId) return;
    setBusyId(id);
    try {
      await syncSend('wash.cancel', { wash_job_id: id }, { depotId: activeDepotId });
      setNote('Wash cancellation queued.');
    } finally {
      setBusyId(null);
    }
  }

  if (washQuery.isLoading) return <PageSkeleton title="Washing & Cleaning Bay" />;
  if (washQuery.error) {
    return <ErrorBanner message="Unable to load wash bay data." onRetry={() => void washQuery.refetch()} />;
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold">Washing &amp; Cleaning Bay</h1>
          <p className="text-xs text-slate-500">
            Kanban workflow for wash queue, active bay jobs, cleaning certificates (CC-), and automatic grade upgrades
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowDrawer((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#E88B2A] px-3.5 py-2 text-xs font-semibold text-[#0A1628] shadow-sm hover:bg-[#d97d1e]"
        >
          {showDrawer ? <X className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
          {showDrawer ? 'Close Form' : 'Start Wash Job'}
        </button>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] font-medium text-slate-500">Awaiting Wash</div>
          <div className="font-mono-code mt-1 text-2xl font-bold text-amber-600">{queueItems.length}</div>
        </div>
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] font-medium text-slate-500">In Wash Bay</div>
          <div className="font-mono-code mt-1 text-2xl font-bold text-[#0A1628] dark:text-white">{inWashJobs.length}</div>
        </div>
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] font-medium text-slate-500">Completed</div>
          <div className="font-mono-code mt-1 text-2xl font-bold text-emerald-600">{doneJobs.length}</div>
        </div>
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] font-medium text-slate-500">Cancelled</div>
          <div className="font-mono-code mt-1 text-2xl font-bold text-slate-500">{cancelledJobs.length}</div>
        </div>
      </div>

      {note && (
        <div className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-800">
          <span>{note}</span>
          <button type="button" onClick={() => setNote(null)} className="text-emerald-700 hover:underline">Dismiss</button>
        </div>
      )}

      {showDrawer && (
        <form
          onSubmit={handleStart}
          className="grid grid-cols-1 gap-3 rounded-xl border border-[#E88B2A]/40 bg-white p-4 shadow-sm sm:grid-cols-3 dark:border-slate-800 dark:bg-slate-900"
        >
          <div className="sm:col-span-3 flex items-center justify-between">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#0A1628] dark:text-slate-100">
              <Droplets className="h-4 w-4 text-[#E88B2A]" /> New Wash Job
            </div>
          </div>
          <select
            required
            value={visitId}
            onChange={(e) => setVisitId(e.target.value)}
            className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
          >
            <option value="">Select in-yard container</option>
            {eligible.map((b) => (
              <option key={b.visit_id} value={b.visit_id}>
                {formatContainerNo(b.container_no)} · {b.iso_code || b.type_group || '—'} · Grade {b.grade ?? '—'} ({b.status})
              </option>
            ))}
          </select>
          <select
            required
            value={selectedWashType}
            onChange={(e) => setWashType(e.target.value)}
            className="h-10 rounded-lg border border-[#E2DBD0] bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
          >
            {types.length === 0 ? (
              <option value="">No wash types configured in Masters</option>
            ) : (
              types.map((t) => (
                <option key={t.code} value={t.code}>
                  {t.name} ({formatInrFromPaise(t.default_rate_paise, { showDecimals: false })})
                  {t.upgrades_grade ? ` → Grade ${t.upgrades_grade}` : ''}
                </option>
              ))
            )}
          </select>
          <button
            type="submit"
            disabled={busyId === 'new' || types.length === 0}
            className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg bg-[#E88B2A] px-4 text-xs font-semibold text-[#0A1628] disabled:opacity-50"
          >
            <Droplets className="h-3.5 w-3.5" /> Start Wash
          </button>
        </form>
      )}

      {/* Search bar */}
      <div className="relative max-w-sm">
        <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Filter by container number or line..."
          className="h-9 w-full rounded-lg border border-[#E2DBD0] bg-white pr-3 pl-8 text-xs dark:border-slate-700 dark:bg-slate-900"
        />
      </div>

      {/* 4-Column Kanban Board */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-4">
        {/* Column 1: Queue */}
        <div className="flex flex-col rounded-xl border border-[#E2DBD0] bg-[#FAF8F4] p-3 dark:border-slate-800 dark:bg-slate-900/60">
          <div className="mb-3 flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">Queue</span>
            <span className="font-mono-code rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
              {queueItems.length}
            </span>
          </div>
          <div className="space-y-2.5">
            {queueItems.length === 0 ? (
              <p className="rounded-lg border border-dashed border-[#E2DBD0] p-4 text-center text-[11px] text-slate-400">
                No containers awaiting wash
              </p>
            ) : (
              queueItems.map((b) => (
                <div key={b.visit_id} className="rounded-lg border border-[#E2DBD0] bg-white p-3 shadow-xs dark:border-slate-700 dark:bg-slate-900">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-mono-code text-xs font-bold">{formatContainerNo(b.container_no)}</div>
                      <div className="text-[11px] text-slate-500">
                        {b.owner_name || '—'} · {b.iso_code || b.type_group || '—'}
                      </div>
                    </div>
                    <GradeChip grade={b.grade} />
                  </div>
                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-1.5">
                    {b.slot_code ? (
                      <Link
                        href={`/map?loc=${encodeURIComponent(b.slot_code)}`}
                        className="font-mono-code inline-flex items-center gap-1 rounded border border-[#E2DBD0] px-1.5 py-0.5 text-[10px] text-slate-600 hover:border-[#E88B2A] dark:border-slate-700 dark:text-slate-300"
                      >
                        <MapPin className="h-2.5 w-2.5 text-[#E88B2A]" /> {b.slot_code}
                      </Link>
                    ) : (
                      <span className="text-[10px] text-slate-400">—</span>
                    )}
                    <button
                      type="button"
                      disabled={busyId === b.visit_id}
                      onClick={() => void handleQuickStart(b.visit_id)}
                      className="inline-flex items-center gap-1 rounded bg-[#E88B2A] px-2 py-1 text-[11px] font-semibold text-[#0A1628] disabled:opacity-50"
                    >
                      <Droplets className="h-3 w-3" /> Start Wash
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Column 2: In Wash Bay */}
        <div className="flex flex-col rounded-xl border border-[#E2DBD0] bg-[#FAF8F4] p-3 dark:border-slate-800 dark:bg-slate-900/60">
          <div className="mb-3 flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">In Wash Bay</span>
            <span className="font-mono-code rounded-full bg-blue-100 px-2 py-0.5 text-[11px] font-semibold text-blue-800">
              {inWashJobs.length}
            </span>
          </div>
          <div className="space-y-2.5">
            {inWashJobs.length === 0 ? (
              <p className="rounded-lg border border-dashed border-[#E2DBD0] p-4 text-center text-[11px] text-slate-400">
                Wash bay idle
              </p>
            ) : (
              inWashJobs.map((j) => {
                const st = stockByVisit.get(j.visit_id);
                return (
                  <div key={j.id} className="rounded-lg border border-blue-200 bg-white p-3 shadow-xs dark:border-slate-700 dark:bg-slate-900">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-mono-code text-xs font-bold">
                          {j.visit?.container?.number ? formatContainerNo(j.visit.container.number) : '—'}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {j.wash_type_code} · {formatIstDateTime(j.started_at)}
                        </div>
                      </div>
                      <GradeChip grade={j.before_grade} />
                    </div>
                    <div className="mt-2.5 flex flex-wrap items-center justify-between gap-1.5">
                      {st?.slot_code ? (
                        <Link
                          href={`/map?loc=${encodeURIComponent(st.slot_code)}`}
                          className="font-mono-code inline-flex items-center gap-1 rounded border border-[#E2DBD0] px-1.5 py-0.5 text-[10px] text-slate-600 hover:border-[#E88B2A] dark:border-slate-700 dark:text-slate-300"
                        >
                          <MapPin className="h-2.5 w-2.5 text-[#E88B2A]" /> {st.slot_code}
                        </Link>
                      ) : (
                        <span className="text-[10px] text-slate-400">—</span>
                      )}
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          disabled={busyId === j.id}
                          onClick={() => void handleDone(j.id)}
                          className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2 py-1 text-[11px] font-semibold text-white disabled:opacity-50"
                        >
                          <CheckCircle2 className="h-3 w-3" /> Complete
                        </button>
                        <button
                          type="button"
                          disabled={busyId === j.id}
                          onClick={() => void handleCancel(j.id)}
                          className="inline-flex items-center gap-1 rounded border border-red-200 px-1.5 py-1 text-[11px] text-red-700"
                          title="Cancel wash job"
                        >
                          <XCircle className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Column 3: Completed */}
        <div className="flex flex-col rounded-xl border border-[#E2DBD0] bg-[#FAF8F4] p-3 dark:border-slate-800 dark:bg-slate-900/60">
          <div className="mb-3 flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">Done</span>
            <span className="font-mono-code rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
              {doneJobs.length}
            </span>
          </div>
          <div className="space-y-2.5">
            {doneJobs.length === 0 ? (
              <p className="rounded-lg border border-dashed border-[#E2DBD0] p-4 text-center text-[11px] text-slate-400">
                No completed washes yet
              </p>
            ) : (
              doneJobs.map((j) => (
                <div key={j.id} className="rounded-lg border border-emerald-200 bg-white p-3 shadow-xs dark:border-slate-700 dark:bg-slate-900">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-mono-code text-xs font-bold">
                        {j.visit?.container?.number ? formatContainerNo(j.visit.container.number) : '—'}
                      </div>
                      <div className="font-mono-code text-[11px] text-slate-500">
                        {j.certificate_no ?? 'CC pending'} · {formatIstDateTime(j.done_at)}
                      </div>
                    </div>
                    <span className="inline-flex items-center gap-1">
                      <GradeChip grade={j.before_grade} />
                      {j.after_grade && j.after_grade !== j.before_grade && (
                        <>
                          <span className="text-xs font-bold text-emerald-600">→</span>
                          <GradeChip grade={j.after_grade} />
                        </>
                      )}
                    </span>
                  </div>
                  <div className="mt-2.5 flex items-center justify-between">
                    <span className="text-[11px] text-slate-500">{j.wash_type_code}</span>
                    <a
                      href={`/api/docs/cleaning-cert/${encodeURIComponent(j.id)}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 rounded border border-[#E2DBD0] px-2 py-1 text-[11px] font-medium hover:border-[#E88B2A] dark:border-slate-700"
                    >
                      <FileText className="h-3 w-3" /> Cert PDF
                    </a>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Column 4: Cancelled */}
        <div className="flex flex-col rounded-xl border border-[#E2DBD0] bg-[#FAF8F4] p-3 dark:border-slate-800 dark:bg-slate-900/60">
          <div className="mb-3 flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">Cancelled</span>
            <span className="font-mono-code rounded-full bg-slate-200 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
              {cancelledJobs.length}
            </span>
          </div>
          <div className="space-y-2.5">
            {cancelledJobs.length === 0 ? (
              <p className="rounded-lg border border-dashed border-[#E2DBD0] p-4 text-center text-[11px] text-slate-400">
                No cancelled wash jobs
              </p>
            ) : (
              cancelledJobs.map((j) => (
                <div key={j.id} className="rounded-lg border border-[#E2DBD0] bg-white p-3 opacity-80 dark:border-slate-700 dark:bg-slate-900">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-mono-code text-xs font-bold">
                        {j.visit?.container?.number ? formatContainerNo(j.visit.container.number) : '—'}
                      </div>
                      <div className="text-[11px] text-slate-500">{j.wash_type_code}</div>
                    </div>
                    <StatusChip status={j.status} />
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
