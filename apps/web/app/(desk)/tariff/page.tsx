'use client';

import { useMemo, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Calculator,
  CheckCircle2,
  Copy,
  Download,
  Edit3,
  GitCompare,
  History,
  Link2,
  Loader2,
  Plus,
  Printer,
  Upload,
} from 'lucide-react';
import { waitForOutboxResult } from '@/components/billing/outbox-wait';
import { useDepotSession } from '@/components/providers';
import { EmptyTableState, ErrorBanner, PageSkeleton } from '@/components/ui/enterprise-states';
import { StatusChip } from '@/components/ui/status-chip';
import { useContracts, useGateMasters, useTariffsData } from '@/lib/data';
import {
  downloadCsvUtf8,
  getExpiryBadge,
  SAC_REFERENCE_ROWS,
  TARIFF_MATRIX_COLS,
  TARIFF_MATRIX_LABELS,
  TARIFF_MATRIX_ROWS,
} from '@/lib/domain/billing';
import { formatIstDate, istDateKey } from '@/lib/domain/dates';
import { formatInrFromPaise } from '@/lib/domain/money';
import { drain, syncSend } from '@/lib/sync';

type TariffKind = 'cash' | 'contract' | 'party';
type PartyRelation = 'line' | 'consignee_of_line' | 'exporter' | 'transporter';

function cellKey(chargeCode: string, slabFrom: number, sizeType: string): string {
  return `${chargeCode}::${slabFrom}::${sizeType}`;
}

