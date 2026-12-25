'use client';

import { useMemo, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Download, Link2, Loader2, Printer, Wallet } from 'lucide-react';
import { waitForOutboxResult } from '@/components/billing/outbox-wait';
import { useDepotSession } from '@/components/providers';
import {
  EmptyTableState,
  ErrorBanner,
  PageSkeleton,
  SimplePagination,
} from '@/components/ui/enterprise-states';
import { useCollectionsData, useGateMasters } from '@/lib/data';
import { downloadCsvUtf8, parseRupeesToPaise } from '@/lib/domain/billing';
import { formatIstDateTime } from '@/lib/domain/dates';
import { formatInrFromPaise } from '@/lib/domain/money';
import { drain, syncSend } from '@/lib/sync';

type PaymentMode = 'UPI' | 'NEFT' | 'cheque' | 'cash' | 'card';

export default function CollectionsPage() {
  const queryClient = useQueryClient();
  const { activeDepotId } = useDepotSession();
  const collectionsQuery = useCollectionsData(activeDepotId);
  const mastersQuery = useGateMasters(activeDepotId);

  // 1-step Pay Invoice (record + auto-allocate) or standalone receipt
  const [quickInvId, setQuickInvId] = useState('');
  const [partyId, setPartyId] = useState('');
  const [mode, setMode] = useState<PaymentMode>('NEFT');
  const [reference, setReference] = useState('');
  const [amountRupees, setAmountRupees] = useState('');
  const [tdsRupees, setTdsRupees] = useState('0');

  // Manual allocation for unallocated advance payments
  const [showManualAlloc, setShowManualAlloc] = useState(false);
  const [allocPaymentId, setAllocPaymentId] = useState('');
  const [allocInvoiceId, setAllocInvoiceId] = useState('');
  const [allocAmountRupees, setAllocAmountRupees] = useState('');

  const [payPage, setPayPage] = useState(1);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const ageing = useMemo(() => collectionsQuery.data?.ageing ?? [], [collectionsQuery.data]);
  const payments = useMemo(() => collectionsQuery.data?.payments ?? [], [collectionsQuery.data]);
  const openInvoices = useMemo(
    () =>
      (collectionsQuery.data?.openInvoices ?? []).filter((inv) => {
        const due =
          BigInt(inv.total_paise) - BigInt(inv.paid_paise) - BigInt(inv.credited_paise);
        return due > 0n;
      }),
    [collectionsQuery.data]
  );
  const parties = useMemo(() => mastersQuery.data?.parties ?? [], [mastersQuery.data]);

  const unallocatedPayments = useMemo(
    () => payments.filter((p) => BigInt(p.unallocated_paise) > 0n),
    [payments]
  );

  const totals = useMemo(() => {
    let d0 = 0n;
    let d31 = 0n;
    let d61 = 0n;
    let d90 = 0n;
    let total = 0n;
    for (const row of ageing) {
      d0 += BigInt(row.d0_30_paise);
      d31 += BigInt(row.d31_60_paise);
      d61 += BigInt(row.d61_90_paise);
      d90 += BigInt(row.d90_plus_paise);
      total += BigInt(row.total_due_paise);
    }
    return { d0, d31, d61, d90, total };
  }, [ageing]);

  const pageSize = 15;
  const safePage = Math.min(payPage, Math.max(1, Math.ceil(payments.length / pageSize)));
  const pagedPayments = payments.slice((safePage - 1) * pageSize, safePage * pageSize);

  async function refreshAll() {
    if (!activeDepotId) return;
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['collections-data', activeDepotId] }),
      queryClient.invalidateQueries({ queryKey: ['invoices-data', activeDepotId] }),
    ]);
  }

  function handleSelectQuickInvoice(nextId: string) {
    setQuickInvId(nextId);
    const inv = openInvoices.find((i) => i.id === nextId);
    if (!inv) return;
    setPartyId(inv.party_id);
    const due = BigInt(inv.total_paise) - BigInt(inv.paid_paise) - BigInt(inv.credited_paise);
    setAmountRupees((Number(due) / 100).toFixed(2));
  }

  async function handleRecordPayment(e: FormEvent) {
    e.preventDefault();
    if (!activeDepotId || busyKey) return;
    if (!partyId) {
      setErrMsg('Select a party or an unpaid invoice.');
      return;
    }
    const amountPaise = parseRupeesToPaise(amountRupees);
    const tdsPaise = parseRupeesToPaise(tdsRupees || '0');
    if (amountPaise === null || amountPaise <= 0) {
      setErrMsg('Enter a valid positive payment amount in rupees.');
      return;
    }
    if (tdsPaise === null || tdsPaise < 0) {
      setErrMsg('Enter a valid TDS amount in rupees (0 or more).');
      return;
    }

    setErrMsg(null);
    setNote(null);
    setBusyKey('record');
    try {
      const payCmdId = await syncSend(
        'billing.record_payment',
        {
          party_id: partyId,
          mode,
          reference: reference.trim(),
          amount_paise: amountPaise,
          tds_paise: tdsPaise,
        },
        { depotId: activeDepotId }
      );
      void drain();

      const payRes = await waitForOutboxResult(payCmdId);
      if (payRes?.state === 'needs_attention' || payRes?.state === 'rejected') {
        setErrMsg(payRes.last_error ?? 'Could not record payment.');
        return;
      }

      // Auto-allocate in 1 step if user picked an unpaid invoice (AI Studio parity)
      const paymentId =
        typeof payRes?.result?.payment_id === 'string'
          ? payRes.result.payment_id
          : typeof payRes?.result?.id === 'string'
            ? payRes.result.id
            : null;

      if (quickInvId && paymentId) {
        const inv = openInvoices.find((i) => i.id === quickInvId);
        const duePaise = inv
          ? BigInt(inv.total_paise) - BigInt(inv.paid_paise) - BigInt(inv.credited_paise)
          : BigInt(amountPaise + tdsPaise);
        const totalAvail = BigInt(amountPaise + tdsPaise);
        const allocPaise = Number(totalAvail < duePaise ? totalAvail : duePaise);

        const allocCmdId = await syncSend(
          'billing.allocate_payment',
          {
            payment_id: paymentId,
            invoice_id: quickInvId,
            amount_paise: allocPaise,
          },
          { depotId: activeDepotId, dependsOn: [payCmdId] }
        );
        void drain();
        const allocRes = await waitForOutboxResult(allocCmdId);
        if (allocRes?.state === 'needs_attention' || allocRes?.state === 'rejected') {
          setErrMsg(
            `Payment saved, but allocation failed: ${allocRes.last_error ?? 'Check invoice balance.'}`
          );
          await refreshAll();
          return;
        }
        setNote(
          `${formatInrFromPaise(amountPaise)} posted${tdsPaise > 0 ? ` (+ ${formatInrFromPaise(tdsPaise)} TDS)` : ''} and allocated against ${inv?.number ?? 'invoice'}.`
        );
      } else {
        setNote('Payment recorded — unallocated balance includes payment + TDS.');
      }

      setQuickInvId('');
      setReference('');
      setAmountRupees('');
      setTdsRupees('0');
      await refreshAll();
    } finally {
      setBusyKey(null);
    }
  }

  async function handleAllocate(e: FormEvent) {
    e.preventDefault();
    if (!activeDepotId || !allocPaymentId || !allocInvoiceId || busyKey) return;
    const amountPaise = parseRupeesToPaise(allocAmountRupees);
    if (amountPaise === null || amountPaise <= 0) {
      setErrMsg('Enter a valid positive allocation amount in rupees.');
      return;
    }
    setErrMsg(null);
    setNote(null);
    setBusyKey('allocate');
    try {
      const cmdId = await syncSend(
        'billing.allocate_payment',
        {
          payment_id: allocPaymentId,
          invoice_id: allocInvoiceId,
          amount_paise: amountPaise,
        },
        { depotId: activeDepotId }
      );
      void drain();
      const res = await waitForOutboxResult(cmdId);
      if (res?.state === 'needs_attention' || res?.state === 'rejected') {
        setErrMsg(res.last_error ?? 'Allocation rejected.');
        return;
      }
      setAllocAmountRupees('');
      setAllocPaymentId('');
      setAllocInvoiceId('');
      setNote('Payment allocated to invoice.');
      await refreshAll();
    } finally {
      setBusyKey(null);
    }
  }

  function handleExportSoaCsv() {
    downloadCsvUtf8(
      'Statement_of_Account_Ageing',
      ['Party', '0-30 Days', '31-60 Days', '61-90 Days', '90+ Days', 'Total Due'],
      ageing.map((row) => [
        row.party_name,
        (row.d0_30_paise / 100).toFixed(2),
        (row.d31_60_paise / 100).toFixed(2),
        (row.d61_90_paise / 100).toFixed(2),
        (row.d90_plus_paise / 100).toFixed(2),
        (row.total_due_paise / 100).toFixed(2),
      ])
    );
  }

  if (collectionsQuery.isLoading) return <PageSkeleton title="Collections & Party Ledger" />;
  if (collectionsQuery.error) {
    return (
      <ErrorBanner
        message="Unable to load collections and AR ageing."
        onRetry={() => void collectionsQuery.refetch()}
      />
    );
  }

  return (
    <div className="space-y-4">
      {/* Header matching AI Studio CollectionsPage */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold">Collections &amp; Party Ledger</h1>
          <p className="text-xs text-slate-500">
            Outstanding receivables:{' '}
            <strong className="font-mono-code">{formatInrFromPaise(totals.total)}</strong> across ageing buckets
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={handleExportSoaCsv}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium hover:border-[#E88B2A] dark:border-slate-700 dark:bg-slate-900"
          >
            <Download className="h-3.5 w-3.5" /> Export SOA CSV
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0A1628] px-3.5 py-2 text-xs font-semibold text-white hover:opacity-90"
          >
            <Printer className="h-3.5 w-3.5" /> Statement of Account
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

      {/* Ageing KPIs */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] font-medium text-slate-500">0–30 Days</div>
          <div className="font-mono-code mt-1 text-lg font-bold tabular-nums">
            {formatInrFromPaise(totals.d0)}
          </div>
        </div>
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] font-medium text-slate-500">31–60 Days</div>
          <div className="font-mono-code mt-1 text-lg font-bold tabular-nums">
            {formatInrFromPaise(totals.d31)}
          </div>
        </div>
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] font-medium text-slate-500">61–90 Days</div>
          <div className="font-mono-code mt-1 text-lg font-bold tabular-nums text-amber-700 dark:text-amber-300">
            {formatInrFromPaise(totals.d61)}
          </div>
        </div>
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] font-medium text-slate-500">90+ Days</div>
          <div className="font-mono-code mt-1 text-lg font-bold tabular-nums text-red-700 dark:text-red-300">
            {formatInrFromPaise(totals.d90)}
          </div>
        </div>
        <div className="col-span-2 rounded-xl border border-[#E2DBD0] bg-white p-4 lg:col-span-1 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] font-medium text-slate-500">Total Due</div>
          <div className="font-mono-code mt-1 text-lg font-bold tabular-nums text-[#E88B2A]">
            {formatInrFromPaise(totals.total)}
          </div>
        </div>
      </div>

      {/* Record Payment Bar (AI Studio 1-step Pay Invoice + auto-allocate) */}
      <form
        onSubmit={handleRecordPayment}
        className="space-y-3 rounded-xl border border-[#E2DBD0] bg-white p-4 text-xs dark:border-slate-800 dark:bg-slate-900"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="font-semibold">Record Payment &amp; Auto-Allocate</div>
          <button
            type="button"
            onClick={() => setShowManualAlloc((v) => !v)}
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#B5630F] hover:underline dark:text-[#E88B2A]"
          >
            <Link2 className="h-3 w-3" />
            {showManualAlloc
              ? 'Hide Unallocated Matcher'
              : `Allocate Unallocated Payment (${unallocatedPayments.length})`}
          </button>
        </div>
        <div className="grid grid-cols-1 items-end gap-2.5 sm:grid-cols-2 lg:grid-cols-6">
          <div className="lg:col-span-2">
            <label className="mb-1 block text-slate-500">Unpaid Invoice (optional — auto-allocates)</label>
            <select
              value={quickInvId}
              onChange={(e) => handleSelectQuickInvoice(e.target.value)}
              className="font-mono-code h-10 w-full rounded-lg border border-[#E2DBD0] bg-white px-2.5 dark:border-slate-700 dark:bg-slate-800"
            >
              <option value="">Advance / Unallocated receipt</option>
              {openInvoices.map((inv) => {
                const due =
                  BigInt(inv.total_paise) - BigInt(inv.paid_paise) - BigInt(inv.credited_paise);
                const pName = parties.find((p) => p.id === inv.party_id)?.short_name ?? 'Party';
                return (
                  <option key={inv.id} value={inv.id}>
                    {inv.number ?? inv.id.slice(0, 8)} · {pName} (Bal {formatInrFromPaise(due)})
                  </option>
                );
              })}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-slate-500">Party *</label>
            <select
              required
              value={partyId}
              onChange={(e) => setPartyId(e.target.value)}
              className="h-10 w-full rounded-lg border border-[#E2DBD0] bg-white px-2.5 dark:border-slate-700 dark:bg-slate-800"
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
            <label className="mb-1 block text-slate-500">Amount (₹) *</label>
            <input
              required
              type="text"
              inputMode="decimal"
              value={amountRupees}
              onChange={(e) => setAmountRupees(e.target.value)}
              placeholder="50000.00"
              className="font-mono-code h-10 w-full rounded-lg border border-[#E2DBD0] px-2.5 dark:border-slate-700 dark:bg-slate-800"
            />
          </div>
          <div>
            <label className="mb-1 block text-slate-500">TDS (₹) / Mode</label>
            <div className="flex gap-1.5">
              <input
                type="text"
                inputMode="decimal"
                value={tdsRupees}
                onChange={(e) => setTdsRupees(e.target.value)}
                placeholder="TDS"
                className="font-mono-code h-10 w-20 rounded-lg border border-[#E2DBD0] px-2 dark:border-slate-700 dark:bg-slate-800"
              />
              <select
                value={mode}
                onChange={(e) => setMode(e.target.value as PaymentMode)}
                className="h-10 min-w-0 flex-1 rounded-lg border border-[#E2DBD0] bg-white px-2 dark:border-slate-700 dark:bg-slate-800"
              >
                <option value="NEFT">NEFT</option>
                <option value="UPI">UPI</option>
                <option value="cheque">Cheque</option>
                <option value="cash">Cash</option>
                <option value="card">Card</option>
              </select>
            </div>
          </div>
          <div>
            <label className="mb-1 block text-slate-500">UTR / Ref &amp; Post</label>
            <div className="flex gap-1.5">
              <input
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                placeholder="UTR ref"
                className="font-mono-code h-10 min-w-0 flex-1 rounded-lg border border-[#E2DBD0] px-2 dark:border-slate-700 dark:bg-slate-800"
              />
              <button
                type="submit"
                disabled={busyKey === 'record'}
                className="inline-flex h-10 shrink-0 items-center justify-center gap-1 rounded-lg bg-[#E88B2A] px-3 font-semibold text-[#0A1628] disabled:opacity-50"
              >
                {busyKey === 'record' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Wallet className="h-3.5 w-3.5" />
                )}
                Post
              </button>
            </div>
          </div>
        </div>
      </form>

      {/* Optional Manual Allocation Panel */}
      {showManualAlloc && (
        <form
          onSubmit={handleAllocate}
          className="grid grid-cols-1 items-end gap-2.5 rounded-xl border border-[#0A1628]/40 bg-white p-4 text-xs sm:grid-cols-2 lg:grid-cols-4 dark:border-slate-700 dark:bg-slate-900"
        >
          <div>
            <label className="mb-1 block text-slate-500">Unallocated Payment</label>
            <select
              required
              value={allocPaymentId}
              onChange={(e) => setAllocPaymentId(e.target.value)}
              className="h-10 w-full rounded-lg border border-[#E2DBD0] bg-white px-2.5 dark:border-slate-700 dark:bg-slate-800"
            >
              <option value="">Select payment…</option>
              {unallocatedPayments.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.party?.name ?? 'Party'} · {p.mode} · Unalloc {formatInrFromPaise(p.unallocated_paise)}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-slate-500">Open Invoice</label>
            <select
              required
              value={allocInvoiceId}
              onChange={(e) => {
                const nextId = e.target.value;
                setAllocInvoiceId(nextId);
                const found = openInvoices.find((i) => i.id === nextId);
                if (found) {
                  const due =
                    BigInt(found.total_paise) - BigInt(found.paid_paise) - BigInt(found.credited_paise);
                  setAllocAmountRupees((Number(due) / 100).toFixed(2));
                }
              }}
              className="font-mono-code h-10 w-full rounded-lg border border-[#E2DBD0] bg-white px-2.5 dark:border-slate-700 dark:bg-slate-800"
            >
              <option value="">Select invoice…</option>
              {openInvoices.map((inv) => {
                const due =
                  BigInt(inv.total_paise) - BigInt(inv.paid_paise) - BigInt(inv.credited_paise);
                return (
                  <option key={inv.id} value={inv.id}>
                    {inv.number ?? inv.id.slice(0, 8)} · Open {formatInrFromPaise(due)}
                  </option>
                );
              })}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-slate-500">Amount to Allocate (₹)</label>
            <input
              required
              type="text"
              inputMode="decimal"
              value={allocAmountRupees}
              onChange={(e) => setAllocAmountRupees(e.target.value)}
              className="font-mono-code h-10 w-full rounded-lg border border-[#E2DBD0] px-2.5 dark:border-slate-700 dark:bg-slate-800"
            />
          </div>
          <button
            type="submit"
            disabled={busyKey === 'allocate'}
            className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg bg-[#0A1628] px-4 font-semibold text-white disabled:opacity-50"
          >
            {busyKey === 'allocate' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Link2 className="h-3.5 w-3.5" />
            )}
            Allocate
          </button>
        </form>
      )}

      {/* AR Ageing Table */}
      <div className="overflow-hidden rounded-xl border border-[#E2DBD0] bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="border-b border-[#E2DBD0] px-4 py-3 text-sm font-semibold dark:border-slate-800">
          AR Ageing by Party ({ageing.length})
        </div>
        {ageing.length === 0 ? (
          <EmptyTableState
            title="No outstanding receivables"
            description="Finalised invoices with open balances appear in the ageing buckets."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E2DBD0] bg-slate-50 dark:border-slate-800 dark:bg-slate-800/70">
                <tr>
                  <th className="p-2.5 font-semibold">Party</th>
                  <th className="p-2.5 text-right font-semibold">0–30 Days</th>
                  <th className="p-2.5 text-right font-semibold">31–60 Days</th>
                  <th className="p-2.5 text-right font-semibold">61–90 Days</th>
                  <th className="p-2.5 text-right font-semibold">90+ Days</th>
                  <th className="p-2.5 text-right font-semibold">Total Due</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {ageing.map((row) => (
                  <tr key={row.party_id}>
                    <td className="p-2.5 font-medium">{row.party_name}</td>
                    <td className="font-mono-code p-2.5 text-right tabular-nums">
                      {formatInrFromPaise(row.d0_30_paise)}
                    </td>
                    <td className="font-mono-code p-2.5 text-right tabular-nums">
                      {formatInrFromPaise(row.d31_60_paise)}
                    </td>
                    <td className="font-mono-code p-2.5 text-right tabular-nums">
                      {formatInrFromPaise(row.d61_90_paise)}
                    </td>
                    <td className="font-mono-code p-2.5 text-right tabular-nums">
                      {formatInrFromPaise(row.d90_plus_paise)}
                    </td>
                    <td className="font-mono-code p-2.5 text-right font-bold tabular-nums">
                      {formatInrFromPaise(row.total_due_paise)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Payments Ledger */}
      <div className="overflow-hidden rounded-xl border border-[#E2DBD0] bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="border-b border-[#E2DBD0] px-4 py-3 text-sm font-semibold dark:border-slate-800">
          Payments Ledger ({payments.length})
        </div>
        {payments.length === 0 ? (
          <EmptyTableState title="No payments recorded yet" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E2DBD0] bg-slate-50 dark:border-slate-800 dark:bg-slate-800/70">
                <tr>
                  <th className="p-2.5 font-semibold">Receipt ID</th>
                  <th className="p-2.5 font-semibold">Party</th>
                  <th className="p-2.5 font-semibold">Date (IST)</th>
                  <th className="p-2.5 font-semibold">Mode / Reference</th>
                  <th className="p-2.5 text-right font-semibold">TDS</th>
                  <th className="p-2.5 text-right font-semibold">Unallocated</th>
                  <th className="p-2.5 text-right font-semibold">Amount Received</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {pagedPayments.map((p) => (
                  <tr key={p.id}>
                    <td className="font-mono-code p-2.5 font-bold">{p.id.slice(0, 8).toUpperCase()}</td>
                    <td className="p-2.5 font-medium">{p.party?.name ?? '—'}</td>
                    <td className="font-mono-code p-2.5 text-[11px] text-slate-500">
                      {formatIstDateTime(p.received_at)}
                    </td>
                    <td className="font-mono-code p-2.5">
                      {p.mode} · {p.reference || '—'}
                    </td>
                    <td className="font-mono-code p-2.5 text-right tabular-nums text-slate-500">
                      {formatInrFromPaise(p.tds_paise)}
                    </td>
                    <td className="font-mono-code p-2.5 text-right tabular-nums">
                      {formatInrFromPaise(p.unallocated_paise)}
                    </td>
                    <td className="font-mono-code p-2.5 text-right font-bold tabular-nums">
                      {formatInrFromPaise(p.amount_paise)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <SimplePagination
          totalItems={payments.length}
          page={safePage}
          pageSize={pageSize}
          onPageChange={setPayPage}
          itemLabel="payments"
        />
      </div>
    </div>
  );
}
