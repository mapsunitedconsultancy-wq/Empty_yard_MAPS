'use client';

import { useMemo, useState, type FormEvent } from 'react';
import { Link2, Wallet } from 'lucide-react';
import { useDepotSession } from '@/components/providers';
import { EmptyTableState, ErrorBanner, PageSkeleton } from '@/components/ui/enterprise-states';
import { useCollectionsData, useGateMasters } from '@/lib/data';
import { formatIstDateTime } from '@/lib/domain/dates';
import { formatInrFromPaise } from '@/lib/domain/money';
import { syncSend } from '@/lib/sync';

function parseRupeesToPaise(raw: string): number | null {
  const cleaned = raw.trim().replace(/,/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const [rupeesPart = '0', paisePart = ''] = cleaned.split('.');
  return Number(rupeesPart) * 100 + Number(paisePart.padEnd(2, '0'));
}

type PaymentMode = 'UPI' | 'NEFT' | 'cheque' | 'cash' | 'card';

export default function CollectionsPage() {
  const { activeDepotId } = useDepotSession();
  const collectionsQuery = useCollectionsData(activeDepotId);
  const mastersQuery = useGateMasters(activeDepotId);

  const [partyId, setPartyId] = useState('');
  const [mode, setMode] = useState<PaymentMode>('NEFT');
  const [reference, setReference] = useState('');
  const [amountRupees, setAmountRupees] = useState('');
  const [tdsRupees, setTdsRupees] = useState('0');

  const [allocPaymentId, setAllocPaymentId] = useState('');
  const [allocInvoiceId, setAllocInvoiceId] = useState('');
  const [allocAmountRupees, setAllocAmountRupees] = useState('');

  const [note, setNote] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const ageing = useMemo(() => collectionsQuery.data?.ageing ?? [], [collectionsQuery.data]);
  const payments = useMemo(() => collectionsQuery.data?.payments ?? [], [collectionsQuery.data]);
  const openInvoices = useMemo(
    () =>
      (collectionsQuery.data?.openInvoices ?? []).filter((inv) => {
        const due = BigInt(inv.total_paise) - BigInt(inv.paid_paise) - BigInt(inv.credited_paise);
        return due > 0n;
      }),
    [collectionsQuery.data]
  );
  const parties = mastersQuery.data?.parties ?? [];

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

  async function handleRecordPayment(e: FormEvent) {
    e.preventDefault();
    if (!activeDepotId || !partyId) return;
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
    await syncSend(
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
    setReference('');
    setAmountRupees('');
    setTdsRupees('0');
    setNote('Payment queued on device — unallocated balance includes payment + TDS.');
  }

  async function handleAllocate(e: FormEvent) {
    e.preventDefault();
    if (!activeDepotId || !allocPaymentId || !allocInvoiceId) return;
    const amountPaise = parseRupeesToPaise(allocAmountRupees);
    if (amountPaise === null || amountPaise <= 0) {
      setErrMsg('Enter a valid positive allocation amount in rupees.');
      return;
    }
    setErrMsg(null);
    await syncSend(
      'billing.allocate_payment',
      {
        payment_id: allocPaymentId,
        invoice_id: allocInvoiceId,
        amount_paise: amountPaise,
      },
      { depotId: activeDepotId }
    );
    setAllocAmountRupees('');
    setNote('Payment allocation queued — the server enforces non-over-allocation under row lock.');
  }

  if (collectionsQuery.isLoading) return <PageSkeleton title="Collections & AR Ageing" />;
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
      <div>
        <h1 className="font-display text-2xl font-bold">Collections &amp; AR Ageing</h1>
        <p className="text-xs text-slate-500">
          Track party receivables across ageing buckets, record receipts with TDS, and allocate payments to open invoices
        </p>
      </div>

      {note && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200">
          {note}
        </div>
      )}
      {errMsg && <ErrorBanner message={errMsg} />}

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

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <form
          onSubmit={handleRecordPayment}
          className="space-y-3 rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
        >
          <div className="text-sm font-semibold">Record Payment</div>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <select
              required
              value={partyId}
              onChange={(e) => setPartyId(e.target.value)}
              className="h-10 rounded-lg border border-[#E2DBD0] bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
            >
              <option value="">Select party</option>
              {parties.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.short_name ? `${p.short_name} — ${p.name}` : p.name}
                </option>
              ))}
            </select>
            <select
              value={mode}
              onChange={(e) => setMode(e.target.value as PaymentMode)}
              className="h-10 rounded-lg border border-[#E2DBD0] bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
            >
              <option value="NEFT">NEFT / RTGS</option>
              <option value="UPI">UPI</option>
              <option value="cheque">Cheque</option>
              <option value="cash">Cash</option>
              <option value="card">Card</option>
            </select>
            <input
              required
              type="text"
              inputMode="decimal"
              value={amountRupees}
              onChange={(e) => setAmountRupees(e.target.value)}
              placeholder="Amount received (₹)"
              className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
            />
            <input
              type="text"
              inputMode="decimal"
              value={tdsRupees}
              onChange={(e) => setTdsRupees(e.target.value)}
              placeholder="TDS deducted (₹)"
              className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
            />
            <input
              value={reference}
              onChange={(e) => setReference(e.target.value)}
              placeholder="UTR / Cheque / Reference no."
              className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs sm:col-span-2 dark:border-slate-700 dark:bg-slate-800"
            />
          </div>
          <button
            type="submit"
            className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-lg bg-[#E88B2A] px-4 text-xs font-semibold text-[#0A1628] hover:bg-[#d67d20]"
          >
            <Wallet className="h-3.5 w-3.5" />
            Record Payment
          </button>
        </form>

        <form
          onSubmit={handleAllocate}
          className="space-y-3 rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
        >
          <div className="text-sm font-semibold">Allocate Payment to Invoice</div>
          <div className="grid grid-cols-1 gap-2.5">
            <select
              required
              value={allocPaymentId}
              onChange={(e) => setAllocPaymentId(e.target.value)}
              className="h-10 rounded-lg border border-[#E2DBD0] bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
            >
              <option value="">Select payment with unallocated balance</option>
              {unallocatedPayments.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.party?.name ?? 'Party'} · {p.mode} {p.reference || '—'} · Unalloc{' '}
                  {formatInrFromPaise(p.unallocated_paise)}
                </option>
              ))}
            </select>
            <select
              required
              value={allocInvoiceId}
              onChange={(e) => {
                const nextId = e.target.value;
                setAllocInvoiceId(nextId);
                const found = openInvoices.find((i) => i.id === nextId);
                if (found) {
                  const due =
                    BigInt(found.total_paise) -
                    BigInt(found.paid_paise) -
                    BigInt(found.credited_paise);
                  setAllocAmountRupees((Number(due) / 100).toFixed(2));
                }
              }}
              className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
            >
              <option value="">Select open invoice</option>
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
            <input
              required
              type="text"
              inputMode="decimal"
              value={allocAmountRupees}
              onChange={(e) => setAllocAmountRupees(e.target.value)}
              placeholder="Amount to allocate (₹)"
              className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
            />
          </div>
          <button
            type="submit"
            className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-lg bg-[#0A1628] px-4 text-xs font-semibold text-white hover:opacity-95"
          >
            <Link2 className="h-3.5 w-3.5" />
            Allocate to Invoice
          </button>
        </form>
      </div>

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
                  <th className="px-3 py-2 font-semibold">Party</th>
                  <th className="px-3 py-2 text-right font-semibold">0–30 Days</th>
                  <th className="px-3 py-2 text-right font-semibold">31–60 Days</th>
                  <th className="px-3 py-2 text-right font-semibold">61–90 Days</th>
                  <th className="px-3 py-2 text-right font-semibold">90+ Days</th>
                  <th className="px-3 py-2 text-right font-semibold">Total Due</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {ageing.map((row) => (
                  <tr key={row.party_id}>
                    <td className="px-3 py-2 font-medium">{row.party_name}</td>
                    <td className="font-mono-code px-3 py-2 text-right tabular-nums">
                      {formatInrFromPaise(row.d0_30_paise)}
                    </td>
                    <td className="font-mono-code px-3 py-2 text-right tabular-nums">
                      {formatInrFromPaise(row.d31_60_paise)}
                    </td>
                    <td className="font-mono-code px-3 py-2 text-right tabular-nums">
                      {formatInrFromPaise(row.d61_90_paise)}
                    </td>
                    <td className="font-mono-code px-3 py-2 text-right tabular-nums">
                      {formatInrFromPaise(row.d90_plus_paise)}
                    </td>
                    <td className="font-mono-code px-3 py-2 text-right font-semibold tabular-nums">
                      {formatInrFromPaise(row.total_due_paise)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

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
                  <th className="px-3 py-2 font-semibold">Party</th>
                  <th className="px-3 py-2 font-semibold">Mode</th>
                  <th className="px-3 py-2 font-semibold">Reference</th>
                  <th className="px-3 py-2 text-right font-semibold">Amount</th>
                  <th className="px-3 py-2 text-right font-semibold">TDS</th>
                  <th className="px-3 py-2 text-right font-semibold">Unallocated</th>
                  <th className="px-3 py-2 font-semibold">Received (IST)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {payments.map((p) => (
                  <tr key={p.id}>
                    <td className="px-3 py-2 font-medium">{p.party?.name ?? '—'}</td>
                    <td className="px-3 py-2 uppercase">{p.mode}</td>
                    <td className="font-mono-code px-3 py-2">{p.reference || '—'}</td>
                    <td className="font-mono-code px-3 py-2 text-right tabular-nums">
                      {formatInrFromPaise(p.amount_paise)}
                    </td>
                    <td className="font-mono-code px-3 py-2 text-right tabular-nums text-slate-500">
                      {formatInrFromPaise(p.tds_paise)}
                    </td>
                    <td className="font-mono-code px-3 py-2 text-right font-semibold tabular-nums">
                      {formatInrFromPaise(p.unallocated_paise)}
                    </td>
                    <td className="font-mono-code px-3 py-2 text-[11px] text-slate-500">
                      {formatIstDateTime(p.received_at)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
