'use client';

import { useEffect, useMemo, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useQueryClient } from '@tanstack/react-query';
import {
  Ban,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Plus,
  PlusCircle,
  QrCode,
  X,
} from 'lucide-react';
import { waitForOutboxResult } from '@/components/billing/outbox-wait';
import { useDepotSession } from '@/components/providers';
import { EmptyTableState, ErrorBanner, PageSkeleton } from '@/components/ui/enterprise-states';
import { StatusChip } from '@/components/ui/status-chip';
import { useDailyStock, useDamageRecoveryData, useGateMasters } from '@/lib/data';
import { parseRupeesToPaise } from '@/lib/domain/billing';
import { formatIstDateTime } from '@/lib/domain/dates';
import { formatContainerNo } from '@/lib/domain/iso6346';
import { formatInrFromPaise } from '@/lib/domain/money';
import { drain, syncSend } from '@/lib/sync';

interface LightboxPhoto {
  id: string;
  slot_code: string;
  signed_url: string;
  containerNo: string;
}

export default function DamageRecoveryPage() {
  const queryClient = useQueryClient();
  const { activeDepotId, activeMembership } = useDepotSession();
  const recoveryQuery = useDamageRecoveryData(activeDepotId);
  const stockQuery = useDailyStock(activeDepotId);
  const mastersQuery = useGateMasters(activeDepotId);

  const [tab, setTab] = useState<'all' | 'recovery' | 'unbilled' | 'cash'>('all');
  const [showPostForm, setShowPostForm] = useState(false);

  // Manual Charge form
  const [visitId, setVisitId] = useState('');
  const [chargeCode, setChargeCode] = useState('DMG_RECOVERY');
  const [qty, setQty] = useState('1');
  const [rateRupees, setRateRupees] = useState('');
  const [sac, setSac] = useState('996719');
  const [gstPct, setGstPct] = useState('18');
  const [billTo, setBillTo] = useState<'line' | 'party' | 'transporter'>('party');
  const [billToPartyId, setBillToPartyId] = useState('');
  const [reason, setReason] = useState('');

  // Waive form
  const [waiveTargetId, setWaiveTargetId] = useState<string | null>(null);
  const [waiveReason, setWaiveReason] = useState('');

  // Lightbox preview modal
  const [lightboxPhotos, setLightboxPhotos] = useState<LightboxPhoto[]>([]);
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);

  // Depot UPI QR code (strictly from depot.settings — zero hardcoded fake VPA)
  const depotSettings = (activeMembership?.depot?.settings ?? {}) as { upi_id?: string };
  const depotUpiId = typeof depotSettings.upi_id === 'string' ? depotSettings.upi_id.trim() : '';
  const depotName = activeMembership?.depot?.name ?? 'MAPS Empty Yard';
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!depotUpiId) {
      setQrDataUrl(null);
      return;
    }
    const payload = `upi://pay?pa=${encodeURIComponent(depotUpiId)}&pn=${encodeURIComponent(depotName)}&cu=INR`;
    void import('qrcode')
      .then((mod) =>
        mod.toDataURL(payload, { width: 220, margin: 1, color: { dark: '#0A1628', light: '#FFFFFF' } })
      )
      .then((url) => setQrDataUrl(url))
      .catch(() => setQrDataUrl(null));
  }, [depotUpiId, depotName]);

  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const recoveryLines = useMemo(() => recoveryQuery.data?.recoveryLines ?? [], [recoveryQuery.data]);
  const unbilledCharges = useMemo(() => recoveryQuery.data?.unbilledCharges ?? [], [recoveryQuery.data]);
  const cashReceipts = useMemo(() => recoveryQuery.data?.cashReceipts ?? [], [recoveryQuery.data]);
  const photosByVisit = useMemo(() => recoveryQuery.data?.photosByVisit ?? {}, [recoveryQuery.data]);
  const stock = stockQuery.data ?? [];
  const parties = mastersQuery.data?.parties ?? [];

  const totalRecoveryPaise = recoveryLines.reduce((sum, r) => sum + BigInt(r.line_total_paise), 0n);
  const totalUnbilledPaise = unbilledCharges.reduce((sum, c) => sum + BigInt(c.taxable_paise), 0n);
  const totalCashPaise = cashReceipts.reduce((sum, c) => sum + BigInt(c.amount_paise), 0n);

  async function refreshAll() {
    if (!activeDepotId) return;
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['damage-recovery', activeDepotId] }),
      queryClient.invalidateQueries({ queryKey: ['invoices-data', activeDepotId] }),
    ]);
  }

  async function handlePostCharge(e: FormEvent) {
    e.preventDefault();
    if (!activeDepotId || !visitId || busyKey) return;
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
    setNote(null);
    setBusyKey('post');
    try {
      const cmdId = await syncSend(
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
      void drain();
      const res = await waitForOutboxResult(cmdId);
      if (res?.state === 'needs_attention' || res?.state === 'rejected') {
        setErrMsg(res.last_error ?? 'Server rejected manual charge.');
        return;
      }
      setVisitId('');
      setRateRupees('');
      setReason('');
      setShowPostForm(false);
      setNote('Manual charge posted — ready to include in the next draft invoice.');
      await refreshAll();
    } finally {
      setBusyKey(null);
    }
  }

  async function handleWaiveSubmit(e: FormEvent) {
    e.preventDefault();
    if (!activeDepotId || !waiveTargetId || busyKey) return;
    const r = waiveReason.trim();
    if (!r) {
      setErrMsg('A reason is required to waive an unbilled charge.');
      return;
    }
    setErrMsg(null);
    setNote(null);
    setBusyKey('waive');
    try {
      const cmdId = await syncSend(
        'billing.waive_charge',
        { charge_id: waiveTargetId, reason: r },
        { depotId: activeDepotId }
      );
      void drain();
      const res = await waitForOutboxResult(cmdId);
      if (res?.state === 'needs_attention' || res?.state === 'rejected') {
        setErrMsg(res.last_error ?? 'Could not waive charge.');
        return;
      }
      setWaiveTargetId(null);
      setWaiveReason('');
      setNote('Charge waived with audit reason.');
      await refreshAll();
    } finally {
      setBusyKey(null);
    }
  }

  if (recoveryQuery.isLoading) return <PageSkeleton title="Damage Recovery & Cash Gate Invoices" />;
  if (recoveryQuery.error) {
    return (
      <ErrorBanner
        message="Unable to load damage recovery lines and cash gate receipts."
        onRetry={() => void recoveryQuery.refetch()}
      />
    );
  }

  const activePhoto = lightboxIdx !== null ? lightboxPhotos[lightboxIdx] : null;

  return (
    <div className="space-y-4">
      {/* Header matching AI Studio DamageRecoveryPage */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold">Damage Recovery &amp; Cash Gate Invoices</h1>
          <p className="text-xs text-slate-500">
            Consignee/party damage &amp; cleaning recovery bills with real Gate-In damage photos and instant counter UPI receipts
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowPostForm((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#E88B2A] px-3.5 py-2 text-xs font-semibold text-[#0A1628]"
        >
          <Plus className="h-3.5 w-3.5" /> Post Manual Charge
        </button>
      </div>

      {note && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{note}</span>
        </div>
      )}
      {errMsg && <ErrorBanner message={errMsg} />}

      {/* KPIs */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] font-medium text-slate-500">Recovery Total</div>
          <div className="font-mono-code mt-1 text-xl font-bold tabular-nums">
            {formatInrFromPaise(totalRecoveryPaise)}
          </div>
          <div className="text-[10px] text-slate-500">{recoveryLines.length} estimate line(s)</div>
        </div>
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] font-medium text-slate-500">Unbilled Charges</div>
          <div className="font-mono-code mt-1 text-xl font-bold tabular-nums text-[#E88B2A]">
            {formatInrFromPaise(totalUnbilledPaise)}
          </div>
          <div className="text-[10px] text-slate-500">{unbilledCharges.length} unbilled item(s)</div>
        </div>
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] font-medium text-slate-500">Cash Gate Receipts</div>
          <div className="font-mono-code mt-1 text-xl font-bold tabular-nums text-emerald-700 dark:text-emerald-300">
            {formatInrFromPaise(totalCashPaise)}
          </div>
          <div className="text-[10px] text-slate-500">{cashReceipts.length} counter receipt(s)</div>
        </div>
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] font-medium text-slate-500">Gate Counter</div>
          <div className="mt-1 text-sm font-bold text-[#0A1628] dark:text-white">{depotName}</div>
          <div className="text-[10px] text-slate-500">
            {depotUpiId ? 'UPI QR Active' : 'UPI ID not set in Settings'}
          </div>
        </div>
      </div>

      {/* Collapsible Post Manual Charge Form */}
      {showPostForm && (
        <form
          onSubmit={handlePostCharge}
          className="grid grid-cols-1 gap-2.5 rounded-xl border-2 border-[#E88B2A] bg-white p-4 text-xs sm:grid-cols-2 lg:grid-cols-4 dark:bg-slate-900"
        >
          <select
            required
            value={visitId}
            onChange={(e) => setVisitId(e.target.value)}
            className="font-mono-code h-10 rounded-lg border border-slate-300 bg-white px-2.5 dark:border-slate-700 dark:bg-slate-800"
          >
            <option value="">Select container visit…</option>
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
            placeholder="Charge code (DMG_RECOVERY)"
            className="font-mono-code h-10 rounded-lg border border-slate-300 px-2.5 uppercase dark:border-slate-700 dark:bg-slate-800"
          />
          <div className="grid grid-cols-2 gap-1.5">
            <input
              type="number"
              min="0.01"
              step="0.01"
              value={qty}
              onChange={(e) => setQty(e.target.value)}
              placeholder="Qty"
              className="font-mono-code h-10 rounded-lg border border-slate-300 px-2.5 dark:border-slate-700 dark:bg-slate-800"
            />
            <input
              required
              type="text"
              inputMode="decimal"
              value={rateRupees}
              onChange={(e) => setRateRupees(e.target.value)}
              placeholder="Rate (₹)"
              className="font-mono-code h-10 rounded-lg border border-slate-300 px-2.5 dark:border-slate-700 dark:bg-slate-800"
            />
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <input
              value={sac}
              onChange={(e) => setSac(e.target.value)}
              placeholder="SAC"
              className="font-mono-code h-10 rounded-lg border border-slate-300 px-2.5 dark:border-slate-700 dark:bg-slate-800"
            />
            <input
              type="number"
              min={0}
              max={28}
              step="0.5"
              value={gstPct}
              onChange={(e) => setGstPct(e.target.value)}
              placeholder="GST %"
              className="font-mono-code h-10 rounded-lg border border-slate-300 px-2.5 dark:border-slate-700 dark:bg-slate-800"
            />
          </div>
          <select
            value={billTo}
            onChange={(e) => setBillTo(e.target.value as 'line' | 'party' | 'transporter')}
            className="h-10 rounded-lg border border-slate-300 bg-white px-2.5 dark:border-slate-700 dark:bg-slate-800"
          >
            <option value="party">Bill to: Party</option>
            <option value="transporter">Bill to: Transporter</option>
            <option value="line">Bill to: Shipping Line</option>
          </select>
          <select
            value={billToPartyId}
            onChange={(e) => setBillToPartyId(e.target.value)}
            className="h-10 rounded-lg border border-slate-300 bg-white px-2.5 dark:border-slate-700 dark:bg-slate-800"
          >
            <option value="">Bill-to party (optional)</option>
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
            className="h-10 rounded-lg border border-slate-300 px-2.5 dark:border-slate-700 dark:bg-slate-800"
          />
          <button
            type="submit"
            disabled={busyKey === 'post'}
            className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg bg-[#0A1628] px-4 font-semibold text-white disabled:opacity-50"
          >
            {busyKey === 'post' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <PlusCircle className="h-3.5 w-3.5" />
            )}
            Post Charge
          </button>
        </form>
      )}

      {/* Waive Form */}
      {waiveTargetId && (
        <form
          onSubmit={handleWaiveSubmit}
          className="flex flex-wrap items-center gap-2.5 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs dark:border-amber-800 dark:bg-amber-950/30"
        >
          <span className="font-semibold text-amber-900 dark:text-amber-200">Waiver Reason:</span>
          <input
            required
            value={waiveReason}
            onChange={(e) => setWaiveReason(e.target.value)}
            placeholder="Reason required to waive charge"
            className="h-9 min-w-[220px] flex-1 rounded-lg border border-amber-300 bg-white px-2.5 dark:border-amber-700 dark:bg-slate-900"
          />
          <button
            type="submit"
            disabled={busyKey === 'waive'}
            className="h-9 rounded-lg bg-[#0A1628] px-3 font-semibold text-white disabled:opacity-50"
          >
            Confirm Waive
          </button>
          <button
            type="button"
            onClick={() => {
              setWaiveTargetId(null);
              setWaiveReason('');
            }}
            className="h-9 rounded-lg border border-amber-300 px-3 text-amber-900 dark:text-amber-200"
          >
            Cancel
          </button>
        </form>
      )}

      {/* AI Studio 12-col Split Layout */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="space-y-3 lg:col-span-8">
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                { key: 'all', label: 'All Items' },
                { key: 'recovery', label: `Damage Recovery (${recoveryLines.length})` },
                { key: 'unbilled', label: `Unbilled Charges (${unbilledCharges.length})` },
                { key: 'cash', label: `Cash Gate (${cashReceipts.length})` },
              ] as const
            ).map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={() => setTab(t.key)}
                className={`rounded-lg border px-3 py-1.5 text-xs font-medium ${
                  tab === t.key
                    ? 'border-[#0A1628] bg-[#0A1628] text-white'
                    : 'border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {/* Damage Recovery Lines with Real Signed Photo Thumbnails */}
          {(tab === 'all' || tab === 'recovery') && (
            <div className="overflow-hidden rounded-xl border border-[#E2DBD0] bg-white dark:border-slate-800 dark:bg-slate-900">
              <div className="border-b border-[#E2DBD0] px-4 py-2.5 text-xs font-semibold dark:border-slate-800">
                Damage Recovery Estimate Lines ({recoveryLines.length})
              </div>
              {recoveryLines.length === 0 ? (
                <EmptyTableState
                  title="No damage recovery lines"
                  description="Estimate lines billed to party, lessor, or lessee appear here with linked Gate-In photos."
                />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-[#E2DBD0] bg-slate-50 dark:border-slate-800 dark:bg-slate-800/70">
                      <tr>
                        <th className="p-2.5 font-semibold">Estimate</th>
                        <th className="p-2.5 font-semibold">Container</th>
                        <th className="p-2.5 font-semibold">Payer</th>
                        <th className="p-2.5 font-semibold">Damage Photos</th>
                        <th className="p-2.5 text-right font-semibold">Amount</th>
                        <th className="p-2.5 font-semibold">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {recoveryLines.map((line) => {
                        const cNo = line.estimate?.visit?.container?.number ?? '';
                        const photos = line.visit_id ? (photosByVisit[line.visit_id] ?? []) : [];
                        return (
                          <tr key={line.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                            <td className="font-mono-code p-2.5 font-bold">
                              {line.estimate?.number ?? '—'}
                              <div className="text-[10px] font-normal text-slate-500">
                                {line.location_code} · {line.component}
                              </div>
                            </td>
                            <td className="font-mono-code p-2.5">
                              {cNo ? formatContainerNo(cNo) : '—'}
                            </td>
                            <td className="p-2.5 uppercase">{line.payer}</td>
                            <td className="p-2.5">
                              {photos.length > 0 ? (
                                <div className="flex items-center gap-1">
                                  {photos.slice(0, 3).map((ph, idx) => (
                                    <button
                                      key={ph.id}
                                      type="button"
                                      onClick={() => {
                                        setLightboxPhotos(
                                          photos.map((p) => ({
                                            ...p,
                                            containerNo: cNo ? formatContainerNo(cNo) : 'Container',
                                          }))
                                        );
                                        setLightboxIdx(idx);
                                      }}
                                      className="h-7 w-9 overflow-hidden rounded border border-slate-200 hover:border-[#E88B2A] dark:border-slate-700"
                                      title={`${cNo} · ${ph.slot_code}`}
                                    >
                                      {/* eslint-disable-next-line @next/next/no-img-element */}
                                      <img
                                        src={ph.signed_url}
                                        alt={ph.slot_code}
                                        className="h-full w-full object-cover"
                                      />
                                    </button>
                                  ))}
                                </div>
                              ) : (
                                <span className="text-slate-400">No photos</span>
                              )}
                            </td>
                            <td className="font-mono-code p-2.5 text-right font-bold tabular-nums">
                              {formatInrFromPaise(line.line_total_paise)}
                            </td>
                            <td className="p-2.5">
                              <StatusChip status={line.line_status} />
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

          {/* Unbilled Charges */}
          {(tab === 'all' || tab === 'unbilled') && (
            <div className="overflow-hidden rounded-xl border border-[#E2DBD0] bg-white dark:border-slate-800 dark:bg-slate-900">
              <div className="border-b border-[#E2DBD0] px-4 py-2.5 text-xs font-semibold dark:border-slate-800">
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
                        <th className="p-2.5 font-semibold">Charge Code</th>
                        <th className="p-2.5 font-semibold">Reason</th>
                        <th className="p-2.5 text-right font-semibold">Taxable</th>
                        <th className="p-2.5 font-semibold">Created (IST)</th>
                        <th className="p-2.5 text-right font-semibold">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {unbilledCharges.map((ch) => (
                        <tr key={ch.id}>
                          <td className="font-mono-code p-2.5 font-semibold">{ch.charge_code}</td>
                          <td className="p-2.5 text-slate-600 dark:text-slate-300">
                            {ch.reason || '—'}
                          </td>
                          <td className="font-mono-code p-2.5 text-right font-bold tabular-nums">
                            {formatInrFromPaise(ch.taxable_paise)}
                          </td>
                          <td className="font-mono-code p-2.5 text-[11px] text-slate-500">
                            {formatIstDateTime(ch.created_at)}
                          </td>
                          <td className="p-2.5 text-right">
                            <button
                              type="button"
                              onClick={() => {
                                setWaiveTargetId(ch.id);
                                setWaiveReason('');
                              }}
                              className="inline-flex items-center gap-1 rounded border border-red-200 px-2 py-1 text-[11px] font-medium text-red-700 hover:bg-red-50 dark:border-red-800 dark:text-red-300"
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
          )}

          {/* Cash Gate Receipts */}
          {(tab === 'all' || tab === 'cash') && (
            <div className="overflow-hidden rounded-xl border border-[#E2DBD0] bg-white dark:border-slate-800 dark:bg-slate-900">
              <div className="border-b border-[#E2DBD0] px-4 py-2.5 text-xs font-semibold dark:border-slate-800">
                Cash Gate Counter Receipts ({cashReceipts.length})
              </div>
              {cashReceipts.length === 0 ? (
                <EmptyTableState
                  title="No cash gate receipts yet"
                  description="Gate-In / Gate-Out cash, UPI, or card collections appear here automatically."
                />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-[#E2DBD0] bg-slate-50 dark:border-slate-800 dark:bg-slate-800/70">
                      <tr>
                        <th className="p-2.5 font-semibold">Receipt No.</th>
                        <th className="p-2.5 font-semibold">Container</th>
                        <th className="p-2.5 font-semibold">Mode / Ref</th>
                        <th className="p-2.5 text-right font-semibold">Amount</th>
                        <th className="p-2.5 font-semibold">Status</th>
                        <th className="p-2.5 font-semibold">Date (IST)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {cashReceipts.map((rc) => (
                        <tr key={rc.id}>
                          <td className="font-mono-code p-2.5 font-bold">{rc.number}</td>
                          <td className="font-mono-code p-2.5">
                            {rc.container_no ? formatContainerNo(rc.container_no) : '—'}
                          </td>
                          <td className="font-mono-code p-2.5 uppercase">
                            {rc.mode} {rc.reference ? `· ${rc.reference}` : ''}
                          </td>
                          <td className="font-mono-code p-2.5 text-right font-bold tabular-nums">
                            {formatInrFromPaise(rc.amount_paise)}
                          </td>
                          <td className="p-2.5">
                            <StatusChip status={rc.status} />
                          </td>
                          <td className="font-mono-code p-2.5 text-[11px] text-slate-500">
                            {formatIstDateTime(rc.paid_at ?? rc.created_at)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Right 4-Col AI Studio Gate Cash Counter UPI QR Card */}
        <div className="lg:col-span-4">
          <div className="sticky top-4 space-y-3 rounded-xl border border-[#E2DBD0] bg-white p-5 text-center text-xs dark:border-slate-800 dark:bg-slate-900">
            <div className="text-sm font-semibold">Gate Cash Counter UPI QR</div>
            {qrDataUrl ? (
              <>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={qrDataUrl}
                  alt="Depot UPI QR Code"
                  className="mx-auto h-44 w-44 rounded-lg border border-slate-200 bg-white p-1"
                />
                <div className="font-mono-code font-semibold text-[#0A1628] dark:text-[#E88B2A]">
                  {depotUpiId}
                </div>
                <div className="text-slate-500">
                  {depotName} · Instant transporter gate receipt
                </div>
              </>
            ) : (
              <div className="space-y-2.5 py-4">
                <QrCode className="mx-auto h-24 w-24 text-slate-300 dark:text-slate-600" />
                <div className="font-semibold text-slate-600 dark:text-slate-300">
                  No UPI ID configured for this depot
                </div>
                <p className="text-[11px] text-slate-500">
                  Set <code className="font-mono-code">settings.upi_id</code> in Depot Settings to generate a live payment QR code for gate receipts.
                </p>
                <Link
                  href="/settings"
                  className="inline-flex rounded-lg border border-[#E88B2A] px-3 py-1.5 font-semibold text-[#B5630F] hover:bg-amber-50 dark:text-[#E88B2A]"
                >
                  Open Depot Settings
                </Link>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Real Signed Damage Photo Lightbox Modal */}
      {activePhoto && lightboxIdx !== null && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
          onClick={() => setLightboxIdx(null)}
        >
          <div
            className="relative max-w-2xl space-y-3 rounded-2xl bg-white p-4 dark:bg-slate-900"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-4 text-xs">
              <div>
                <strong className="font-mono-code">{activePhoto.containerNo}</strong> ·{' '}
                <span className="capitalize">{activePhoto.slot_code.replace(/_/g, ' ')}</span>{' '}
                ({lightboxIdx + 1}/{lightboxPhotos.length})
              </div>
              <button
                type="button"
                onClick={() => setLightboxIdx(null)}
                className="rounded-lg p-1 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={activePhoto.signed_url}
              alt={activePhoto.slot_code}
              className="max-h-[70vh] w-full rounded-xl object-contain"
            />
            {lightboxPhotos.length > 1 && (
              <div className="flex justify-between">
                <button
                  type="button"
                  onClick={() =>
                    setLightboxIdx((lightboxIdx - 1 + lightboxPhotos.length) % lightboxPhotos.length)
                  }
                  className="inline-flex items-center gap-1 rounded-lg border px-3 py-1.5 text-xs font-semibold"
                >
                  <ChevronLeft className="h-3.5 w-3.5" /> Prev
                </button>
                <button
                  type="button"
                  onClick={() => setLightboxIdx((lightboxIdx + 1) % lightboxPhotos.length)}
                  className="inline-flex items-center gap-1 rounded-lg border px-3 py-1.5 text-xs font-semibold"
                >
                  Next <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
