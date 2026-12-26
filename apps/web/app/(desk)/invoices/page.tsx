'use client';

import { useMemo, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  Calculator,
  CalendarClock,
  CheckCircle2,
  Download,
  FileMinus2,
  Loader2,
  Plus,
  Printer,
  QrCode,
  Receipt,
  XCircle,
} from 'lucide-react';
import { waitForOutboxResult } from '@/components/billing/outbox-wait';
import { useDepotSession } from '@/components/providers';
import {
  EmptyTableState,
  ErrorBanner,
  PageSkeleton,
  SimplePagination,
} from '@/components/ui/enterprise-states';
import { StatusChip } from '@/components/ui/status-chip';
import {
  useApprovedMrEstimates,
  useGateMasters,
  useInvoiceLines,
  useInvoicesData,
  useTariffsData,
  useUnbilledChargeCounts,
} from '@/lib/data';
import {
  computeBillPreviewFromRates,
  downloadCsvUtf8,
  parseRupeesToPaise,
  TARIFF_MATRIX_COLS,
  TARIFF_MATRIX_LABELS,
} from '@/lib/domain/billing';
import { formatIstDate, formatIstDateTime, istDateKey } from '@/lib/domain/dates';
import { formatInrFromPaise } from '@/lib/domain/money';
import { drain, syncSend } from '@/lib/sync';

type CalcChargeType = 'STORAGE' | 'LIFT_OFF' | 'LIFT_ON' | 'SURVEY' | 'WASH_WATER' | 'WASH_CHEM' | 'PTI';

