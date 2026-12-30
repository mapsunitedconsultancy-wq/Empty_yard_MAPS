'use client';

import { useMemo, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useQueryClient } from '@tanstack/react-query';
import {
  FileText,
  Lock,
  MapPin,
  Play,
  Plus,
  Search,
  Send,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import { waitForOutboxResult } from '@/components/billing/outbox-wait';
import { MrPricePanel, MrStepChip } from '@/components/mr/mr-price-panel';
import { useDepotSession } from '@/components/providers';
import { EmptyTableState, ErrorBanner, PageSkeleton } from '@/components/ui/enterprise-states';
import { useDailyStock, useMrData } from '@/lib/data';
import { formatIstDateTime } from '@/lib/domain/dates';
import { formatContainerNo } from '@/lib/domain/iso6346';
import { formatLineDisplayName } from '@/lib/domain/lines';
import { formatInrFromPaise } from '@/lib/domain/money';
import {
  DAMAGE_CODE_LABELS,
  formatRupeesWhole,
  getFinalPaise,
  getMrPriceStep,
  getQuotedPaise,
  isMrPriceLocked,
  parseRupeesInputToPaise,
  REPAIR_METHOD_LABELS,
} from '@/lib/domain/mr-price';
import { drain, getSyncDb, syncSend } from '@/lib/sync';

interface DraftLine {
  locCode: string;
  damageCode: string;
  repairCode: string;
  labourRupees: string;
  materialRupees: string;
  payer: 'line' | 'party' | 'lessor' | 'lessee';
}

const EMPTY_LINE: DraftLine = {
  locCode: '',
  damageCode: '',
  repairCode: '',
  labourRupees: '',
  materialRupees: '',
  payer: 'line',
};

const PRICE_STAGE_FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'waiting', label: 'Waiting for line' },
  { key: 'approved', label: 'Approved' },
  { key: 'invoiced', label: 'Invoiced' },
  { key: 'rejected', label: 'Rejected' },
] as const;

type PriceStageFilter = (typeof PRICE_STAGE_FILTERS)[number]['key'];

function isMissingMigrationError(err: unknown): boolean {
  const msg = String((err as { message?: string; code?: string } | null)?.message ?? '');
  const code = String((err as { code?: string } | null)?.code ?? '');
  return (
    ['42P01', '42703', 'PGRST204', 'PGRST205'].includes(code) ||
    msg.includes('estimate_prices') ||
    msg.includes('price_step')
  );
}

