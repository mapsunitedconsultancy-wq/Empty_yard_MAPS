'use client';

import { useMemo, useState, type FormEvent } from 'react';
import { CalendarClock, CheckCircle2, FileMinus2, QrCode, Receipt, XCircle } from 'lucide-react';
import { useDepotSession } from '@/components/providers';
import { EmptyTableState, ErrorBanner, PageSkeleton } from '@/components/ui/enterprise-states';
import { StatusChip } from '@/components/ui/status-chip';
import { useGateMasters, useInvoicesData } from '@/lib/data';
import { formatIstDate, formatIstDateTime, istDateKey } from '@/lib/domain/dates';
import { formatInrFromPaise } from '@/lib/domain/money';
import { syncSend } from '@/lib/sync';

function parseRupeesToPaise(raw: string): number | null {
  const cleaned = raw.trim().replace(/,/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const [rupeesPart = '0', paisePart = ''] = cleaned.split('.');
  return Number(rupeesPart) * 100 + Number(paisePart.padEnd(2, '0'));
}

export default function InvoicesPage() {
  const { activeDepotId } = useDepotSession();
  const invoicesQuery = useInvoicesData(activeDepotId);
  const mastersQuery = useGateMasters(activeDepotId);

  const [partyId, setPartyId] = useState('');
  const [kind, setKind] = useState<'tax' | 'cash'>('tax');
  const [periodFrom, setPeriodFrom] = useState('');
  const [periodTo, setPeriodTo] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'draft' | 'final' | 'credited'>('all');
  const [note, setNote] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const [creditTargetId, setCreditTargetId] = useState<string | null>(null);
  const [creditRupees, setCreditRupees] = useState('');
  const [cancelIrnTargetId, setCancelIrnTargetId] = useState<string | null>(null);
  const [cancelIrnReason, setCancelIrnReason] = useState('');

  const invoices = useMemo(() => invoicesQuery.data ?? [], [invoicesQuery.data]);
  const parties = mastersQuery.data?.parties ?? [];

  const filtered = useMemo(() => {
    if (statusFilter === 'all') return invoices;
    return invoices.filter((inv) => inv.status === statusFilter);
  }, [invoices, statusFilter]);

  const kpis = useMemo(() => {
    let draftCount = 0;
    let finalCount = 0;
    let totalFinalPaise = 0n;
    let openBalancePaise = 0n;
    for (const inv of invoices) {
      if (inv.status === 'draft') draftCount += 1;
      if (inv.kind !== 'credit_note' && (inv.status === 'final' || inv.status === 'credited')) {
        finalCount += 1;
        totalFinalPaise += BigInt(inv.total_paise);
        const bal = BigInt(inv.total_paise) - BigInt(inv.paid_paise) - BigInt(inv.credited_paise);
        if (bal > 0n) openBalancePaise += bal;
      }
    }
    return { draftCount, finalCount, totalFinalPaise, openBalancePaise };
  }, [invoices]);

  async function handleDraft(e: FormEvent) {
    e.preventDefault();
    if (!activeDepotId || !partyId) return;
    setErrMsg(null);
    await syncSend(
      'billing.draft_invoice',
      {
        party_id: partyId,
        kind,
        ...(periodFrom ? { period_from: periodFrom } : {}),
        ...(periodTo ? { period_to: periodTo } : {}),
      },
      { depotId: activeDepotId }
    );
    setPeriodFrom('');
    setPeriodTo('');
    setNote('Draft invoice queued on device — unbilled charges for this party will be grouped with per-line GST.');
  }

  async function handleAccrueStorage() {
    if (!activeDepotId) return;
    setErrMsg(null);
    await syncSend(
      'billing.accrue_storage',
      { as_of_date: istDateKey() },
      { depotId: activeDepotId }
    );
    setNote('Storage accrual queued for all open visits as of today (IST).');
  }

  async function handleFinalise(invoiceId: string) {
    if (!activeDepotId) return;
    setErrMsg(null);
    await syncSend('billing.finalise_invoice', { invoice_id: invoiceId }, { depotId: activeDepotId });
    setNote('Finalisation queued — the server assigns the gap-free FY invoice number.');
  }

  async function handleRequestIrn(invoiceId: string) {
    if (!activeDepotId) return;
    setErrMsg(null);
    await syncSend('einvoice.request_irn', { invoice_id: invoiceId }, { depotId: activeDepotId });
    setNote('IRN generation request queued to the e-invoice worker.');
  }

  async function handleSubmitCreditNote(e: FormEvent) {
    e.preventDefault();
    if (!activeDepotId || !creditTargetId) return;
    const paise = parseRupeesToPaise(creditRupees);
    if (paise === null || paise <= 0) {
      setErrMsg('Enter a valid credit note amount in rupees (e.g. 1250.00).');
      return;
    }
    setErrMsg(null);
    await syncSend(
      'billing.credit_note',
      { invoice_id: creditTargetId, amount_paise: paise },
      { depotId: activeDepotId }
    );
    setCreditTargetId(null);
    setCreditRupees('');
    setNote('Credit note queued — the server validates balance and issues the CN number.');
  }

  async function handleSubmitCancelIrn(e: FormEvent) {
    e.preventDefault();
    if (!activeDepotId || !cancelIrnTargetId) return;
    const reason = cancelIrnReason.trim();
    if (!reason) {
      setErrMsg('A reason is required to cancel an IRN.');
      return;
    }
    setErrMsg(null);
    await syncSend(
      'einvoice.cancel_irn',
      { invoice_id: cancelIrnTargetId, reason },
      { depotId: activeDepotId }
    );
    setCancelIrnTargetId(null);
    setCancelIrnReason('');
    setNote('IRN cancellation queued (enforced within the 24-hour GST portal window).');
  }

  if (invoicesQuery.isLoading) return <PageSkeleton title="Invoices & GST" />;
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
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold">Invoices &amp; GST</h1>
          <p className="text-xs text-slate-500">
            Draft invoices from unbilled charges, finalise gap-free FY series numbers, issue credit notes, and queue IRN actions
          </p>
        </div>
        <button
          type="button"
          onClick={() => void handleAccrueStorage()}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#E2DBD0] bg-white px-3 text-xs font-semibold text-slate-800 hover:border-[#E88B2A] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
        >
          <CalendarClock className="h-3.5 w-3.5 text-[#E88B2A]" />
          Run Storage Accrual
        </button>
      </div>

      {note && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200">
          {note}
        </div>
      )}
      {errMsg && <ErrorBanner message={errMsg} />}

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
            {formatInrFromPaise(kpis.totalFinalPaise)}
          </div>
        </div>
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] font-medium text-slate-500">Open Balance</div>
          <div className="font-mono-code mt-1 text-xl font-bold tabular-nums text-[#E88B2A]">
            {formatInrFromPaise(kpis.openBalancePaise)}
          </div>
        </div>
      </div>

      <form
        onSubmit={handleDraft}
        className="grid grid-cols-1 gap-2.5 rounded-xl border border-[#E2DBD0] bg-white p-4 sm:grid-cols-2 lg:grid-cols-5 dark:border-slate-800 dark:bg-slate-900"
      >
        <select
          required
          value={partyId}
          onChange={(e) => setPartyId(e.target.value)}
          className="h-10 rounded-lg border border-[#E2DBD0] bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
        >
          <option value="">Select billing party</option>
          {parties.map((p) => (
            <option key={p.id} value={p.id}>
              {p.short_name ? `${p.short_name} — ${p.name}` : p.name} ({p.kind})
            </option>
          ))}
        </select>
        <select
          value={kind}
          onChange={(e) => setKind(e.target.value as 'tax' | 'cash')}
          className="h-10 rounded-lg border border-[#E2DBD0] bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
        >
          <option value="tax">Tax Invoice (GST)</option>
          <option value="cash">Cash Invoice</option>
        </select>
        <input
          type="date"
          value={periodFrom}
          onChange={(e) => setPeriodFrom(e.target.value)}
          aria-label="Period from"
          className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
        />
        <input
          type="date"
          value={periodTo}
          onChange={(e) => setPeriodTo(e.target.value)}
          aria-label="Period to"
          className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
        />
        <button
          type="submit"
          className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg bg-[#E88B2A] px-4 text-xs font-semibold text-[#0A1628] hover:bg-[#d67d20]"
        >
          <Receipt className="h-3.5 w-3.5" />
          Draft Invoice
        </button>
      </form>

      {creditTargetId && (
        <form
          onSubmit={handleSubmitCreditNote}
          className="flex flex-wrap items-center gap-2.5 rounded-xl border border-amber-300 bg-amber-50 p-3 dark:border-amber-800 dark:bg-amber-950/30"
        >
          <span className="text-xs font-semibold text-amber-900 dark:text-amber-200">
            Issue Credit Note (₹):
          </span>
          <input
            required
            type="text"
            inputMode="decimal"
            value={creditRupees}
            onChange={(e) => setCreditRupees(e.target.value)}
            placeholder="e.g. 1250.00"
            className="font-mono-code h-9 w-40 rounded-lg border border-amber-300 bg-white px-2.5 text-xs dark:border-amber-700 dark:bg-slate-900"
          />
          <button
            type="submit"
            className="h-9 rounded-lg bg-[#0A1628] px-3 text-xs font-semibold text-white"
          >
            Queue Credit Note
          </button>
          <button
            type="button"
            onClick={() => {
              setCreditTargetId(null);
              setCreditRupees('');
            }}
            className="h-9 rounded-lg border border-amber-300 px-3 text-xs text-amber-900 dark:text-amber-200"
          >
            Cancel
          </button>
        </form>
      )}

      {cancelIrnTargetId && (
        <form
          onSubmit={handleSubmitCancelIrn}
          className="flex flex-wrap items-center gap-2.5 rounded-xl border border-red-300 bg-red-50 p-3 dark:border-red-900 dark:bg-red-950/30"
        >
          <span className="text-xs font-semibold text-red-900 dark:text-red-200">
            IRN Cancellation Reason:
          </span>
          <input
            required
            type="text"
            value={cancelIrnReason}
            onChange={(e) => setCancelIrnReason(e.target.value)}
            placeholder="Required reason (24h window)"
            className="h-9 min-w-[220px] flex-1 rounded-lg border border-red-300 bg-white px-2.5 text-xs dark:border-red-800 dark:bg-slate-900"
          />
          <button
            type="submit"
            className="h-9 rounded-lg bg-red-700 px-3 text-xs font-semibold text-white"
          >
            Confirm Cancel IRN
          </button>
          <button
            type="button"
            onClick={() => {
              setCancelIrnTargetId(null);
              setCancelIrnReason('');
            }}
            className="h-9 rounded-lg border border-red-300 px-3 text-xs text-red-800 dark:text-red-200"
          >
            Close
          </button>
        </form>
      )}

      <div className="overflow-hidden rounded-xl border border-[#E2DBD0] bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2DBD0] px-4 py-3 dark:border-slate-800">
          <div className="text-sm font-semibold">Invoices Ledger ({filtered.length})</div>
          <div className="flex items-center gap-1">
            {(['all', 'draft', 'final', 'credited'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setStatusFilter(tab)}
                className={
                  statusFilter === tab
                    ? 'rounded-lg bg-[#0A1628] px-2.5 py-1 text-[11px] font-semibold text-white capitalize'
                    : 'rounded-lg border border-[#E2DBD0] px-2.5 py-1 text-[11px] text-slate-600 capitalize hover:border-[#E88B2A] dark:border-slate-700 dark:text-slate-300'
                }
              >
                {tab}
              </button>
            ))}
          </div>
        </div>

        {filtered.length === 0 ? (
          <EmptyTableState
            title="No invoices found"
            description="Draft an invoice above once unbilled charges exist for a party."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E2DBD0] bg-slate-50 dark:border-slate-800 dark:bg-slate-800/70">
                <tr>
                  <th className="px-3 py-2 font-semibold">FY / Number</th>
                  <th className="px-3 py-2 font-semibold">Party</th>
                  <th className="px-3 py-2 font-semibold">Kind</th>
                  <th className="px-3 py-2 text-right font-semibold">Taxable</th>
                  <th className="px-3 py-2 text-right font-semibold">CGST / SGST</th>
                  <th className="px-3 py-2 text-right font-semibold">IGST</th>
                  <th className="px-3 py-2 text-right font-semibold">Round-off</th>
                  <th className="px-3 py-2 text-right font-semibold">Total</th>
                  <th className="px-3 py-2 font-semibold">IRN</th>
                  <th className="px-3 py-2 font-semibold">Status</th>
                  <th className="px-3 py-2 font-semibold">Date (IST)</th>
                  <th className="px-3 py-2 text-right font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filtered.map((inv) => (
                  <tr key={inv.id}>
                    <td className="font-mono-code px-3 py-2">
                      <div className="font-semibold">{inv.number ?? 'DRAFT (unnumbered)'}</div>
                      <div className="text-[11px] text-slate-500">FY {inv.fy}</div>
                    </td>
                    <td className="px-3 py-2">
                      <div className="font-medium">
                        {inv.party?.short_name ?? inv.party?.name ?? '—'}
                      </div>
                      <div className="font-mono-code text-[11px] text-slate-500">
                        {inv.party?.gstin || 'No GSTIN'} · POS {inv.place_of_supply}
                      </div>
                    </td>
                    <td className="px-3 py-2 uppercase">{inv.kind}</td>
                    <td className="font-mono-code px-3 py-2 text-right tabular-nums">
                      {formatInrFromPaise(inv.taxable_paise)}
                    </td>
                    <td className="font-mono-code px-3 py-2 text-right tabular-nums">
                      {inv.cgst_paise > 0 || inv.sgst_paise > 0 ? (
                        <>
                          {formatInrFromPaise(inv.cgst_paise)} / {formatInrFromPaise(inv.sgst_paise)}
                        </>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="font-mono-code px-3 py-2 text-right tabular-nums">
                      {inv.igst_paise > 0 ? formatInrFromPaise(inv.igst_paise) : '—'}
                    </td>
                    <td className="font-mono-code px-3 py-2 text-right tabular-nums text-slate-500">
                      {formatInrFromPaise(inv.round_off_paise)}
                    </td>
                    <td className="font-mono-code px-3 py-2 text-right font-semibold tabular-nums">
                      {formatInrFromPaise(inv.total_paise)}
                      {inv.due_date && (
                        <div className="text-[10px] font-normal text-slate-500">
                          Due {formatIstDate(inv.due_date)}
                        </div>
                      )}
                    </td>
                    <td className="font-mono-code px-3 py-2 text-[11px]">
                      {inv.irn ? (
                        <span title={inv.irn} className="text-emerald-700 dark:text-emerald-300">
                          {inv.irn.slice(0, 12)}…
                        </span>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      <StatusChip status={inv.status} />
                    </td>
                    <td className="font-mono-code px-3 py-2 text-[11px] text-slate-500">
                      {formatIstDateTime(inv.finalised_at ?? inv.created_at)}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <div className="inline-flex flex-wrap items-center justify-end gap-1">
                        {inv.status === 'draft' && (
                          <button
                            type="button"
                            onClick={() => void handleFinalise(inv.id)}
                            className="inline-flex items-center gap-1 rounded bg-[#0A1628] px-2 py-1 text-[11px] font-semibold text-white"
                          >
                            <CheckCircle2 className="h-3 w-3" /> Finalise
                          </button>
                        )}
                        {inv.kind !== 'credit_note' &&
                          (inv.status === 'final' || inv.status === 'credited') && (
                            <button
                              type="button"
                              onClick={() => {
                                const remaining =
                                  BigInt(inv.total_paise) - BigInt(inv.credited_paise);
                                setCreditTargetId(inv.id);
                                setCreditRupees(
                                  remaining > 0n
                                    ? (Number(remaining) / 100).toFixed(2)
                                    : ''
                                );
                              }}
                              className="inline-flex items-center gap-1 rounded border border-amber-300 px-2 py-1 text-[11px] font-medium text-amber-800 dark:border-amber-700 dark:text-amber-300"
                            >
                              <FileMinus2 className="h-3 w-3" /> Credit Note
                            </button>
                          )}
                        {inv.kind === 'tax' && inv.status === 'final' && !inv.irn && (
                          <button
                            type="button"
                            onClick={() => void handleRequestIrn(inv.id)}
                            className="inline-flex items-center gap-1 rounded border border-teal-300 px-2 py-1 text-[11px] font-medium text-teal-800 dark:border-teal-700 dark:text-teal-300"
                          >
                            <QrCode className="h-3 w-3" /> Request IRN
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
                          href={`/api/docs/invoice/${encodeURIComponent(inv.id)}`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 rounded border border-[#E2DBD0] px-2 py-1 text-[11px] font-medium text-slate-700 hover:border-[#E88B2A] dark:border-slate-700 dark:text-slate-200"
                        >
                          PDF
                        </a>
                      </div>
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
