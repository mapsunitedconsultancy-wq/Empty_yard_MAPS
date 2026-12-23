'use client';

import { useState, type FormEvent } from 'react';
import { Ban, PlusCircle } from 'lucide-react';
import { useDepotSession } from '@/components/providers';
import { EmptyTableState, ErrorBanner, PageSkeleton } from '@/components/ui/enterprise-states';
import { StatusChip } from '@/components/ui/status-chip';
import { useDailyStock, useDamageRecoveryData, useGateMasters } from '@/lib/data';
import { formatIstDateTime } from '@/lib/domain/dates';
import { formatContainerNo } from '@/lib/domain/iso6346';
import { formatInrFromPaise } from '@/lib/domain/money';
import { syncSend } from '@/lib/sync';

function parseRupeesToPaise(raw: string): number | null {
  const cleaned = raw.trim().replace(/,/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const [rupeesPart = '0', paisePart = ''] = cleaned.split('.');
  return Number(rupeesPart) * 100 + Number(paisePart.padEnd(2, '0'));
}

export default function DamageRecoveryPage() {
  const { activeDepotId } = useDepotSession();
  const recoveryQuery = useDamageRecoveryData(activeDepotId);
  const stockQuery = useDailyStock(activeDepotId);
  const mastersQuery = useGateMasters(activeDepotId);

  const [visitId, setVisitId] = useState('');
  const [chargeCode, setChargeCode] = useState('DMG_RECOVERY');
  const [qty, setQty] = useState('1');
  const [rateRupees, setRateRupees] = useState('');
  const [sac, setSac] = useState('996719');
  const [gstPct, setGstPct] = useState('18');
  const [billTo, setBillTo] = useState<'line' | 'party' | 'transporter'>('party');
  const [billToPartyId, setBillToPartyId] = useState('');
  const [reason, setReason] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const [waiveTargetId, setWaiveTargetId] = useState<string | null>(null);
  const [waiveReason, setWaiveReason] = useState('');

  async function handlePostCharge(e: FormEvent) {
    e.preventDefault();
    if (!activeDepotId || !visitId) return;
    const ratePaise = parseRupeesToPaise(rateRupees);
    if (ratePaise === null || ratePaise <= 0) {
      setErrMsg('Enter a valid positive rate in rupees (e.g. 2500.00).');
      return;
    }
    if (!reason.trim()) {
      setErrMsg('A reason is required to post a manual charge.');
      return;
    }
    setErrMsg(null);
    await syncSend(
      'billing.manual_charge',
      {
        visit_id: visitId,
        charge_code: chargeCode.trim().toUpperCase(),
        qty: Number(qty) || 1,
        unit: 'per_box',
        rate_paise: ratePaise,
        sac: sac.trim() || '996719',
        gst_pct: Number(gstPct) || 18,
        bill_to: billTo,
        ...(billToPartyId ? { bill_to_party_id: billToPartyId } : {}),
        reason: reason.trim(),
      },
      { depotId: activeDepotId }
    );
    setVisitId('');
    setRateRupees('');
    setReason('');
    setNote('Manual charge queued on device — ready to pull into the next draft invoice.');
  }

  async function handleWaiveSubmit(e: FormEvent) {
    e.preventDefault();
    if (!activeDepotId || !waiveTargetId) return;
    const r = waiveReason.trim();
    if (!r) {
      setErrMsg('A reason is required to waive an unbilled charge.');
      return;
    }
    setErrMsg(null);
    await syncSend(
      'billing.waive_charge',
      { charge_id: waiveTargetId, reason: r },
      { depotId: activeDepotId }
    );
    setWaiveTargetId(null);
    setWaiveReason('');
    setNote('Charge waiver queued with audit reason.');
  }

  if (recoveryQuery.isLoading) return <PageSkeleton title="Damage Recovery & Charges" />;
  if (recoveryQuery.error) {
    return (
      <ErrorBanner
        message="Unable to load damage recovery lines and unbilled charges."
        onRetry={() => void recoveryQuery.refetch()}
      />
    );
  }

  const recoveryLines = recoveryQuery.data?.recoveryLines ?? [];
  const unbilledCharges = recoveryQuery.data?.unbilledCharges ?? [];
  const stock = stockQuery.data ?? [];
  const parties = mastersQuery.data?.parties ?? [];

  const totalRecoveryPaise = recoveryLines.reduce(
    (sum, r) => sum + BigInt(r.line_total_paise),
    0n
  );
  const totalUnbilledPaise = unbilledCharges.reduce(
    (sum, c) => sum + BigInt(c.taxable_paise),
    0n
  );

  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-display text-2xl font-bold">Damage Recovery &amp; Unbilled Charges</h1>
        <p className="text-xs text-slate-500">
          Review non-line payer M&amp;R estimate lines, post manual charges with audit reasons, or waive unbilled items
        </p>
      </div>

      {note && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200">
          {note}
        </div>
      )}
      {errMsg && <ErrorBanner message={errMsg} />}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] font-medium text-slate-500">Recovery Estimate Lines</div>
          <div className="font-mono-code mt-1 text-xl font-bold tabular-nums">{recoveryLines.length}</div>
        </div>
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] font-medium text-slate-500">Recovery Total</div>
          <div className="font-mono-code mt-1 text-xl font-bold tabular-nums">
            {formatInrFromPaise(totalRecoveryPaise)}
          </div>
        </div>
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] font-medium text-slate-500">Unbilled Charges</div>
          <div className="font-mono-code mt-1 text-xl font-bold tabular-nums">{unbilledCharges.length}</div>
        </div>
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] font-medium text-slate-500">Unbilled Taxable Value</div>
          <div className="font-mono-code mt-1 text-xl font-bold tabular-nums text-[#E88B2A]">
            {formatInrFromPaise(totalUnbilledPaise)}
          </div>
        </div>
      </div>

      <form
        onSubmit={handlePostCharge}
        className="grid grid-cols-1 gap-2.5 rounded-xl border border-[#E2DBD0] bg-white p-4 sm:grid-cols-2 lg:grid-cols-4 dark:border-slate-800 dark:bg-slate-900"
      >
        <select
          required
          value={visitId}
          onChange={(e) => setVisitId(e.target.value)}
          className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
        >
          <option value="">Select container visit</option>
          {stock.map((b) => (
            <option key={b.visit_id} value={b.visit_id}>
              {formatContainerNo(b.container_no)} · {b.owner_name ?? '—'}
            </option>
          ))}
        </select>
        <input
          required
          value={chargeCode}
          onChange={(e) => setChargeCode(e.target.value)}
          placeholder="Charge code (e.g. DMG_RECOVERY)"
          className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs uppercase dark:border-slate-700 dark:bg-slate-800"
        />
        <div className="grid grid-cols-2 gap-1.5">
          <input
            type="number"
            min="0.01"
            step="0.01"
            value={qty}
            onChange={(e) => setQty(e.target.value)}
            placeholder="Qty"
            className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
          />
          <input
            required
            type="text"
            inputMode="decimal"
            value={rateRupees}
            onChange={(e) => setRateRupees(e.target.value)}
            placeholder="Rate (₹)"
            className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
          />
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          <input
            value={sac}
            onChange={(e) => setSac(e.target.value)}
            placeholder="SAC"
            className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
          />
          <input
            type="number"
            min={0}
            max={28}
            step="0.5"
            value={gstPct}
            onChange={(e) => setGstPct(e.target.value)}
            placeholder="GST %"
            className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
          />
        </div>
        <select
          value={billTo}
          onChange={(e) => setBillTo(e.target.value as 'line' | 'party' | 'transporter')}
          className="h-10 rounded-lg border border-[#E2DBD0] bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
        >
          <option value="party">Bill to: Party</option>
          <option value="transporter">Bill to: Transporter</option>
          <option value="line">Bill to: Shipping Line</option>
        </select>
        <select
          value={billToPartyId}
          onChange={(e) => setBillToPartyId(e.target.value)}
          className="h-10 rounded-lg border border-[#E2DBD0] bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
        >
          <option value="">Select bill-to party (optional)</option>
          {parties.map((p) => (
            <option key={p.id} value={p.id}>
              {p.short_name ? `${p.short_name} — ${p.name}` : p.name}
            </option>
          ))}
        </select>
        <input
          required
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="Reason (required for audit)"
          className="h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
        />
        <button
          type="submit"
          className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg bg-[#E88B2A] px-4 text-xs font-semibold text-[#0A1628] hover:bg-[#d67d20]"
        >
          <PlusCircle className="h-3.5 w-3.5" />
          Post Charge
        </button>
      </form>

      {waiveTargetId && (
        <form
          onSubmit={handleWaiveSubmit}
          className="flex flex-wrap items-center gap-2.5 rounded-xl border border-amber-300 bg-amber-50 p-3 dark:border-amber-800 dark:bg-amber-950/30"
        >
          <span className="text-xs font-semibold text-amber-900 dark:text-amber-200">
            Waiver Reason:
          </span>
          <input
            required
            value={waiveReason}
            onChange={(e) => setWaiveReason(e.target.value)}
            placeholder="Reason required to waive charge"
            className="h-9 min-w-[220px] flex-1 rounded-lg border border-amber-300 bg-white px-2.5 text-xs dark:border-amber-700 dark:bg-slate-900"
          />
          <button
            type="submit"
            className="h-9 rounded-lg bg-[#0A1628] px-3 text-xs font-semibold text-white"
          >
            Confirm Waive
          </button>
          <button
            type="button"
            onClick={() => {
              setWaiveTargetId(null);
              setWaiveReason('');
            }}
            className="h-9 rounded-lg border border-amber-300 px-3 text-xs text-amber-900 dark:text-amber-200"
          >
            Cancel
          </button>
        </form>
      )}

      <div className="overflow-hidden rounded-xl border border-[#E2DBD0] bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="border-b border-[#E2DBD0] px-4 py-3 text-sm font-semibold dark:border-slate-800">
          Non-Line Payer Estimate Lines ({recoveryLines.length})
        </div>
        {recoveryLines.length === 0 ? (
          <EmptyTableState
            title="No damage recovery lines"
            description="Estimate lines billed to party, lessor, or lessee appear here automatically."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E2DBD0] bg-slate-50 dark:border-slate-800 dark:bg-slate-800/70">
                <tr>
                  <th className="px-3 py-2 font-semibold">Estimate</th>
                  <th className="px-3 py-2 font-semibold">Container</th>
                  <th className="px-3 py-2 font-semibold">Location / Repair</th>
                  <th className="px-3 py-2 font-semibold">Payer</th>
                  <th className="px-3 py-2 font-semibold">Status</th>
                  <th className="px-3 py-2 text-right font-semibold">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {recoveryLines.map((line) => (
                  <tr key={line.id}>
                    <td className="font-mono-code px-3 py-2 font-semibold">
                      {line.estimate?.number ?? '—'}
                    </td>
                    <td className="font-mono-code px-3 py-2">
                      {line.estimate?.visit?.container?.number
                        ? formatContainerNo(line.estimate.visit.container.number)
                        : '—'}
                    </td>
                    <td className="font-mono-code px-3 py-2">
                      {line.location_code} · {line.component} / {line.damage_code} / {line.method_code}
                    </td>
                    <td className="px-3 py-2 uppercase">{line.payer}</td>
                    <td className="px-3 py-2">
                      <StatusChip status={line.line_status} />
                    </td>
                    <td className="font-mono-code px-3 py-2 text-right font-semibold tabular-nums">
                      {formatInrFromPaise(line.line_total_paise)}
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
          Unbilled Charges ({unbilledCharges.length})
        </div>
        {unbilledCharges.length === 0 ? (
          <EmptyTableState
            title="No unbilled charges"
            description="Post a manual charge above or complete billable yard services."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E2DBD0] bg-slate-50 dark:border-slate-800 dark:bg-slate-800/70">
                <tr>
                  <th className="px-3 py-2 font-semibold">Charge Code</th>
                  <th className="px-3 py-2 font-semibold">Reason</th>
                  <th className="px-3 py-2 text-right font-semibold">Taxable</th>
                  <th className="px-3 py-2 font-semibold">Status</th>
                  <th className="px-3 py-2 font-semibold">Created (IST)</th>
                  <th className="px-3 py-2 text-right font-semibold">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {unbilledCharges.map((ch) => (
                  <tr key={ch.id}>
                    <td className="font-mono-code px-3 py-2 font-semibold">{ch.charge_code}</td>
                    <td className="px-3 py-2 text-slate-600 dark:text-slate-300">
                      {ch.reason || '—'}
                    </td>
                    <td className="font-mono-code px-3 py-2 text-right font-semibold tabular-nums">
                      {formatInrFromPaise(ch.taxable_paise)}
                    </td>
                    <td className="px-3 py-2">
                      <StatusChip status={ch.status} />
                    </td>
                    <td className="font-mono-code px-3 py-2 text-[11px] text-slate-500">
                      {formatIstDateTime(ch.created_at)}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <button
                        type="button"
                        onClick={() => {
                          setWaiveTargetId(ch.id);
                          setWaiveReason('');
                        }}
                        className="inline-flex items-center gap-1 rounded border border-red-200 px-2 py-1 text-[11px] font-medium text-red-700 dark:border-red-800 dark:text-red-300"
                      >
                        <Ban className="h-3 w-3" /> Waive
                      </button>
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