export default function MrEstimatesPage() {
  const queryClient = useQueryClient();
  const { activeDepotId } = useDepotSession();
  const mrQuery = useMrData(activeDepotId);
  const stockQuery = useDailyStock(activeDepotId);

  const [showDrawer, setShowDrawer] = useState(false);
  const [selectedEstId, setSelectedEstId] = useState<string | null>(null);
  const [visitId, setVisitId] = useState('');
  const [boxSearch, setBoxSearch] = useState('');
  const [finalPriceRupees, setFinalPriceRupees] = useState('');
  const [estPayer, setEstPayer] = useState<'line' | 'party' | 'lessor' | 'lessee'>('line');
  const [estNote, setEstNote] = useState('');
  const [estPhotoFile, setEstPhotoFile] = useState<File | null>(null);
  const [showIiclLines, setShowIiclLines] = useState(false);
  const [lines, setLines] = useState<DraftLine[]>([{ ...EMPTY_LINE }]);
  const [stageFilter, setStageFilter] = useState<PriceStageFilter>('all');
  const [search, setSearch] = useState('');
  const [saving, setSaving] = useState(false);
  const [busyActionId, setBusyActionId] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const estimates = useMemo(() => mrQuery.data?.estimates ?? [], [mrQuery.data]);
  const repairs = useMemo(() => mrQuery.data?.repairs ?? [], [mrQuery.data]);
  const allEstimateLines = useMemo(() => mrQuery.data?.lines ?? [], [mrQuery.data]);
  const allPriceHistory = useMemo(() => mrQuery.data?.priceHistory ?? [], [mrQuery.data]);
  const stock = useMemo(() => stockQuery.data ?? [], [stockQuery.data]);

  const damageOptions = useMemo(() => {
    const dbRows = mrQuery.data?.damageCodes ?? [];
    if (dbRows.length > 0) return dbRows;
    return Object.entries(DAMAGE_CODE_LABELS)
      .slice(0, 8)
      .map(([code, name]) => ({ code, name }));
  }, [mrQuery.data?.damageCodes]);

  const repairOptions = useMemo(() => {
    const dbRows = mrQuery.data?.repairMethods ?? [];
    if (dbRows.length > 0) return dbRows;
    return Object.entries(REPAIR_METHOD_LABELS).map(([code, name]) => ({ code, name }));
  }, [mrQuery.data?.repairMethods]);

  const filteredStockOptions = useMemo(() => {
    const q = boxSearch.trim().toUpperCase().replace(/\s+/g, '');
    if (!q) return stock;
    return stock.filter(
      (b) =>
        b.container_no.toUpperCase().includes(q) ||
        (b.owner_name ?? '').toUpperCase().includes(q) ||
        (b.slot_code ?? '').toUpperCase().includes(q)
    );
  }, [stock, boxSearch]);

  const stockByVisit = useMemo(() => {
    const map = new Map<string, (typeof stock)[number]>();
    for (const s of stock) map.set(s.visit_id, s);
    return map;
  }, [stock]);

  const repairByEstimate = useMemo(() => {
    const map = new Map<string, (typeof repairs)[number]>();
    for (const r of repairs) map.set(r.estimate_id, r);
    return map;
  }, [repairs]);

  const linesByEstimate = useMemo(() => {
    const map = new Map<string, (typeof allEstimateLines)>();
    for (const l of allEstimateLines) {
      const list = map.get(l.estimate_id) ?? [];
      list.push(l);
      map.set(l.estimate_id, list);
    }
    return map;
  }, [allEstimateLines]);

  const historyByEstimate = useMemo(() => {
    const map = new Map<string, (typeof allPriceHistory)>();
    for (const h of allPriceHistory) {
      const list = map.get(h.estimate_id) ?? [];
      list.push(h);
      map.set(h.estimate_id, list);
    }
    return map;
  }, [allPriceHistory]);

  const previewTotals = useMemo(() => {
    let subtotalPaise = 0;
    for (const l of lines) {
      subtotalPaise += Math.round((Number(l.labourRupees) || 0) * 100);
      subtotalPaise += Math.round((Number(l.materialRupees) || 0) * 100);
    }
    const gstPaise = Math.round(subtotalPaise * 0.18);
    return {
      subtotalPaise,
      gstPaise,
      grandTotalPaise: subtotalPaise + gstPaise,
    };
  }, [lines]);

  const stageCounts = useMemo(() => {
    const counts: Record<string, number> = {
      all: estimates.length,
      waiting: 0,
      approved: 0,
      invoiced: 0,
      rejected: 0,
    };
    for (const est of estimates) {
      const step = getMrPriceStep(est);
      if (step === 'quoted' || step === 'line_price') counts.waiting = (counts.waiting ?? 0) + 1;
      else counts[step] = (counts[step] ?? 0) + 1;
    }
    return counts;
  }, [estimates]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return estimates.filter((est) => {
      const step = getMrPriceStep(est);
      if (stageFilter === 'waiting') {
        if (step !== 'quoted' && step !== 'line_price') return false;
      } else if (stageFilter !== 'all' && step !== stageFilter) {
        return false;
      }
      if (!q) return true;
      const cNo = est.visit?.container?.number ?? '';
      const party = formatLineDisplayName(est.party);
      return (
        est.number.toLowerCase().includes(q) ||
        cNo.toLowerCase().includes(q) ||
        party.toLowerCase().includes(q)
      );
    });
  }, [estimates, stageFilter, search]);

  const selectedEst = useMemo(
    () => (selectedEstId ? estimates.find((e) => e.id === selectedEstId) ?? null : null),
    [estimates, selectedEstId]
  );

  const kpis = useMemo(() => {
    const awaitingLine = estimates.filter((e) => {
      const s = getMrPriceStep(e);
      return s === 'quoted' || s === 'line_price';
    }).length;
    const readyToInvoice = estimates.filter((e) => getMrPriceStep(e) === 'approved').length;
    const finalApprovedPaise = estimates.reduce((sum, e) => {
      const fp = getFinalPaise(e);
      return sum + (fp ?? 0);
    }, 0);
    return { total: estimates.length, awaitingLine, readyToInvoice, finalApprovedPaise };
  }, [estimates]);

  async function refreshMr() {
    if (!activeDepotId) return;
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['mr-data', activeDepotId] }),
      queryClient.invalidateQueries({ queryKey: ['approved-mr-estimates', activeDepotId] }),
      queryClient.invalidateQueries({ queryKey: ['invoices-data', activeDepotId] }),
    ]);
  }

  async function handleCreateEstimate(e: FormEvent) {
    e.preventDefault();
    if (!activeDepotId || saving) return;
    setFormError(null);
    if (!visitId) {
      setFormError('Select a container in the yard.');
      return;
    }
    const validLines = showIiclLines
      ? lines
          .filter((l) => l.locCode.trim() || Number(l.labourRupees) > 0 || Number(l.materialRupees) > 0)
          .map((l) => ({
            location_code: l.locCode.trim().toUpperCase(),
            damage_code: l.damageCode.trim().toUpperCase() || undefined,
            method_code: l.repairCode.trim().toUpperCase() || undefined,
            labour_paise: Math.round((Number(l.labourRupees) || 0) * 100),
            material_paise: Math.round((Number(l.materialRupees) || 0) * 100),
            payer: l.payer,
          }))
      : [];

    const finalPaise = finalPriceRupees.trim() ? parseRupeesInputToPaise(finalPriceRupees) : null;
    if (!finalPaise && validLines.length === 0) {
      setFormError('Enter a Final price (₹, excl. GST) or add optional repair lines.');
      return;
    }

    setSaving(true);
    try {
      let cmdId: string;
      if (finalPaise && finalPaise > 0) {
        cmdId = await syncSend(
          'estimate.create_final',
          {
            visit_id: visitId,
            final_price_paise: finalPaise,
            payer: estPayer,
            ...(estNote.trim() ? { note: estNote.trim() } : {}),
            ...(estPhotoFile ? { photo_path: `mr/${visitId}/${estPhotoFile.name}` } : {}),
            ...(validLines.length > 0 ? { lines: validLines } : {}),
          },
          { depotId: activeDepotId }
        );
      } else {
        cmdId = await syncSend(
          'estimate.create',
          {
            visit_id: visitId,
            lines: validLines,
          },
          { depotId: activeDepotId }
        );
      }
      void drain();
      const db = getSyncDb();
      const deadline = Date.now() + 8000;
      let outcome = await db.outbox.get(cmdId);
      while (
        outcome &&
        outcome.state !== 'applied' &&
        outcome.state !== 'rejected' &&
        outcome.state !== 'needs_attention' &&
        Date.now() < deadline
      ) {
        await new Promise((r) => setTimeout(r, 200));
        outcome = await db.outbox.get(cmdId);
      }
      if (outcome?.state === 'rejected' || outcome?.state === 'needs_attention') {
        setFormError(outcome.last_error ?? 'Could not save estimate.');
        return;
      }

      setVisitId('');
      setBoxSearch('');
      setFinalPriceRupees('');
      setEstPayer('line');
      setEstNote('');
      setEstPhotoFile(null);
      setShowIiclLines(false);
      setLines([{ ...EMPTY_LINE }]);
      setShowDrawer(false);
      setNote(
        finalPaise && finalPaise > 0
          ? `Approved final price saved (${formatRupeesWhole(finalPaise)}, locked).`
          : 'M&R Estimate quoted from repair lines — waiting for line.'
      );
      await refreshMr();
    } finally {
      setSaving(false);
    }
  }

  async function runQuickCmd(
    type: 'estimate.send' | 'repair.start',
    estimateId: string
  ) {
    if (!activeDepotId || busyActionId) return;
    setBusyActionId(estimateId);
    try {
      const cmdId = await syncSend(type, { estimate_id: estimateId }, { depotId: activeDepotId });
      void drain();
      const res = await waitForOutboxResult(cmdId);
      if (res?.state === 'rejected' || res?.state === 'needs_attention') {
        const rawErr = res.last_error ?? 'Server refused this action.';
        const errCode = res.result?.code ?? '';
        setNote(
          errCode === 'PRICE_LOCKED' || /PRICE_LOCKED/i.test(rawErr)
            ? 'This price is already approved and locked'
            : rawErr
        );
        await refreshMr();
        return;
      }
      setNote(type === 'estimate.send' ? 'Quote sent to line — syncing.' : 'Repair job started — syncing.');
      await refreshMr();
    } finally {
      setBusyActionId(null);
    }
  }

  async function handleRepairDone(repairJobId: string) {
    if (!activeDepotId) return;
    await syncSend('repair.done', { repair_job_id: repairJobId }, { depotId: activeDepotId });
    void drain();
    setNote('Repair marked done.');
    setTimeout(() => void refreshMr(), 1000);
  }

  if (mrQuery.isLoading) return <PageSkeleton title="M&R Estimates & Repairs" />;
  if (mrQuery.error) {
    return (
      <div className="space-y-3">
        <ErrorBanner
          message={
            isMissingMigrationError(mrQuery.error)
              ? 'M&R price migration is not yet applied in Supabase. Run supabase/migrations/20261227003500_p5_mr_price_negotiation.sql in Supabase SQL Editor.'
              : 'Unable to load M&R estimates.'
          }
          onRetry={() => void mrQuery.refetch()}
        />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold">Repair estimates · prices without GST</h1>
          <p className="text-xs text-slate-500">
            Type an agreed Final price to approve and lock right away, or add optional repair lines.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowDrawer((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#E88B2A] px-3.5 py-2 text-xs font-semibold text-[#0A1628] shadow-sm hover:bg-[#d97d1e]"
        >
          {showDrawer ? <X className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
          {showDrawer ? 'Close Form' : 'New Estimate'}
        </button>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] font-medium text-slate-500">Total Estimates</div>
          <div className="font-mono-code mt-1 text-2xl font-bold">{kpis.total}</div>
        </div>
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] font-medium text-slate-500">Quoted / Line Price</div>
          <div className="font-mono-code mt-1 text-2xl font-bold text-amber-600">{kpis.awaitingLine}</div>
        </div>
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] font-medium text-slate-500">Approved (Ready to Invoice)</div>
          <div className="font-mono-code mt-1 text-2xl font-bold text-emerald-600">{kpis.readyToInvoice}</div>
        </div>
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] font-medium text-slate-500">Locked Final Value (Excl. GST)</div>
          <div className="font-mono-code mt-1 text-2xl font-bold text-emerald-700 dark:text-emerald-400">
            {formatRupeesWhole(kpis.finalApprovedPaise)}
          </div>
        </div>
      </div>

      {note && (
        <div className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200">
          <span>{note}</span>
          <button type="button" onClick={() => setNote(null)} className="text-emerald-700 hover:underline">
            Dismiss
          </button>
        </div>
      )}

      {/* Simple New Estimate Form (typed Final price + optional IICL lines) */}
      {showDrawer && (
        <form
          onSubmit={handleCreateEstimate}
          className="space-y-3 rounded-xl border border-[#E88B2A]/40 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900"
        >
          <div className="flex items-center gap-2 text-xs font-semibold">
            <Wrench className="h-4 w-4 text-[#E88B2A]" /> New Repair Estimate
          </div>

          {formError && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
              {formError}
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <div className="lg:col-span-2">
              <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                Container *
              </label>
              <div className="flex gap-1.5">
                <input
                  value={boxSearch}
                  onChange={(e) => setBoxSearch(e.target.value)}
                  placeholder="Search box…"
                  className="h-9 w-28 rounded-lg border border-[#E2DBD0] px-2 text-xs dark:border-slate-700 dark:bg-slate-800"
                />
                <select
                  required
                  value={visitId}
                  onChange={(e) => setVisitId(e.target.value)}
                  className="font-mono-code h-9 flex-1 rounded-lg border border-[#E2DBD0] bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
                >
                  <option value="">Select in-yard container</option>
                  {filteredStockOptions.map((b) => (
                    <option key={b.visit_id} value={b.visit_id}>
                      {formatContainerNo(b.container_no)} · {b.iso_code || b.type_group || '—'} ·{' '}
                      {formatLineDisplayName(b.owner_name)}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                Final price (₹, excl. GST)
              </label>
              <input
                type="number"
                min={1}
                step="0.01"
                value={finalPriceRupees}
                onChange={(e) => setFinalPriceRupees(e.target.value)}
                placeholder="e.g. 12260"
                className="font-mono-code h-9 w-full rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                Who pays
              </label>
              <select
                value={estPayer}
                onChange={(e) => setEstPayer(e.target.value as DraftLine['payer'])}
                className="h-9 w-full rounded-lg border border-[#E2DBD0] bg-white px-2 text-xs dark:border-slate-700 dark:bg-slate-800"
              >
                <option value="line">Shipping Line (default)</option>
                <option value="party">Party / Customer</option>
                <option value="lessor">Lessor</option>
                <option value="lessee">Lessee</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                Photo (optional)
              </label>
              <input
                type="file"
                accept="image/*"
                onChange={(e) => setEstPhotoFile(e.target.files?.[0] ?? null)}
                className="block h-9 w-full rounded-lg border border-[#E2DBD0] px-2 py-1.5 text-[11px] file:mr-2 file:rounded file:border-0 file:bg-slate-100 file:px-2 file:py-0.5 file:text-[10px] file:font-semibold dark:border-slate-700 dark:bg-slate-800"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-300">
              Note (optional)
            </label>
            <input
              value={estNote}
              onChange={(e) => setEstNote(e.target.value)}
              placeholder="e.g. Agreed on call with line surveyor"
              className="h-9 w-full rounded-lg border border-[#E2DBD0] px-3 text-xs dark:border-slate-700 dark:bg-slate-800"
            />
          </div>

          <datalist id="mr-damage-codes">
            {damageOptions.map((d) => (
              <option key={d.code} value={d.code}>
                {d.name}
              </option>
            ))}
          </datalist>
          <datalist id="mr-repair-methods">
            {repairOptions.map((r) => (
              <option key={r.code} value={r.code}>
                {r.name}
              </option>
            ))}
          </datalist>

          <div className="border-t border-[#E2DBD0] pt-2.5 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setShowIiclLines((v) => !v)}
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#E88B2A] hover:underline"
            >
              {showIiclLines ? '− Hide repair lines' : '+ Add repair lines (optional)'}
            </button>

            {showIiclLines && (
              <div className="mt-2.5 space-y-2">
                {lines.map((line, idx) => (
                  <div key={idx} className="grid grid-cols-2 gap-2 sm:grid-cols-7">
                    <input
                      value={line.locCode}
                      onChange={(e) =>
                        setLines((prev) => prev.map((x, i) => (i === idx ? { ...x, locCode: e.target.value } : x)))
                      }
                      placeholder="Location (e.g. LS1N)"
                      className="font-mono-code h-9 rounded-lg border border-[#E2DBD0] px-2.5 text-xs uppercase dark:border-slate-700 dark:bg-slate-800"
                    />
                    <input
                      list="mr-damage-codes"
                      value={line.damageCode}
                      onChange={(e) =>
                        setLines((prev) => prev.map((x, i) => (i === idx ? { ...x, damageCode: e.target.value } : x)))
                      }
                      placeholder="Damage (e.g. DT)"
                      className="font-mono-code h-9 rounded-lg border border-[#E2DBD0] px-2.5 text-xs uppercase dark:border-slate-700 dark:bg-slate-800"
                    />
                    <input
                      list="mr-repair-methods"
                      value={line.repairCode}
                      onChange={(e) =>
                        setLines((prev) => prev.map((x, i) => (i === idx ? { ...x, repairCode: e.target.value } : x)))
                      }
                      placeholder="Repair (e.g. SP)"
                      className="font-mono-code h-9 rounded-lg border border-[#E2DBD0] px-2.5 text-xs uppercase dark:border-slate-700 dark:bg-slate-800"
                    />
                    <input
                      type="number"
                      min={0}
                      value={line.labourRupees}
                      onChange={(e) =>
                        setLines((prev) => prev.map((x, i) => (i === idx ? { ...x, labourRupees: e.target.value } : x)))
                      }
                      placeholder="Labour ₹"
                      className="font-mono-code h-9 rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
                    />
                    <input
                      type="number"
                      min={0}
                      value={line.materialRupees}
                      onChange={(e) =>
                        setLines((prev) => prev.map((x, i) => (i === idx ? { ...x, materialRupees: e.target.value } : x)))
                      }
                      placeholder="Material ₹"
                      className="font-mono-code h-9 rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
                    />
                    <select
                      value={line.payer}
                      onChange={(e) =>
                        setLines((prev) =>
                          prev.map((x, i) =>
                            i === idx ? { ...x, payer: e.target.value as DraftLine['payer'] } : x
                          )
                        )
                      }
                      className="h-9 rounded-lg border border-[#E2DBD0] bg-white px-2 text-xs dark:border-slate-700 dark:bg-slate-800"
                    >
                      <option value="line">Line</option>
                      <option value="party">Party</option>
                      <option value="lessor">Lessor</option>
                      <option value="lessee">Lessee</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => setLines((prev) => (prev.length > 1 ? prev.filter((_, i) => i !== idx) : prev))}
                      disabled={lines.length <= 1}
                      className="inline-flex h-9 items-center justify-center rounded-lg border border-[#E2DBD0] text-slate-500 hover:text-red-600 disabled:opacity-40 dark:border-slate-700"
                      title="Remove line"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() => setLines((prev) => [...prev, { ...EMPTY_LINE }])}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#E2DBD0] px-2.5 py-1 text-[11px] font-medium hover:border-[#E88B2A] dark:border-slate-700"
                >
                  <Plus className="h-3 w-3" /> Add row
                </button>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E2DBD0] pt-3 dark:border-slate-800">
            <div className="text-[11px] text-slate-500">
              {finalPriceRupees.trim()
                ? 'Final price typed wins and locks right away (lines kept as breakdown if added).'
                : `Quoted from lines: ${formatInrFromPaise(previewTotals.subtotalPaise)} (excl. GST)`}
            </div>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#E88B2A] px-4 text-xs font-semibold text-[#0A1628] disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" /> {saving ? 'Saving…' : 'Save'}
            </button>
          </div>
        </form>
      )}

      {/* Selected Estimate 4-Step Price Panel */}
      {selectedEst && activeDepotId && (
        <MrPricePanel
          depotId={activeDepotId}
          estimate={selectedEst}
          lines={linesByEstimate.get(selectedEst.id) ?? []}
          history={historyByEstimate.get(selectedEst.id) ?? []}
          onRefresh={refreshMr}
          onNotice={setNote}
          onClose={() => setSelectedEstId(null)}
        />
      )}

      {/* Step Filter Pills + Search */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {PRICE_STAGE_FILTERS.map((stage) => (
            <button
              key={stage.key}
              type="button"
              onClick={() => setStageFilter(stage.key)}
              className={`rounded-full px-3 py-1 text-[11px] font-semibold transition ${
                stageFilter === stage.key
                  ? 'bg-[#0A1628] text-white dark:bg-[#E88B2A] dark:text-[#0A1628]'
                  : 'border border-[#E2DBD0] bg-white text-slate-600 hover:border-[#E88B2A] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
              }`}
            >
              {stage.label} ({stageCounts[stage.key] ?? 0})
            </button>
          ))}
        </div>
        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search estimate, container, line..."
            className="h-9 w-full rounded-lg border border-[#E2DBD0] bg-white pr-3 pl-8 text-xs dark:border-slate-700 dark:bg-slate-900"
          />
        </div>
      </div>

      {/* Estimates Table with Step chip, Quoted, Final */}
      <div className="overflow-hidden rounded-xl border border-[#E2DBD0] bg-white dark:border-slate-800 dark:bg-slate-900">
        {filtered.length === 0 ? (
          <EmptyTableState
            title="No estimates match this step"
            description="Create an estimate or switch step filters."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E2DBD0] bg-slate-50 dark:border-slate-800 dark:bg-slate-800/70">
                <tr>
                  <th className="px-3 py-2 font-semibold">Estimate</th>
                  <th className="px-3 py-2 font-semibold">Container</th>
                  <th className="px-3 py-2 font-semibold">Line</th>
                  <th className="px-3 py-2 font-semibold">Location</th>
                  <th className="px-3 py-2 font-semibold">Step</th>
                  <th className="px-3 py-2 text-right font-semibold">Quoted</th>
                  <th className="px-3 py-2 text-right font-semibold">Final</th>
                  <th className="px-3 py-2 font-semibold">Created (IST)</th>
                  <th className="px-3 py-2 text-right font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filtered.map((est) => {
                  const st = stockByVisit.get(est.visit_id);
                  const activeRepair = repairByEstimate.get(est.id);
                  const step = getMrPriceStep(est);
                  const quotedPaise = getQuotedPaise(est);
                  const finalPaise = getFinalPaise(est);
                  const locked = isMrPriceLocked(est);
                  const isSel = selectedEstId === est.id;
                  return (
                    <tr
                      key={est.id}
                      onClick={() => setSelectedEstId(isSel ? null : est.id)}
                      className={`cursor-pointer ${
                        isSel
                          ? 'bg-amber-50/70 dark:bg-amber-950/25'
                          : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <td className="font-mono-code px-3 py-2 font-semibold">{est.number}</td>
                      <td className="font-mono-code px-3 py-2">
                        {est.visit?.container?.number ? formatContainerNo(est.visit.container.number) : '—'}
                        {est.visit?.container?.iso_code ? (
                          <span className="ml-1.5 text-[10px] text-slate-400">{est.visit.container.iso_code}</span>
                        ) : null}
                      </td>
                      <td className="px-3 py-2">{formatLineDisplayName(est.party)}</td>
                      <td className="px-3 py-2" onClick={(e) => e.stopPropagation()}>
                        {st?.slot_code ? (
                          <Link
                            href={`/map?loc=${encodeURIComponent(st.slot_code)}`}
                            className="font-mono-code inline-flex items-center gap-1 rounded border border-[#E2DBD0] px-1.5 py-0.5 text-[11px] hover:border-[#E88B2A] dark:border-slate-700"
                          >
                            <MapPin className="h-3 w-3 text-[#E88B2A]" /> {st.slot_code}
                          </Link>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        <MrStepChip est={est} />
                      </td>
                      <td className="font-mono-code px-3 py-2 text-right tabular-nums">
                        {formatRupeesWhole(quotedPaise)}
                      </td>
                      <td className="font-mono-code px-3 py-2 text-right tabular-nums">
                        {finalPaise !== null ? (
                          <span className="inline-flex items-center justify-end gap-1 font-bold text-emerald-700 dark:text-emerald-400">
                            {formatRupeesWhole(finalPaise)}
                            {locked && <Lock className="h-3 w-3" aria-label="Locked" />}
                          </span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="font-mono-code px-3 py-2 text-slate-500">
                        {formatIstDateTime(est.created_at)}
                      </td>
                      <td className="px-3 py-2 text-right" onClick={(e) => e.stopPropagation()}>
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setSelectedEstId(isSel ? null : est.id)}
                            className="inline-flex items-center gap-1 rounded border border-[#E2DBD0] bg-white px-2 py-1 text-[11px] font-semibold hover:border-[#E88B2A] dark:border-slate-700 dark:bg-slate-800"
                          >
                            {isSel ? 'Hide' : 'Price'}
                          </button>
                          {!locked && step === 'quoted' && est.status === 'draft' && (
                            <button
                              type="button"
                              disabled={busyActionId === est.id}
                              onClick={() => void runQuickCmd('estimate.send', est.id)}
                              className="inline-flex items-center gap-1 rounded bg-[#0A1628] px-2 py-1 text-[11px] font-semibold text-white disabled:opacity-50"
                            >
                              <Send className="h-3 w-3" /> {busyActionId === est.id ? 'Sending…' : 'Send'}
                            </button>
                          )}
                          {(step === 'approved' || step === 'invoiced') &&
                            (!activeRepair || activeRepair.status !== 'under_repair') &&
                            activeRepair?.status !== 'done' && (
                              <button
                                type="button"
                                onClick={() => void runQuickCmd('repair.start', est.id)}
                                className="inline-flex items-center gap-1 rounded bg-[#E88B2A] px-2 py-1 text-[11px] font-semibold text-[#0A1628]"
                              >
                                <Play className="h-3 w-3" /> Start Repair
                              </button>
                            )}
                          {activeRepair?.status === 'under_repair' && (
                            <button
                              type="button"
                              onClick={() => void handleRepairDone(activeRepair.id)}
                              className="inline-flex items-center gap-1 rounded bg-[#2C7A72] px-2 py-1 text-[11px] font-semibold text-white"
                            >
                              <Wrench className="h-3 w-3" /> Finish Repair
                            </button>
                          )}
                          <a
                            href={`/api/docs/estimate/${encodeURIComponent(est.id)}`}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 rounded border border-[#E2DBD0] px-2 py-1 text-[11px] font-medium hover:border-[#E88B2A] dark:border-slate-700"
                          >
                            <FileText className="h-3 w-3" /> PDF
                          </a>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