export default function TariffMasterPage() {
  const queryClient = useQueryClient();
  const { activeDepotId } = useDepotSession();
  const tariffsQuery = useTariffsData(activeDepotId);
  const mastersQuery = useGateMasters(activeDepotId);
  const contractsQuery = useContracts(activeDepotId);

  const [viewMode, setViewMode] = useState<'party' | 'standard'>('party');
  const [selectedId, setSelectedId] = useState<string>('');
  const [showNew, setShowNew] = useState(false);
  const [showLink, setShowLink] = useState(false);
  const [showCompare, setShowCompare] = useState(false);
  const [compareOtherId, setCompareOtherId] = useState('');
  const [compareCol, setCompareCol] = useState<string>('22G1');
  const [showHistory, setShowHistory] = useState(false);

  // Matrix draft edits (keyed by chargeCode::slabFrom::sizeType -> rupees/days/pct string)
  const [isEditingMatrix, setIsEditingMatrix] = useState(false);
  const [draftEdits, setDraftEdits] = useState<Record<string, string>>({});
  const [validFrom, setValidFrom] = useState(() => istDateKey());
  const [validTo, setValidTo] = useState('');
  const [gstPct, setGstPct] = useState('18');
  const [sacOverride, setSacOverride] = useState('');
  const [billToLiftOff, setBillToLiftOff] = useState<'line' | 'party' | 'transporter'>('line');
  const [billToLiftOn, setBillToLiftOn] = useState<'line' | 'party' | 'transporter'>('line');

  // Create tariff form
  const [tariffName, setTariffName] = useState('');
  const [tariffKind, setTariffKind] = useState<TariffKind>('contract');
  const [tariffPartyId, setTariffPartyId] = useState('');
  const [tariffContractId, setTariffContractId] = useState('');

  // Link party form
  const [linkPartyId, setLinkPartyId] = useState('');
  const [linkRelation, setLinkRelation] = useState<PartyRelation>('line');
  const [linkForLineId, setLinkForLineId] = useState('');
  const [linkTariffId, setLinkTariffId] = useState('');
  const [linkPriority, setLinkPriority] = useState('100');

  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const tariffs = useMemo(() => tariffsQuery.data?.tariffs ?? [], [tariffsQuery.data]);
  const rates = useMemo(() => tariffsQuery.data?.rates ?? [], [tariffsQuery.data]);
  const links = useMemo(() => tariffsQuery.data?.links ?? [], [tariffsQuery.data]);
  const parties = useMemo(() => mastersQuery.data?.parties ?? [], [mastersQuery.data]);
  const contracts = useMemo(() => contractsQuery.data ?? [], [contractsQuery.data]);

  const activeTariff = useMemo(
    () => tariffs.find((t) => t.id === selectedId) ?? tariffs[0] ?? null,
    [tariffs, selectedId]
  );

  // Latest rate lookup per tariff -> chargeCode::slabFrom::sizeType
  const rateMapsByTariff = useMemo(() => {
    const out = new Map<string, Map<string, (typeof rates)[number]>>();
    const sorted = [...rates].sort(
      (a, b) =>
        b.valid_from.localeCompare(a.valid_from) ||
        (b.created_at ?? '').localeCompare(a.created_at ?? '')
    );
    for (const r of sorted) {
      let m = out.get(r.tariff_id);
      if (!m) {
        m = new Map();
        out.set(r.tariff_id, m);
      }
      const k = cellKey(r.charge_code.toUpperCase(), r.slab_from_day, r.size_type.toUpperCase());
      if (!m.has(k)) m.set(k, r);
      // Alias LOLO_IN / LOLO_OUT for compatibility
      if (r.charge_code.toUpperCase() === 'LOLO_IN') {
        const ak = cellKey('LIFT_OFF', r.slab_from_day, r.size_type.toUpperCase());
        if (!m.has(ak)) m.set(ak, r);
      }
      if (r.charge_code.toUpperCase() === 'LOLO_OUT') {
        const ak = cellKey('LIFT_ON', r.slab_from_day, r.size_type.toUpperCase());
        if (!m.has(ak)) m.set(ak, r);
      }
    }
    return out;
  }, [rates]);

  const todayIst = istDateKey();

  const tariffSummaryMeta = useMemo(() => {
    const meta = new Map<
      string,
      { validFrom: string | null; validTo: string | null; lastChanged: string | null; count: number }
    >();
    for (const r of rates) {
      const prev = meta.get(r.tariff_id) ?? {
        validFrom: null,
        validTo: null,
        lastChanged: null,
        count: 0,
      };
      prev.count += 1;
      if (!prev.validFrom || r.valid_from < prev.validFrom) prev.validFrom = r.valid_from;
      if (r.valid_to && (!prev.validTo || r.valid_to > prev.validTo)) prev.validTo = r.valid_to;
      const changedAt = r.created_at ?? r.valid_from;
      if (!prev.lastChanged || changedAt > prev.lastChanged) prev.lastChanged = changedAt;
      meta.set(r.tariff_id, prev);
    }
    return meta;
  }, [rates]);

  function getSavedRupees(tariffId: string, chargeCode: string, slabFrom: number, sizeType: string): number {
    const m = rateMapsByTariff.get(tariffId);
    if (!m) return 0;
    const sizeFt = sizeType.startsWith('4') ? '40' : sizeType.startsWith('L') ? '45' : '20';
    const hit =
      m.get(cellKey(chargeCode, slabFrom, sizeType)) ??
      m.get(cellKey(chargeCode, slabFrom, sizeFt)) ??
      m.get(cellKey(chargeCode, slabFrom, 'ALL'));
    return hit ? hit.rate_paise / 100 : 0;
  }

  function getCellDisplay(tariffId: string, chargeCode: string, slabFrom: number, sizeType: string): string {
    const k = cellKey(chargeCode, slabFrom, sizeType);
    if (Object.prototype.hasOwnProperty.call(draftEdits, k)) return draftEdits[k]!;
    const saved = getSavedRupees(tariffId, chargeCode, slabFrom, sizeType);
    return saved > 0 ? String(saved) : '';
  }

  const dirtyCount = Object.keys(draftEdits).length;

  async function refreshTariffs() {
    if (!activeDepotId) return;
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['tariffs-data', activeDepotId] }),
      queryClient.invalidateQueries({ queryKey: ['gate-masters', activeDepotId] }),
      queryClient.invalidateQueries({ queryKey: ['masters-version', activeDepotId] }),
      queryClient.invalidateQueries({ queryKey: ['visit-charges'] }),
    ]);
  }

  async function handleSaveMatrix() {
    if (!activeDepotId || !activeTariff || dirtyCount === 0 || busyKey) return;
    setErrMsg(null);
    setNote(null);
    setBusyKey('save-matrix');
    try {
      const entries = Object.entries(draftEdits);
      const cmdIds: string[] = [];
      for (const [k, raw] of entries) {
        const cleaned = raw.trim();
        if (!cleaned) continue;
        const val = Number(cleaned);
        if (Number.isNaN(val) || val < 0) {
          setErrMsg(`Invalid rate value "${raw}". Enter a non-negative number in rupees.`);
          return;
        }
        const [chargeCode, slabStr, sizeType] = k.split('::');
        const rowDef = TARIFF_MATRIX_ROWS.find(
          (r) => r.chargeCode === chargeCode && r.slabFrom === Number(slabStr)
        );
        if (!rowDef) continue;
        const rowBillTo =
          rowDef.chargeCode === 'LIFT_OFF'
            ? billToLiftOff
            : rowDef.chargeCode === 'LIFT_ON'
              ? billToLiftOn
              : billToLiftOff;
        const cmdId = await syncSend(
          'tariff.add_rate',
          {
            tariff_id: activeTariff.id,
            charge_code: rowDef.chargeCode,
            size_type: sizeType,
            slab_from_day: rowDef.slabFrom,
            ...(rowDef.slabTo !== null ? { slab_to_day: rowDef.slabTo } : {}),
            rate_paise: Math.round(val * 100),
            unit: rowDef.unit,
            sac: sacOverride.trim() || rowDef.sac,
            gst_pct: Number(gstPct) || 18,
            bill_to: rowBillTo,
            valid_from: validFrom,
            ...(validTo ? { valid_to: validTo } : {}),
          },
          { depotId: activeDepotId }
        );
        cmdIds.push(cmdId);
      }

      if (cmdIds.length === 0) {
        setDraftEdits({});
        return;
      }

      void drain();
      const results = await Promise.all(
        cmdIds.map((id) => waitForOutboxResult(id, 15_000))
      );
      const failed = results.find(
        (res) => res?.state === 'needs_attention' || res?.state === 'rejected'
      );
      if (failed) {
        setErrMsg(failed.last_error ?? 'Server rejected one or more tariff rate rows.');
        return;
      }

      setDraftEdits({});
      setIsEditingMatrix(false);
      setNote(
        `Updated ${cmdIds.length} charge head rate(s) in Supabase for ${activeTariff.name} — immediately active for Gate-In, Gate-Out & Invoices.`
      );
      await refreshTariffs();
    } finally {
      setBusyKey(null);
    }
  }

  function handleCopyFrom(sourceTariffId: string) {
    if (!activeTariff || !sourceTariffId) return;
    const next: Record<string, string> = {};
    for (const row of TARIFF_MATRIX_ROWS) {
      for (const col of TARIFF_MATRIX_COLS) {
        const val = getSavedRupees(sourceTariffId, row.chargeCode, row.slabFrom, col);
        if (val > 0) {
          next[cellKey(row.chargeCode, row.slabFrom, col)] = String(val);
        }
      }
    }
    setDraftEdits(next);
    setIsEditingMatrix(true);
    const srcName = tariffs.find((t) => t.id === sourceTariffId)?.name ?? 'source tariff';
    setNote(`Copied ${Object.keys(next).length} rate(s) from ${srcName}. Review and click Save Changes.`);
  }

  function handleExportCsv() {
    if (!activeTariff) return;
    const headers = ['Charge Head', 'Code', 'Slab From', ...TARIFF_MATRIX_COLS.map((c) => TARIFF_MATRIX_LABELS[c])];
    const csvRows = TARIFF_MATRIX_ROWS.map((row) => [
      row.label,
      row.chargeCode,
      row.slabFrom,
      ...TARIFF_MATRIX_COLS.map((col) => getCellDisplay(activeTariff.id, row.chargeCode, row.slabFrom, col) || '0'),
    ]);
    downloadCsvUtf8(`Tariff_${activeTariff.name.replace(/[^A-Za-z0-9_-]+/g, '_')}`, headers, csvRows);
  }

  function handleImportCsv(file: File) {
    if (!activeTariff) return;
    const reader = new FileReader();
    reader.onload = () => {
      const lines = String(reader.result || '').split(/\r?\n/).filter((l) => l.trim().length > 0);
      if (lines.length < 2) {
        setErrMsg('CSV file has no rate rows.');
        return;
      }
      const next: Record<string, string> = { ...draftEdits };
      let updated = 0;
      for (const line of lines.slice(1)) {
        const parts = line.split(',').map((s) => s.replace(/^"|"$/g, '').trim());
        const rowDef = TARIFF_MATRIX_ROWS.find(
          (r) =>
            r.label.toLowerCase() === (parts[0] ?? '').toLowerCase() ||
            (r.chargeCode === (parts[1] ?? '').toUpperCase() && r.slabFrom === Number(parts[2] ?? 1))
        );
        if (!rowDef) continue;
        TARIFF_MATRIX_COLS.forEach((col, ci) => {
          const val = Number(parts[ci + 3]);
          if (!Number.isNaN(val) && val >= 0) {
            next[cellKey(rowDef.chargeCode, rowDef.slabFrom, col)] = String(val);
            updated += 1;
          }
        });
      }
      setDraftEdits(next);
      setIsEditingMatrix(true);
      setNote(`Imported ${updated} cell(s) from CSV into draft edits. Review and click Save Changes.`);
    };
    reader.readAsText(file);
  }

  async function handleCreateTariff(e: FormEvent) {
    e.preventDefault();
    if (!activeDepotId || !tariffName.trim() || busyKey) return;
    setErrMsg(null);
    setNote(null);
    setBusyKey('create-tariff');
    try {
      const cmdId = await syncSend(
        'tariff.create',
        {
          name: tariffName.trim(),
          kind: tariffKind,
          ...(tariffPartyId ? { party_id: tariffPartyId } : {}),
          ...(tariffContractId ? { contract_id: tariffContractId } : {}),
        },
        { depotId: activeDepotId }
      );
      void drain();
      const res = await waitForOutboxResult(cmdId);
      if (res?.state === 'needs_attention' || res?.state === 'rejected') {
        setErrMsg(res.last_error ?? 'Could not create tariff.');
        return;
      }
      setTariffName('');
      setShowNew(false);
      if (typeof res?.result?.tariff_id === 'string') setSelectedId(res.result.tariff_id);
      setNote('Tariff schedule created.');
      await refreshTariffs();
    } finally {
      setBusyKey(null);
    }
  }

  async function handleLinkParty(e: FormEvent) {
    e.preventDefault();
    if (!activeDepotId || !linkPartyId || !linkTariffId || busyKey) return;
    setErrMsg(null);
    setNote(null);
    setBusyKey('link-party');
    try {
      const cmdId = await syncSend(
        'tariff.link_party',
        {
          party_id: linkPartyId,
          relation: linkRelation,
          ...(linkForLineId ? { for_line_id: linkForLineId } : {}),
          tariff_id: linkTariffId,
          priority: Number(linkPriority) || 100,
        },
        { depotId: activeDepotId }
      );
      void drain();
      const res = await waitForOutboxResult(cmdId);
      if (res?.state === 'needs_attention' || res?.state === 'rejected') {
        setErrMsg(res.last_error ?? 'Could not link party to tariff.');
        return;
      }
      setShowLink(false);
      setNote('Party tariff link saved.');
      await refreshTariffs();
    } finally {
      setBusyKey(null);
    }
  }

  if (tariffsQuery.isLoading) return <PageSkeleton title="Party Tariff Master" />;
  if (tariffsQuery.error) {
    return (
      <ErrorBanner
        message="Unable to load tariff master."
        onRetry={() => void tariffsQuery.refetch()}
      />
    );
  }

  const compareTariffB =
    tariffs.find((t) => t.id === compareOtherId) ??
    tariffs.find((t) => t.id !== activeTariff?.id) ??
    null;

  const activeHistory = activeTariff
    ? [...rates]
        .filter((r) => r.tariff_id === activeTariff.id)
        .sort((a, b) => b.valid_from.localeCompare(a.valid_from))
        .slice(0, 40)
    : [];

  return (
    <div className="space-y-4">
      {/* Header matching AI Studio TariffMasterPage */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold">Party Tariff Master</h1>
          <p className="text-xs text-slate-500">
            Per-party storage slabs, LOLO lift rates, washing, reefer PTI, append-only rate versioning &amp; party links
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg bg-slate-200 p-0.5 text-xs dark:bg-slate-800">
            <button
              type="button"
              onClick={() => setViewMode('party')}
              className={`rounded-md px-3 py-1.5 font-semibold ${
                viewMode === 'party' ? 'bg-white shadow-xs dark:bg-slate-900' : 'text-slate-500'
              }`}
            >
              Party Schedules ({tariffs.length})
            </button>
            <button
              type="button"
              onClick={() => setViewMode('standard')}
              className={`rounded-md px-3 py-1.5 font-semibold ${
                viewMode === 'standard' ? 'bg-white shadow-xs dark:bg-slate-900' : 'text-slate-500'
              }`}
            >
              SAC Reference
            </button>
          </div>
          {viewMode === 'party' && (
            <>
              <button
                type="button"
                onClick={() => setShowLink((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold hover:border-[#E88B2A] dark:border-slate-700 dark:bg-slate-900"
              >
                <Link2 className="h-3.5 w-3.5" /> Link Party
              </button>
              <button
                type="button"
                onClick={() => setShowNew((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#E88B2A] px-3.5 py-2 text-xs font-semibold text-[#0A1628]"
              >
                <Plus className="h-3.5 w-3.5" /> New Tariff
              </button>
            </>
          )}
        </div>
      </div>

      {note && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{note}</span>
        </div>
      )}
      {errMsg && <ErrorBanner message={errMsg} />}

      {viewMode === 'standard' ? (
        <div className="overflow-x-auto rounded-xl border border-[#E2DBD0] bg-white dark:border-slate-800 dark:bg-slate-900">
          <table className="w-full text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-800">
              <tr>
                <th className="p-2.5 text-left">Code</th>
                <th className="p-2.5 text-left">Service Description</th>
                <th className="p-2.5 text-left">SAC</th>
                <th className="p-2.5 text-left">Unit</th>
                <th className="p-2.5 text-right">GST %</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {SAC_REFERENCE_ROWS.map((row) => (
                <tr key={row.code} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                  <td className="font-mono-code p-2.5 font-bold">{row.code}</td>
                  <td className="p-2.5 font-medium">{row.service}</td>
                  <td className="font-mono-code p-2.5">{row.sac}</td>
                  <td className="p-2.5">{row.unit}</td>
                  <td className="font-mono-code p-2.5 text-right">{row.gstPct}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <>
          {/* New Tariff Drawer */}
          {showNew && (
            <form
              onSubmit={handleCreateTariff}
              className="grid grid-cols-1 items-end gap-3 rounded-xl border-2 border-[#E88B2A] bg-white p-4 text-xs sm:grid-cols-2 lg:grid-cols-5 dark:bg-slate-900"
            >
              <div>
                <label className="mb-1 block text-slate-500">Tariff Name *</label>
                <input
                  required
                  value={tariffName}
                  onChange={(e) => setTariffName(e.target.value)}
                  placeholder="e.g. MSC Contract 2027"
                  className="h-9 w-full rounded-lg border border-slate-300 bg-transparent px-2.5 dark:border-slate-700"
                />
              </div>
              <div>
                <label className="mb-1 block text-slate-500">Kind</label>
                <select
                  value={tariffKind}
                  onChange={(e) => setTariffKind(e.target.value as TariffKind)}
                  className="h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 dark:border-slate-700 dark:bg-slate-800"
                >
                  <option value="contract">Contract tariff</option>
                  <option value="party">Party-specific tariff</option>
                  <option value="cash">Cash tariff</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-slate-500">Party (optional)</label>
                <select
                  value={tariffPartyId}
                  onChange={(e) => setTariffPartyId(e.target.value)}
                  className="h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 dark:border-slate-700 dark:bg-slate-800"
                >
                  <option value="">All / Standard</option>
                  {parties.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.short_name ? `${p.short_name} — ${p.name}` : p.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-slate-500">Contract (optional)</label>
                <select
                  value={tariffContractId}
                  onChange={(e) => setTariffContractId(e.target.value)}
                  className="h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 dark:border-slate-700 dark:bg-slate-800"
                >
                  <option value="">None</option>
                  {contracts.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex gap-2">
                <button
                  type="submit"
                  disabled={busyKey === 'create-tariff'}
                  className="inline-flex h-9 flex-1 items-center justify-center gap-1 rounded-lg bg-[#0A1628] px-3 font-semibold text-white disabled:opacity-50"
                >
                  <Calculator className="h-3.5 w-3.5" /> Create
                </button>
                <button
                  type="button"
                  onClick={() => setShowNew(false)}
                  className="h-9 rounded-lg border border-slate-300 px-3 dark:border-slate-700"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          {/* Link Party Drawer */}
          {showLink && (
            <form
              onSubmit={handleLinkParty}
              className="grid grid-cols-1 items-end gap-3 rounded-xl border border-[#0A1628]/40 bg-white p-4 text-xs sm:grid-cols-2 lg:grid-cols-5 dark:border-slate-700 dark:bg-slate-900"
            >
              <div>
                <label className="mb-1 block text-slate-500">Party *</label>
                <select
                  required
                  value={linkPartyId}
                  onChange={(e) => setLinkPartyId(e.target.value)}
                  className="h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 dark:border-slate-700 dark:bg-slate-800"
                >
                  <option value="">Select party…</option>
                  {parties.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.short_name ? `${p.short_name} — ${p.name}` : p.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-slate-500">Relation</label>
                <select
                  value={linkRelation}
                  onChange={(e) => setLinkRelation(e.target.value as PartyRelation)}
                  className="h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 dark:border-slate-700 dark:bg-slate-800"
                >
                  <option value="line">Shipping Line</option>
                  <option value="consignee_of_line">Consignee of Line</option>
                  <option value="exporter">Exporter</option>
                  <option value="transporter">Transporter</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-slate-500">Tariff *</label>
                <select
                  required
                  value={linkTariffId}
                  onChange={(e) => setLinkTariffId(e.target.value)}
                  className="h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 dark:border-slate-700 dark:bg-slate-800"
                >
                  <option value="">Select tariff…</option>
                  {tariffs.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-slate-500">Priority / For Line</label>
                <div className="flex gap-1.5">
                  <input
                    type="number"
                    value={linkPriority}
                    onChange={(e) => setLinkPriority(e.target.value)}
                    className="font-mono-code h-9 w-20 rounded-lg border border-slate-300 px-2 dark:border-slate-700 dark:bg-slate-800"
                    title="Lower priority wins"
                  />
                  <select
                    value={linkForLineId}
                    onChange={(e) => setLinkForLineId(e.target.value)}
                    className="h-9 min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-2 dark:border-slate-700 dark:bg-slate-800"
                  >
                    <option value="">Any line</option>
                    {parties
                      .filter((p) => p.kind === 'line')
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.short_name ?? p.name}
                        </option>
                      ))}
                  </select>
                </div>
              </div>
              <div className="flex gap-2">
                <button
                  type="submit"
                  disabled={busyKey === 'link-party'}
                  className="inline-flex h-9 flex-1 items-center justify-center gap-1 rounded-lg bg-[#0A1628] px-3 font-semibold text-white disabled:opacity-50"
                >
                  <Link2 className="h-3.5 w-3.5" /> Link
                </button>
                <button
                  type="button"
                  onClick={() => setShowLink(false)}
                  className="h-9 rounded-lg border border-slate-300 px-3 dark:border-slate-700"
                >
                  Close
                </button>
              </div>
            </form>
          )}

          {/* Tariff Schedule List */}
          <div className="overflow-x-auto rounded-xl border border-[#E2DBD0] bg-white dark:border-slate-800 dark:bg-slate-900">
            {tariffs.length === 0 ? (
              <EmptyTableState
                title="No tariffs configured yet"
                description="Click New Tariff above to create a cash, contract, or party rate card."
              />
            ) : (
              <table className="w-full text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-800">
                  <tr>
                    <th className="p-2.5 text-left">Tariff Name</th>
                    <th className="p-2.5 text-left">Party</th>
                    <th className="p-2.5 text-left">Party Type</th>
                    <th className="p-2.5 text-left">Valid From</th>
                    <th className="p-2.5 text-left">Valid To</th>
                    <th className="p-2.5 text-left">Status</th>
                    <th className="p-2.5 text-left">Currency</th>
                    <th className="p-2.5 text-left">Last Changed</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {tariffs.map((t) => {
                    const m = tariffSummaryMeta.get(t.id);
                    const exp = getExpiryBadge(m?.validTo, todayIst);
                    const isSel = activeTariff?.id === t.id;
                    const partyTypeLabel =
                      t.kind === 'cash'
                        ? 'Standard'
                        : t.party?.kind
                          ? t.party.kind.replace(/_/g, ' ')
                          : t.kind;
                    return (
                      <tr
                        key={t.id}
                        onClick={() => {
                          setSelectedId(t.id);
                          setDraftEdits({});
                          setIsEditingMatrix(false);
                        }}
                        className={`cursor-pointer ${
                          isSel
                            ? 'bg-amber-50/70 dark:bg-amber-950/30'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                        }`}
                      >
                        <td className="p-2.5 font-semibold">{t.name}</td>
                        <td className="p-2.5">{t.party?.name ?? 'Standard / Cash'}</td>
                        <td className="p-2.5 capitalize">{partyTypeLabel}</td>
                        <td className="font-mono-code p-2.5">
                          {m?.validFrom ? formatIstDate(m.validFrom) : '—'}
                        </td>
                        <td className="font-mono-code p-2.5">
                          <div className="flex items-center gap-1.5">
                            <span>{m?.validTo ? formatIstDate(m.validTo) : 'Open'}</span>
                            {exp.expiringSoon && (
                              <span className="inline-flex items-center gap-0.5 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                                <AlertTriangle className="h-2.5 w-2.5" /> {exp.daysLeft}d left
                              </span>
                            )}
                            {exp.expired && (
                              <span className="rounded bg-red-100 px-1.5 py-0.5 text-[10px] font-semibold text-red-700">
                                Expired
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="p-2.5">
                          <StatusChip status={t.active ? 'active' : 'cancelled'} />
                        </td>
                        <td className="font-mono-code p-2.5">INR</td>
                        <td className="font-mono-code p-2.5 text-slate-500">
                          {m?.lastChanged ? `${formatIstDate(m.lastChanged.slice(0, 10))} (${m.count})` : '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>

          {/* Selected Tariff Matrix Editor (AI Studio parity) */}
          {activeTariff && (
            <div className="space-y-4 rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3 dark:border-slate-800">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="font-display text-lg font-bold">{activeTariff.name}</h2>
                    <StatusChip status={activeTariff.active ? 'active' : 'cancelled'} />
                    {dirtyCount > 0 && (
                      <span className="rounded bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-900">
                        {dirtyCount} unsaved edit(s)
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-500">
                    {activeTariff.party?.name ?? 'Standard / Multi-party'} · {activeTariff.kind.toUpperCase()} · Values in ₹ (stored as bigint paise)
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  {(() => {
                    const stdTariff = tariffs.find((x) => x.kind === 'cash');
                    return stdTariff && stdTariff.id !== activeTariff.id ? (
                      <button
                        type="button"
                        onClick={() => handleCopyFrom(stdTariff.id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2.5 py-1.5 font-medium dark:border-slate-700"
                      >
                        <Copy className="h-3.5 w-3.5" /> Copy from Standard
                      </button>
                    ) : null;
                  })()}
                  <select
                    aria-label="Copy rates from another tariff"
                    defaultValue=""
                    onChange={(e) => {
                      if (e.target.value) {
                        handleCopyFrom(e.target.value);
                        e.target.value = '';
                      }
                    }}
                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-900"
                  >
                    <option value="">Copy from Tariff…</option>
                    {tariffs
                      .filter((x) => x.id !== activeTariff.id)
                      .map((x) => (
                        <option key={x.id} value={x.id}>
                          {x.name}
                        </option>
                      ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => setShowCompare((v) => !v)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2.5 py-1.5 font-medium dark:border-slate-700"
                  >
                    <GitCompare className="h-3.5 w-3.5" /> Compare
                  </button>
                  <button
                    type="button"
                    onClick={handleExportCsv}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2.5 py-1.5 font-medium dark:border-slate-700"
                  >
                    <Download className="h-3.5 w-3.5" /> Export Excel
                  </button>
                  <label className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-slate-300 px-2.5 py-1.5 font-medium dark:border-slate-700">
                    <Upload className="h-3.5 w-3.5" /> Import CSV
                    <input
                      type="file"
                      accept=".csv,text/csv"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) handleImportCsv(f);
                        e.target.value = '';
                      }}
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowHistory((v) => !v)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2.5 py-1.5 font-medium dark:border-slate-700"
                  >
                    <History className="h-3.5 w-3.5" /> History ({activeHistory.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2.5 py-1.5 font-medium dark:border-slate-700"
                  >
                    <Printer className="h-3.5 w-3.5" /> Print Rate Card
                  </button>
                  <button
                    type="button"
                    disabled={dirtyCount === 0 || busyKey === 'save-matrix'}
                    onClick={() => void handleSaveMatrix()}
                    className="inline-flex items-center gap-1 rounded-lg bg-[#E88B2A] px-3.5 py-1.5 font-bold text-[#0A1628] disabled:opacity-45"
                  >
                    {busyKey === 'save-matrix' ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <CheckCircle2 className="h-3.5 w-3.5" />
                    )}
                    Save Changes
                  </button>
                </div>
              </div>

              {/* AI Studio Tariff Settings Panel */}
              <div className="grid grid-cols-2 gap-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-xs sm:grid-cols-3 lg:grid-cols-6 dark:border-slate-800 dark:bg-slate-900/50">
                <div>
                  <label className="mb-0.5 block text-[11px] text-slate-500">Valid From</label>
                  <input
                    type="date"
                    value={validFrom}
                    onChange={(e) => setValidFrom(e.target.value)}
                    className="font-mono-code h-9 w-full rounded border border-slate-300 bg-white px-2 dark:border-slate-700 dark:bg-slate-900"
                  />
                </div>
                <div>
                  <label className="mb-0.5 block text-[11px] text-slate-500">Valid To</label>
                  <input
                    type="date"
                    value={validTo}
                    onChange={(e) => setValidTo(e.target.value)}
                    className="font-mono-code h-9 w-full rounded border border-slate-300 bg-white px-2 dark:border-slate-700 dark:bg-slate-900"
                  />
                </div>
                <div>
                  <label className="mb-0.5 block text-[11px] text-slate-500">GST %</label>
                  <input
                    type="number"
                    min={0}
                    max={28}
                    step="0.5"
                    value={gstPct}
                    onChange={(e) => setGstPct(e.target.value)}
                    className="font-mono-code h-9 w-full rounded border border-slate-300 bg-white px-2 dark:border-slate-700 dark:bg-slate-900"
                  />
                </div>
                <div>
                  <label className="mb-0.5 block text-[11px] text-slate-500">SAC Code Override</label>
                  <input
                    value={sacOverride}
                    onChange={(e) => setSacOverride(e.target.value)}
                    placeholder="Auto per head"
                    className="font-mono-code h-9 w-full rounded border border-slate-300 bg-white px-2 dark:border-slate-700 dark:bg-slate-900"
                  />
                </div>
                <div>
                  <label className="mb-0.5 block text-[11px] text-slate-500">Bill to (Gate In Lift-off)</label>
                  <select
                    value={billToLiftOff}
                    onChange={(e) => setBillToLiftOff(e.target.value as 'line' | 'party' | 'transporter')}
                    className="h-9 w-full rounded border border-slate-300 bg-white px-2 dark:border-slate-700 dark:bg-slate-900"
                  >
                    <option value="line">Shipping Line</option>
                    <option value="party">Party returning box</option>
                    <option value="transporter">Transporter</option>
                  </select>
                </div>
                <div>
                  <label className="mb-0.5 block text-[11px] text-slate-500">Bill to (Gate Out Lift-on)</label>
                  <select
                    value={billToLiftOn}
                    onChange={(e) => setBillToLiftOn(e.target.value as 'line' | 'party' | 'transporter')}
                    className="h-9 w-full rounded border border-slate-300 bg-white px-2 dark:border-slate-700 dark:bg-slate-900"
                  >
                    <option value="line">Shipping Line</option>
                    <option value="party">Party taking box</option>
                    <option value="transporter">Transporter</option>
                  </select>
                </div>
              </div>

              {/* Rate Matrix Grid */}
              <div className="overflow-x-auto rounded-xl border border-[#E2DBD0] dark:border-slate-800">
                <table className="w-full text-xs">
                  <thead className="h-9 bg-[#0A1628] text-white">
                    <tr>
                      <th className="px-2.5 text-left">Charge Head</th>
                      {TARIFF_MATRIX_COLS.map((c) => (
                        <th key={c} className="px-2.5 text-right">
                          {TARIFF_MATRIX_LABELS[c]}
                          <div className="font-mono-code text-[9px] font-normal text-slate-300">{c}</div>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {TARIFF_MATRIX_ROWS.map((row) => (
                      <tr
                        key={`${row.chargeCode}-${row.slabFrom}`}
                        className={
                          row.isLolo
                            ? 'bg-amber-50/80 hover:bg-amber-100/60 dark:bg-amber-950/30'
                            : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/40'
                        }
                      >
                        <td className="whitespace-nowrap px-2.5 py-2 font-medium">
                          <div className="flex items-center gap-2">
                            <span>{row.label}</span>
                            {row.isLolo && (
                              <span className="font-mono-code rounded bg-[#E88B2A]/20 px-1.5 py-0.5 text-[10px] font-semibold text-[#9A4F04] dark:text-[#E88B2A]">
                                SAC {sacOverride.trim() || row.sac} · {gstPct}% GST
                              </span>
                            )}
                            {row.valueKind === 'days' && (
                              <span className="font-mono-code rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                                days
                              </span>
                            )}
                            {row.valueKind === 'pct' && (
                              <span className="font-mono-code rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                                %
                              </span>
                            )}
                          </div>
                        </td>
                        {TARIFF_MATRIX_COLS.map((col) => {
                          const k = cellKey(row.chargeCode, row.slabFrom, col);
                          const isDirty = Object.prototype.hasOwnProperty.call(draftEdits, k);
                          return (
                            <td key={col} className="px-2 py-1.5 text-right">
                              <input
                                type="number"
                                min={0}
                                step="1"
                                placeholder="—"
                                disabled={!isEditingMatrix}
                                value={getCellDisplay(activeTariff.id, row.chargeCode, row.slabFrom, col)}
                                onChange={(e) =>
                                  setDraftEdits((prev) => ({ ...prev, [k]: e.target.value }))
                                }
                                className={`font-mono-code w-20 rounded border px-2 py-1 text-right tabular-nums focus:border-[#E88B2A] focus:outline-none disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-600 dark:bg-slate-900 dark:disabled:bg-slate-800/60 dark:disabled:text-slate-300 ${
                                  isDirty
                                    ? 'border-[#E88B2A] bg-amber-50 font-bold dark:bg-amber-950/40'
                                    : 'border-slate-200 bg-white dark:border-slate-700'
                                }`}
                              />
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Bottom Charge Heads Edit & Save Action Bar */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E2DBD0] bg-[#F9F7F3] px-4 py-3 text-xs dark:border-slate-700 dark:bg-slate-800/60">
                <div className="text-slate-600 dark:text-slate-300">
                  {isEditingMatrix ? (
                    <span>
                      Editing <strong>{activeTariff.name}</strong> ({dirtyCount} unsaved change{dirtyCount === 1 ? '' : 's'}) — saved rates immediately update Gate-In, Gate-Out &amp; Invoices.
                    </span>
                  ) : (
                    <span>
                      Click <strong>Edit Charge Heads</strong> to modify rates in <strong>{activeTariff.name}</strong> and sync immediately with Supabase.
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {!isEditingMatrix ? (
                    <button
                      type="button"
                      onClick={() => setIsEditingMatrix(true)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#E88B2A] px-4 py-2 font-bold text-[#0A1628] hover:opacity-95"
                    >
                      <Edit3 className="h-3.5 w-3.5" /> Edit Charge Heads
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setDraftEdits({});
                          setIsEditingMatrix(false);
                        }}
                        className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={dirtyCount === 0 || busyKey === 'save-matrix'}
                        onClick={() => void handleSaveMatrix()}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#E88B2A] px-4 py-2 font-bold text-[#0A1628] hover:opacity-95 disabled:opacity-45"
                      >
                        {busyKey === 'save-matrix' ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <CheckCircle2 className="h-3.5 w-3.5" />
                        )}
                        Save Changes to Supabase
                      </button>
                    </>
                  )}
                </div>
              </div>

              {/* Compare Drawer */}
              {showCompare && compareTariffB && (
                <div className="space-y-3 rounded-xl border border-slate-300 bg-slate-50/60 p-4 text-xs dark:border-slate-700 dark:bg-slate-900/60">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="inline-flex items-center gap-1.5 font-bold">
                      <GitCompare className="h-4 w-4 text-[#E88B2A]" />
                      Compare Rates: {activeTariff.name} vs
                    </div>
                    <div className="flex items-center gap-2">
                      <select
                        value={compareTariffB.id}
                        onChange={(e) => setCompareOtherId(e.target.value)}
                        className="rounded border border-slate-300 bg-white px-2.5 py-1 dark:border-slate-700 dark:bg-slate-900"
                      >
                        {tariffs.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name}
                          </option>
                        ))}
                      </select>
                      <select
                        value={compareCol}
                        onChange={(e) => setCompareCol(e.target.value)}
                        className="font-mono-code rounded border border-slate-300 bg-white px-2.5 py-1 dark:border-slate-700 dark:bg-slate-900"
                      >
                        {TARIFF_MATRIX_COLS.map((c) => (
                          <option key={c} value={c}>
                            {TARIFF_MATRIX_LABELS[c]} ({c})
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full border border-slate-200 text-xs dark:border-slate-700">
                      <thead className="bg-slate-100 dark:bg-slate-800">
                        <tr>
                          <th className="p-2 text-left">Charge Head ({compareCol})</th>
                          <th className="p-2 text-right">{activeTariff.name}</th>
                          <th className="p-2 text-right">{compareTariffB.name}</th>
                          <th className="p-2 text-right">Diff</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 dark:divide-slate-700">
                        {TARIFF_MATRIX_ROWS.map((row) => {
                          const valA = Number(getCellDisplay(activeTariff.id, row.chargeCode, row.slabFrom, compareCol) || 0);
                          const valB = getSavedRupees(compareTariffB.id, row.chargeCode, row.slabFrom, compareCol);
                          const diff = valA - valB;
                          return (
                            <tr
                              key={`${row.chargeCode}-${row.slabFrom}`}
                              className={diff !== 0 ? 'bg-amber-50 font-semibold dark:bg-amber-950/30' : ''}
                            >
                              <td className="p-2">{row.label}</td>
                              <td className="font-mono-code p-2 text-right tabular-nums">₹{valA.toFixed(0)}</td>
                              <td className="font-mono-code p-2 text-right tabular-nums">₹{valB.toFixed(0)}</td>
                              <td className="font-mono-code p-2 text-right tabular-nums">
                                {diff !== 0 ? `${diff > 0 ? '+' : ''}₹${diff.toFixed(0)}` : '—'}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* History Drawer (append-only versioned rate rows) */}
              {showHistory && (
                <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-4 text-xs dark:border-slate-700 dark:bg-slate-900/50">
                  <div className="inline-flex items-center gap-1.5 font-bold">
                    <History className="h-4 w-4 text-[#E88B2A]" />
                    Versioned Rate Log — {activeTariff.name}
                  </div>
                  <div className="max-h-56 space-y-1 overflow-y-auto">
                    {activeHistory.length === 0 ? (
                      <div className="text-slate-400">No rates appended yet.</div>
                    ) : (
                      activeHistory.map((r) => (
                        <div
                          key={r.id}
                          className="flex items-center justify-between border-b border-slate-200/70 py-1.5 last:border-b-0 dark:border-slate-800"
                        >
                          <div>
                            <span className="font-mono-code font-semibold">{r.charge_code}</span> ·{' '}
                            <span className="font-mono-code">{r.size_type}</span> · slab {r.slab_from_day}–
                            {r.slab_to_day ?? '∞'} ·{' '}
                            <span className="font-mono-code font-bold">{formatInrFromPaise(r.rate_paise)}</span>{' '}
                            <span className="text-slate-500">({r.bill_to}, {r.gst_pct}% GST)</span>
                          </div>
                          <span className="font-mono-code text-[11px] text-slate-500">
                            {formatIstDate(r.valid_from)}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Party Tariff Links */}
          <div className="overflow-hidden rounded-xl border border-[#E2DBD0] bg-white dark:border-slate-800 dark:bg-slate-900">
            <div className="border-b border-[#E2DBD0] px-4 py-3 text-sm font-semibold dark:border-slate-800">
              Party Tariff Links ({links.length})
            </div>
            {links.length === 0 ? (
              <EmptyTableState title="No party tariff links yet" description="Use Link Party above to bind a shipping line or consignee to a rate card." />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#E2DBD0] bg-slate-50 dark:border-slate-800 dark:bg-slate-800/70">
                    <tr>
                      <th className="px-3 py-2 font-semibold">Party</th>
                      <th className="px-3 py-2 font-semibold">Relation</th>
                      <th className="px-3 py-2 font-semibold">Tariff</th>
                      <th className="px-3 py-2 text-right font-semibold">Priority</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {links.map((lk) => (
                      <tr key={lk.id}>
                        <td className="px-3 py-2 font-medium">{lk.party?.name ?? '—'}</td>
                        <td className="font-mono-code px-3 py-2">{lk.relation}</td>
                        <td className="px-3 py-2">{lk.tariff?.name ?? '—'}</td>
                        <td className="font-mono-code px-3 py-2 text-right tabular-nums">
                          {lk.priority}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