export default function InvoicesPage() {
  const queryClient = useQueryClient();
  const { activeDepotId } = useDepotSession();
  const invoicesQuery = useInvoicesData(activeDepotId);
  const mastersQuery = useGateMasters(activeDepotId);
  const tariffsQuery = useTariffsData(activeDepotId);
  const unbilledQuery = useUnbilledChargeCounts(activeDepotId);
  const approvedMrQuery = useApprovedMrEstimates(activeDepotId);

  const [tab, setTab] = useState<'invoices' | 'credits'>('invoices');
  const [kindFilter, setKindFilter] = useState<'all' | 'tax' | 'cash'>('all');
  const [page, setPage] = useState(1);
  const [selectedInvId, setSelectedInvId] = useState<string>('');
  const [showGenDrawer, setShowGenDrawer] = useState(false);

  // Draft / Monthly invoice form
  const [partyId, setPartyId] = useState('');
  const [kind, setKind] = useState<'tax' | 'cash'>('tax');
  const [periodFrom, setPeriodFrom] = useState('');
  const [periodTo, setPeriodTo] = useState('');

  // Preview Bill & Storage Slab Calculator
  const [calcPartyId, setCalcPartyId] = useState('');
  const [calcChargeType, setCalcChargeType] = useState<CalcChargeType>('STORAGE');
  const [calcSizeType, setCalcSizeType] = useState<string>('22G1');
  const [calcDays, setCalcDays] = useState<number>(15);

  // Action dialogs
  const [creditTargetId, setCreditTargetId] = useState<string | null>(null);
  const [creditRupees, setCreditRupees] = useState('');
  const [cancelIrnTargetId, setCancelIrnTargetId] = useState<string | null>(null);
  const [cancelIrnReason, setCancelIrnReason] = useState('');

  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const allInvoices = useMemo(() => invoicesQuery.data ?? [], [invoicesQuery.data]);
  const regularInvoices = useMemo(
    () => allInvoices.filter((inv) => inv.kind !== 'credit_note'),
    [allInvoices]
  );
  const creditNotes = useMemo(
    () => allInvoices.filter((inv) => inv.kind === 'credit_note'),
    [allInvoices]
  );
  const parties = useMemo(() => mastersQuery.data?.parties ?? [], [mastersQuery.data]);
  const tariffRates = useMemo(() => tariffsQuery.data?.rates ?? [], [tariffsQuery.data]);
  const tariffLinks = useMemo(() => tariffsQuery.data?.links ?? [], [tariffsQuery.data]);
  const unbilledByParty = useMemo(() => unbilledQuery.data ?? {}, [unbilledQuery.data]);
  const approvedMrByParty = useMemo(() => approvedMrQuery.data ?? {}, [approvedMrQuery.data]);

  const filtered = useMemo(() => {
    if (kindFilter === 'all') return regularInvoices;
    return regularInvoices.filter((inv) => inv.kind === kindFilter);
  }, [regularInvoices, kindFilter]);

  const pageSize = 15;
  const safePage = Math.min(page, Math.max(1, Math.ceil(filtered.length / pageSize)));
  const pagedInvoices = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);

  const activeInv =
    filtered.find((i) => i.id === selectedInvId) ?? pagedInvoices[0] ?? null;
  const linesQuery = useInvoiceLines(tab === 'invoices' ? (activeInv?.id ?? null) : null);

  const kpis = useMemo(() => {
    let draftCount = 0;
    let finalCount = 0;
    let billedPaise = 0n;
    let openPaise = 0n;
    for (const inv of regularInvoices) {
      if (inv.status === 'draft') draftCount += 1;
      if (inv.status === 'final' || inv.status === 'credited') {
        finalCount += 1;
        billedPaise += BigInt(inv.total_paise);
        const bal =
          BigInt(inv.total_paise) - BigInt(inv.paid_paise) - BigInt(inv.credited_paise);
        if (bal > 0n) openPaise += bal;
      }
    }
    return { draftCount, finalCount, billedPaise, openPaise };
  }, [regularInvoices]);

  const selectedUnbilled = partyId ? (unbilledByParty[partyId] ?? { count: 0, taxablePaise: 0 }) : null;
  const selectedApprovedMr = partyId
    ? (approvedMrByParty[partyId] ?? { count: 0, taxablePaise: 0, numbers: [] })
    : null;

  // Live Preview Calculator backed by real Postgres tariff_rates
  const calcPreferredTariffId = useMemo(() => {
    if (!calcPartyId) return null;
    const hit = tariffLinks.find((lk) => lk.party_id === calcPartyId);
    return hit?.tariff_id ?? null;
  }, [calcPartyId, tariffLinks]);

  const calcTariffLabel = useMemo(() => {
    if (calcPreferredTariffId) {
      const t = (tariffsQuery.data?.tariffs ?? []).find((x) => x.id === calcPreferredTariffId);
      if (t) return t.name;
    }
    return 'Depot Standard Tariff';
  }, [calcPreferredTariffId, tariffsQuery.data]);

  const calcPreview = useMemo(
    () =>
      computeBillPreviewFromRates({
        rates: tariffRates,
        chargeCode: calcChargeType,
        sizeType: calcSizeType,
        dwellDays: calcDays,
        preferredTariffId: calcPreferredTariffId,
      }),
    [tariffRates, calcChargeType, calcSizeType, calcDays, calcPreferredTariffId]
  );

  async function refreshAll() {
    if (!activeDepotId) return;
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['invoices-data', activeDepotId] }),
      queryClient.invalidateQueries({ queryKey: ['unbilled-charge-counts', activeDepotId] }),
      queryClient.invalidateQueries({ queryKey: ['approved-mr-estimates', activeDepotId] }),
      queryClient.invalidateQueries({ queryKey: ['mr-data', activeDepotId] }),
      queryClient.invalidateQueries({ queryKey: ['collections-data', activeDepotId] }),
      queryClient.invalidateQueries({ queryKey: ['damage-recovery', activeDepotId] }),
      activeInv
        ? queryClient.invalidateQueries({ queryKey: ['invoice-lines', activeInv.id] })
        : Promise.resolve(),
    ]);
  }

  async function runCommand(
    key: string,
    type: string,
    payload: Record<string, unknown>,
    successMsg: string,
    onApplied?: (result: Record<string, unknown> | undefined) => void
  ) {
    if (!activeDepotId || busyKey) return;
    setErrMsg(null);
    setNote(null);
    setBusyKey(key);
    try {
      const cmdId = await syncSend(type, payload, { depotId: activeDepotId });
      void drain();
      const res = await waitForOutboxResult(cmdId);
      if (res?.state === 'needs_attention' || res?.state === 'rejected') {
        setErrMsg(res.last_error ?? 'Server rejected this billing action.');
        return;
      }
      onApplied?.(res?.result);
      setNote(
        res?.state === 'applied'
          ? successMsg
          : `Queued offline (${cmdId.slice(0, 8)}…) — will sync automatically.`
      );
      await refreshAll();
    } finally {
      setBusyKey(null);
    }
  }

  async function handleDraft(e: FormEvent) {
    e.preventDefault();
    if (!partyId) return;
    await runCommand(
      'draft',
      'billing.draft_invoice',
      {
        party_id: partyId,
        kind,
        ...(periodFrom ? { period_from: periodFrom } : {}),
        ...(periodTo ? { period_to: periodTo } : {}),
      },
      'Draft invoice created from unbilled charges with per-line GST.',
      (res) => {
        if (typeof res?.invoice_id === 'string') setSelectedInvId(res.invoice_id);
        setPeriodFrom('');
        setPeriodTo('');
        setShowGenDrawer(false);
      }
    );
  }

  async function handleSubmitCreditNote(e: FormEvent) {
    e.preventDefault();
    if (!creditTargetId) return;
    const paise = parseRupeesToPaise(creditRupees);
    if (paise === null || paise <= 0) {
      setErrMsg('Enter a valid credit note amount in rupees (e.g. 1250.00).');
      return;
    }
    await runCommand(
      'credit',
      'billing.credit_note',
      { invoice_id: creditTargetId, amount_paise: paise },
      'Credit note issued against invoice.',
      () => {
        setCreditTargetId(null);
        setCreditRupees('');
      }
    );
  }

  async function handleSubmitCancelIrn(e: FormEvent) {
    e.preventDefault();
    if (!cancelIrnTargetId || !cancelIrnReason.trim()) return;
    await runCommand(
      'cancel-irn',
      'einvoice.cancel_irn',
      { invoice_id: cancelIrnTargetId, reason: cancelIrnReason.trim() },
      'IRN cancellation queued (enforced within the 24-hour GST portal window).',
      () => {
        setCancelIrnTargetId(null);
        setCancelIrnReason('');
      }
    );
  }

  function handleExportCsv() {
    const list = tab === 'credits' ? creditNotes : filtered;
    downloadCsvUtf8(
      tab === 'credits' ? 'Credit_Notes_Register' : 'Invoices_Register',
      ['Number', 'FY', 'Kind', 'Party', 'GSTIN', 'Taxable', 'CGST', 'SGST', 'IGST', 'RoundOff', 'Total', 'Paid', 'Credited', 'Status'],
      list.map((i) => [
        i.number ?? 'DRAFT',
        i.fy,
        i.kind,
        i.party?.name ?? '',
        i.party?.gstin ?? '',
        (i.taxable_paise / 100).toFixed(2),
        (i.cgst_paise / 100).toFixed(2),
        (i.sgst_paise / 100).toFixed(2),
        (i.igst_paise / 100).toFixed(2),
        (i.round_off_paise / 100).toFixed(2),
        (i.total_paise / 100).toFixed(2),
        (i.paid_paise / 100).toFixed(2),
        (i.credited_paise / 100).toFixed(2),
        i.status,
      ])
    );
  }

  if (invoicesQuery.isLoading) return <PageSkeleton title="GST Invoices & Credit Notes" />;
  if (invoicesQuery.error) {
    return (
      <ErrorBanner
        message="Unable to load invoices."
        onRetry={() => void invoicesQuery.refetch()}
      />
    );
  }

  return (
    <div className="space-y-4">
      {/* Header matching AI Studio InvoicesPage */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold">GST Invoices &amp; Credit Notes</h1>
          <p className="text-xs text-slate-500">
            Monthly shipping line invoices with party-tariff slab calculations, CGST/SGST/IGST, IRN &amp; QR
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setShowGenDrawer((p) => !p)}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#E88B2A] px-3 text-xs font-semibold text-[#0A1628] hover:opacity-95"
          >
            <Plus className="h-3.5 w-3.5" /> Generate Monthly Line Invoice
          </button>
          <button
            type="button"
            disabled={busyKey === 'accrue'}
            onClick={() =>
              void runCommand(
                'accrue',
                'billing.accrue_storage',
                { as_of_date: istDateKey() },
                'Storage accrued for all open visits as of today (IST).'
              )
            }
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#E2DBD0] bg-white px-3 text-xs font-semibold text-slate-800 hover:border-[#E88B2A] disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
          >
            {busyKey === 'accrue' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-[#E88B2A]" />
            ) : (
              <CalendarClock className="h-3.5 w-3.5 text-[#E88B2A]" />
            )}
            Run Storage Accrual
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium hover:border-[#E88B2A] dark:border-slate-700 dark:bg-slate-900"
          >
            <Download className="h-3.5 w-3.5" /> Excel
          </button>
        </div>
      </div>

      {note && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{note}</span>
        </div>
      )}
      {errMsg && <ErrorBanner message={errMsg} />}

      {/* Collapsible Generate Monthly Line Invoice Drawer */}
      {showGenDrawer && (
        <form
          onSubmit={handleDraft}
          className="space-y-3 rounded-xl border-2 border-[#E88B2A] bg-white p-4 text-xs dark:bg-slate-900"
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <div className="lg:col-span-2">
              <label className="mb-1 block text-slate-500">Shipping Line / Billing Party *</label>
              <select
                required
                value={partyId}
                onChange={(e) => setPartyId(e.target.value)}
                className="h-10 w-full rounded-lg border border-slate-300 bg-white px-2.5 font-medium dark:border-slate-700 dark:bg-slate-800"
              >
                <option value="">Select billing party…</option>
                {parties.map((p) => {
                  const ub = unbilledByParty[p.id];
                  const mr = approvedMrByParty[p.id];
                  return (
                    <option key={p.id} value={p.id}>
                      {p.short_name ? `${p.short_name} — ${p.name}` : p.name} ({p.kind})
                      {ub ? ` · ${ub.count} unbilled` : ''}
                      {mr ? ` · ${mr.count} approved M&R` : ''}
                    </option>
                  );
                })}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-slate-500">Invoice Kind</label>
              <select
                value={kind}
                onChange={(e) => setKind(e.target.value as 'tax' | 'cash')}
                className="h-10 w-full rounded-lg border border-slate-300 bg-white px-2.5 dark:border-slate-700 dark:bg-slate-800"
              >
                <option value="tax">Tax Invoice (GST)</option>
                <option value="cash">Cash Invoice</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-slate-500">Period From</label>
              <input
                type="date"
                value={periodFrom}
                onChange={(e) => setPeriodFrom(e.target.value)}
                className="font-mono-code h-10 w-full rounded-lg border border-slate-300 bg-white px-2.5 dark:border-slate-700 dark:bg-slate-800"
              />
            </div>
            <div>
              <label className="mb-1 block text-slate-500">Period To</label>
              <input
                type="date"
                value={periodTo}
                onChange={(e) => setPeriodTo(e.target.value)}
                className="font-mono-code h-10 w-full rounded-lg border border-slate-300 bg-white px-2.5 dark:border-slate-700 dark:bg-slate-800"
              />
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5 dark:border-slate-800">
            <div className="text-slate-600 dark:text-slate-300">
              {selectedUnbilled || selectedApprovedMr ? (
                <span>
                  Unbilled charges:{' '}
                  <strong className="font-mono-code text-[#B5630F] dark:text-[#E88B2A]">
                    {selectedUnbilled?.count ?? 0}
                  </strong>{' '}
                  ({formatInrFromPaise(selectedUnbilled?.taxablePaise ?? 0)})
                  {' · '}
                  Approved M&amp;R:{' '}
                  <strong className="font-mono-code text-emerald-700 dark:text-emerald-400">
                    {selectedApprovedMr?.count ?? 0}
                  </strong>{' '}
                  ({formatInrFromPaise(selectedApprovedMr?.taxablePaise ?? 0)} final excl. GST)
                </span>
              ) : (
                'Pick a billing party to preview unbilled charges and approved M&R estimates.'
              )}
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setShowGenDrawer(false)}
                className="rounded-lg border border-slate-300 px-3 py-1.5 font-medium dark:border-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busyKey === 'draft'}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#E88B2A] px-4 py-1.5 font-semibold text-[#0A1628] disabled:opacity-50"
              >
                {busyKey === 'draft' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Receipt className="h-3.5 w-3.5" />
                )}
                Draft Invoice
              </button>
            </div>
          </div>
        </form>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] font-medium text-slate-500">Drafts</div>
          <div className="font-mono-code mt-1 text-xl font-bold tabular-nums">{kpis.draftCount}</div>
        </div>
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] font-medium text-slate-500">Final / Credited</div>
          <div className="font-mono-code mt-1 text-xl font-bold tabular-nums">{kpis.finalCount}</div>
        </div>
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] font-medium text-slate-500">Billed Value</div>
          <div className="font-mono-code mt-1 text-xl font-bold tabular-nums">
            {formatInrFromPaise(kpis.billedPaise)}
          </div>
        </div>
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] font-medium text-slate-500">Open Balance</div>
          <div className="font-mono-code mt-1 text-xl font-bold tabular-nums text-[#E88B2A]">
            {formatInrFromPaise(kpis.openPaise)}
          </div>
        </div>
      </div>

      {/* Interactive Preview Bill & Storage Slab Calculator (AI Studio parity, real DB rates) */}
      <div className="space-y-3 rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0A1628] dark:text-white">
            <Calculator className="h-4 w-4 text-[#E88B2A]" />
            Preview Bill &amp; Storage Slab Calculator
          </div>
          <span className="rounded border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-[#B5630F] dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-300">
            Tariff Applied: {calcTariffLabel}
          </span>
        </div>
        <div className="grid grid-cols-1 items-end gap-3 text-xs sm:grid-cols-2 lg:grid-cols-5">
          <div>
            <label className="mb-1 block text-slate-500">Party / Line</label>
            <select
              value={calcPartyId}
              onChange={(e) => setCalcPartyId(e.target.value)}
              className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 dark:border-slate-700 dark:bg-slate-800"
            >
              <option value="">Depot Standard</option>
              {parties.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.short_name ?? p.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-slate-500">Charge Type</label>
            <select
              value={calcChargeType}
              onChange={(e) => setCalcChargeType(e.target.value as CalcChargeType)}
              className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 dark:border-slate-700 dark:bg-slate-800"
            >
              <option value="STORAGE">Storage</option>
              <option value="LIFT_OFF">Lift-off (Gate In)</option>
              <option value="LIFT_ON">Lift-on (Gate Out)</option>
              <option value="SURVEY">Survey</option>
              <option value="WASH_WATER">Water Wash</option>
              <option value="WASH_CHEM">Chemical Wash</option>
              <option value="PTI">Reefer PTI</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-slate-500">Container Type</label>
            <select
              value={calcSizeType}
              onChange={(e) => setCalcSizeType(e.target.value)}
              className="font-mono-code h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 dark:border-slate-700 dark:bg-slate-800"
            >
              {TARIFF_MATRIX_COLS.map((c) => (
                <option key={c} value={c}>
                  {TARIFF_MATRIX_LABELS[c]} ({c})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-slate-500">
              {calcChargeType === 'STORAGE' ? 'Dwell Days in Yard' : 'Units / Moves'}
            </label>
            <input
              type="number"
              min={0}
              max={365}
              disabled={calcChargeType !== 'STORAGE'}
              value={calcChargeType === 'STORAGE' ? calcDays : 1}
              onChange={(e) => setCalcDays(Math.max(0, Number(e.target.value) || 0))}
              className="font-mono-code h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800"
            />
          </div>
          <div className="rounded-lg border border-[#E2DBD0] bg-[#F4EFE6]/70 p-2.5 dark:border-slate-700 dark:bg-slate-800/70">
            <div className="text-[11px] text-slate-500">
              {calcChargeType} · SAC {calcPreview.sac} · {calcPreview.gstPct}% GST
            </div>
            <div className="font-mono-code text-sm font-bold tabular-nums text-[#0A1628] dark:text-[#E88B2A]">
              {formatInrFromPaise(calcPreview.netPaise)}{' '}
              <span className="text-[11px] font-normal text-slate-500">
                ({formatInrFromPaise(calcPreview.grandPaise)} incl. GST)
              </span>
            </div>
            <div className="mt-0.5 truncate text-[11px] text-slate-600 dark:text-slate-300" title={calcPreview.formula}>
              {calcPreview.formula}
            </div>
          </div>
        </div>
      </div>

      {/* Inline Credit Note / Cancel IRN prompts */}
      {creditTargetId && (
        <form
          onSubmit={handleSubmitCreditNote}
          className="flex flex-wrap items-center gap-2.5 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs dark:border-amber-800 dark:bg-amber-950/30"
        >
          <span className="font-semibold text-amber-900 dark:text-amber-200">
            Issue Credit Note (₹):
          </span>
          <input
            required
            type="text"
            inputMode="decimal"
            value={creditRupees}
            onChange={(e) => setCreditRupees(e.target.value)}
            placeholder="e.g. 1250.00"
            className="font-mono-code h-9 w-40 rounded-lg border border-amber-300 bg-white px-2.5 dark:border-amber-700 dark:bg-slate-900"
          />
          <button
            type="submit"
            disabled={busyKey === 'credit'}
            className="h-9 rounded-lg bg-[#0A1628] px-3 font-semibold text-white disabled:opacity-50"
          >
            Issue Credit Note
          </button>
          <button
            type="button"
            onClick={() => {
              setCreditTargetId(null);
              setCreditRupees('');
            }}
            className="h-9 rounded-lg border border-amber-300 px-3 text-amber-900 dark:text-amber-200"
          >
            Cancel
          </button>
        </form>
      )}

      {cancelIrnTargetId && (
        <form
          onSubmit={handleSubmitCancelIrn}
          className="flex flex-wrap items-center gap-2.5 rounded-xl border border-red-300 bg-red-50 p-3 text-xs dark:border-red-900 dark:bg-red-950/30"
        >
          <span className="font-semibold text-red-900 dark:text-red-200">
            IRN Cancellation Reason:
          </span>
          <input
            required
            type="text"
            value={cancelIrnReason}
            onChange={(e) => setCancelIrnReason(e.target.value)}
            placeholder="Required reason (24h GST portal window)"
            className="h-9 min-w-[220px] flex-1 rounded-lg border border-red-300 bg-white px-2.5 dark:border-red-800 dark:bg-slate-900"
          />
          <button
            type="submit"
            disabled={busyKey === 'cancel-irn'}
            className="h-9 rounded-lg bg-red-700 px-3 font-semibold text-white disabled:opacity-50"
          >
            Confirm Cancel IRN
          </button>
          <button
            type="button"
            onClick={() => {
              setCancelIrnTargetId(null);
              setCancelIrnReason('');
            }}
            className="h-9 rounded-lg border border-red-300 px-3 text-red-800 dark:text-red-200"
          >
            Close
          </button>
        </form>
      )}

      {/* Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              { key: 'all', label: 'All Invoices' },
              { key: 'tax', label: 'Tax (GST)' },
              { key: 'cash', label: 'Cash Gate' },
            ] as const
          ).map((k) => (
            <button
              key={k.key}
              type="button"
              onClick={() => {
                setTab('invoices');
                setKindFilter(k.key);
                setPage(1);
              }}
              className={`rounded-lg border px-3 py-1.5 text-xs font-medium ${
                tab === 'invoices' && kindFilter === k.key
                  ? 'border-[#0A1628] bg-[#0A1628] text-white'
                  : 'border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900'
              }`}
            >
              {k.label}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => setTab('credits')}
          className={`rounded-lg border px-3 py-1.5 text-xs font-medium ${
            tab === 'credits'
              ? 'border-[#0A1628] bg-[#0A1628] text-white'
              : 'border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900'
          }`}
        >
          Credit Notes ({creditNotes.length})
        </button>
      </div>

      {tab === 'invoices' ? (
        <div className="space-y-4">
          <div className="overflow-hidden rounded-xl border border-[#E2DBD0] bg-white dark:border-slate-800 dark:bg-slate-900">
            {pagedInvoices.length === 0 ? (
              <EmptyTableState
                title="No invoices found"
                description="Click Generate Monthly Line Invoice above once unbilled charges exist for a party."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#E2DBD0] bg-slate-50 dark:border-slate-800 dark:bg-slate-800/70">
                    <tr>
                      <th className="p-2.5 font-semibold">Invoice No.</th>
                      <th className="p-2.5 font-semibold">Kind</th>
                      <th className="p-2.5 font-semibold">Party &amp; GSTIN</th>
                      <th className="p-2.5 font-semibold">Date (IST)</th>
                      <th className="p-2.5 text-right font-semibold">Taxable</th>
                      <th className="p-2.5 text-right font-semibold">GST</th>
                      <th className="p-2.5 text-right font-semibold">Total</th>
                      <th className="p-2.5 font-semibold">Status</th>
                      <th className="p-2.5 text-right font-semibold">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {pagedInvoices.map((inv) => {
                      const isSel = activeInv?.id === inv.id;
                      const gstSum = BigInt(inv.cgst_paise) + BigInt(inv.sgst_paise) + BigInt(inv.igst_paise);
                      return (
                        <tr
                          key={inv.id}
                          onClick={() => setSelectedInvId(inv.id)}
                          className={`cursor-pointer ${
                            isSel
                              ? 'bg-amber-50/70 dark:bg-amber-950/25'
                              : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                          }`}
                        >
                          <td className="font-mono-code p-2.5">
                            <div className="font-bold">{inv.number ?? 'DRAFT'}</div>
                            <div className="text-[10px] text-slate-500">FY {inv.fy}</div>
                          </td>
                          <td className="p-2.5 uppercase">{inv.kind}</td>
                          <td className="p-2.5">
                            <div className="font-medium">
                              {inv.party?.short_name ?? inv.party?.name ?? '—'}
                            </div>
                            <div className="font-mono-code text-[10px] text-slate-500">
                              {inv.party?.gstin || 'No GSTIN'} · POS {inv.place_of_supply}
                            </div>
                          </td>
                          <td className="font-mono-code p-2.5 text-[11px] text-slate-500">
                            <div>{formatIstDateTime(inv.finalised_at ?? inv.created_at)}</div>
                            {inv.due_date && (
                              <div className="text-[10px]">Due {formatIstDate(inv.due_date)}</div>
                            )}
                          </td>
                          <td className="font-mono-code p-2.5 text-right tabular-nums">
                            {formatInrFromPaise(inv.taxable_paise)}
                          </td>
                          <td className="font-mono-code p-2.5 text-right tabular-nums">
                            {formatInrFromPaise(gstSum)}
                          </td>
                          <td className="font-mono-code p-2.5 text-right font-bold tabular-nums">
                            {formatInrFromPaise(inv.total_paise)}
                          </td>
                          <td className="p-2.5">
                            <StatusChip status={inv.status} />
                          </td>
                          <td className="p-2.5 text-right" onClick={(e) => e.stopPropagation()}>
                            <div className="inline-flex flex-wrap items-center justify-end gap-1">
                              {inv.status === 'draft' && (
                                <>
                                  <button
                                    type="button"
                                    disabled={busyKey === `fin-${inv.id}`}
                                    onClick={() =>
                                      void runCommand(
                                        `fin-${inv.id}`,
                                        'billing.finalise_invoice',
                                        { invoice_id: inv.id },
                                        'Invoice finalised with gap-free FY series number.'
                                      )
                                    }
                                    className="inline-flex items-center gap-1 rounded bg-[#0A1628] px-2 py-1 text-[11px] font-semibold text-white disabled:opacity-50"
                                  >
                                    <CheckCircle2 className="h-3 w-3" /> Finalise
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busyKey === `can-${inv.id}`}
                                    onClick={() =>
                                      void runCommand(
                                        `can-${inv.id}`,
                                        'billing.cancel_invoice',
                                        { invoice_id: inv.id, reason: 'Cancelled from invoices desk' },
                                        'Draft invoice cancelled — linked M&R estimates returned to Approved.'
                                      )
                                    }
                                    className="inline-flex items-center gap-1 rounded border border-red-200 px-2 py-1 text-[11px] font-medium text-red-700 hover:bg-red-50 disabled:opacity-50 dark:border-red-800 dark:text-red-300"
                                  >
                                    <XCircle className="h-3 w-3" /> Cancel Draft
                                  </button>
                                </>
                              )}
                              {(inv.status === 'final' || inv.status === 'credited') && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const rem =
                                      BigInt(inv.total_paise) - BigInt(inv.credited_paise);
                                    setCreditTargetId(inv.id);
                                    setCreditRupees(rem > 0n ? (Number(rem) / 100).toFixed(2) : '');
                                  }}
                                  className="inline-flex items-center gap-1 rounded border border-amber-300 px-2 py-1 text-[11px] font-medium text-amber-800 dark:border-amber-700 dark:text-amber-300"
                                >
                                  <FileMinus2 className="h-3 w-3" /> CN
                                </button>
                              )}
                              {inv.kind === 'tax' && inv.status === 'final' && !inv.irn && (
                                <button
                                  type="button"
                                  disabled={busyKey === `irn-${inv.id}`}
                                  onClick={() =>
                                    void runCommand(
                                      `irn-${inv.id}`,
                                      'einvoice.request_irn',
                                      { invoice_id: inv.id },
                                      'IRN request queued to the e-invoice worker.'
                                    )
                                  }
                                  className="inline-flex items-center gap-1 rounded border border-teal-300 px-2 py-1 text-[11px] font-medium text-teal-800 dark:border-teal-700 dark:text-teal-300"
                                >
                                  <QrCode className="h-3 w-3" /> IRN
                                </button>
                              )}
                              {inv.irn && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setCancelIrnTargetId(inv.id);
                                    setCancelIrnReason('');
                                  }}
                                  className="inline-flex items-center gap-1 rounded border border-red-200 px-2 py-1 text-[11px] font-medium text-red-700 dark:border-red-800 dark:text-red-300"
                                >
                                  <XCircle className="h-3 w-3" /> Cancel IRN
                                </button>
                              )}
                              <a
                                href={`/api/docs/invoice/${encodeURIComponent(inv.id)}?download=1`}
                                title="Download Tax Invoice PDF"
                                className="inline-flex items-center gap-1 rounded bg-[#0A1628] px-2 py-1 text-[11px] font-semibold text-white hover:opacity-90"
                              >
                                <Printer className="h-3 w-3" /> Tax Invoice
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
            <SimplePagination
              totalItems={filtered.length}
              page={safePage}
              pageSize={pageSize}
              onPageChange={setPage}
              itemLabel="invoices"
            />
          </div>

          {/* Selected Invoice Line-Item Breakdown Panel (AI Studio parity, real invoice_lines) */}
          {activeInv && (
            <div className="space-y-3 rounded-xl border border-[#E2DBD0] bg-white p-4 text-xs dark:border-slate-800 dark:bg-slate-900">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-mono-code text-sm font-bold">
                    {activeInv.number ?? 'DRAFT (unnumbered)'}
                  </span>
                  <span className="ml-2 text-slate-500">
                    {activeInv.party?.name ?? '—'} · POS {activeInv.place_of_supply}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {activeInv.irn && (
                    <span className="font-mono-code rounded bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                      IRN: {activeInv.irn.slice(0, 14)}…
                    </span>
                  )}
                  <a
                    href={`/api/docs/invoice/${encodeURIComponent(activeInv.id)}`}
                    target="_blank"
                    rel="noreferrer"
                    className="rounded border border-slate-300 px-2.5 py-1 text-[11px] font-semibold hover:border-[#E88B2A] dark:border-slate-700"
                  >
                    Open PDF Preview
                  </a>
                </div>
              </div>
              {linesQuery.isLoading ? (
                <div className="py-3 text-center text-slate-400">Loading invoice lines…</div>
              ) : (linesQuery.data ?? []).length === 0 ? (
                <div className="py-3 text-center text-slate-400">
                  No line items found for this invoice yet.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 text-slate-500 dark:bg-slate-800/70">
                      <tr>
                        <th className="p-2 text-left">Line Item Description</th>
                        <th className="p-2 text-left">SAC</th>
                        <th className="p-2 text-right">Qty</th>
                        <th className="p-2 text-right">Rate (₹)</th>
                        <th className="p-2 text-right">Taxable</th>
                        <th className="p-2 text-right">GST</th>
                        <th className="p-2 text-right">Line Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {(linesQuery.data ?? []).map((ln) => {
                        const gst = BigInt(ln.cgst_paise) + BigInt(ln.sgst_paise) + BigInt(ln.igst_paise);
                        return (
                          <tr key={ln.id}>
                            <td className="p-2 font-medium">
                              <div>{ln.description}</div>
                              {typeof ln.quoted_paise === 'number' && ln.quoted_paise > 0 && (
                                <div className="mt-0.5 text-[11px] font-normal text-slate-500">
                                  Quoted {formatInrFromPaise(ln.quoted_paise, { showDecimals: false })} (excl. GST)
                                </div>
                              )}
                            </td>
                            <td className="font-mono-code p-2">{ln.sac}</td>
                            <td className="font-mono-code p-2 text-right tabular-nums">{ln.qty}</td>
                            <td className="font-mono-code p-2 text-right tabular-nums">
                              {formatInrFromPaise(ln.rate_paise)}
                            </td>
                            <td className="font-mono-code p-2 text-right tabular-nums">
                              {formatInrFromPaise(ln.taxable_paise)}
                            </td>
                            <td className="font-mono-code p-2 text-right tabular-nums">
                              {formatInrFromPaise(gst)} ({ln.gst_pct}%)
                            </td>
                            <td className="font-mono-code p-2 text-right font-bold tabular-nums">
                              {formatInrFromPaise(ln.total_paise)}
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
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-[#E2DBD0] bg-white dark:border-slate-800 dark:bg-slate-900">
          {creditNotes.length === 0 ? (
            <EmptyTableState
              title="No credit notes issued yet"
              description="Issue a credit note from any finalised invoice row."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-800">
                  <tr>
                    <th className="p-2.5 text-left">Credit Note</th>
                    <th className="p-2.5 text-left">Party</th>
                    <th className="p-2.5 text-left">FY / Date</th>
                    <th className="p-2.5 text-right">Taxable</th>
                    <th className="p-2.5 text-right">GST</th>
                    <th className="p-2.5 text-right">Amount</th>
                    <th className="p-2.5 text-right">PDF</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {creditNotes.map((cn) => {
                    const gst = BigInt(cn.cgst_paise) + BigInt(cn.sgst_paise) + BigInt(cn.igst_paise);
                    return (
                      <tr key={cn.id}>
                        <td className="font-mono-code p-2.5 font-bold">{cn.number ?? 'CN-DRAFT'}</td>
                        <td className="p-2.5">{cn.party?.name ?? '—'}</td>
                        <td className="font-mono-code p-2.5 text-slate-500">
                          FY {cn.fy} · {formatIstDateTime(cn.finalised_at ?? cn.created_at)}
                        </td>
                        <td className="font-mono-code p-2.5 text-right tabular-nums">
                          {formatInrFromPaise(cn.taxable_paise)}
                        </td>
                        <td className="font-mono-code p-2.5 text-right tabular-nums">
                          {formatInrFromPaise(gst)}
                        </td>
                        <td className="font-mono-code p-2.5 text-right font-bold tabular-nums">
                          {formatInrFromPaise(cn.total_paise)}
                        </td>
                        <td className="p-2.5 text-right">
                          <a
                            href={`/api/docs/invoice/${encodeURIComponent(cn.id)}?download=1`}
                            className="inline-flex items-center gap-1 rounded bg-[#0A1628] px-2.5 py-1 text-[11px] font-semibold text-white"
                          >
                            <Printer className="h-3 w-3" /> Credit Note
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
    </div>
  );
}
