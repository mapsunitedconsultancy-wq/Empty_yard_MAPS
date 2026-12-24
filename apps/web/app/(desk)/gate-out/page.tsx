'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  CheckCircle2,
  FileText,
  Plus,
  Printer,
} from 'lucide-react';
import { useDepotSession } from '@/components/providers';
import { ErrorBanner, PageSkeleton } from '@/components/ui/enterprise-states';
import { LocationChip } from '@/components/ui/location-chip';
import { GradeChip, StatusChip } from '@/components/ui/status-chip';
import {
  useDailyStock,
  useGateMasters,
  useLeasingAuthorities,
  useReleaseOrders,
  useVisitCharges,
} from '@/lib/data';
import { formatContainerNo, normalizeTruckNo } from '@/lib/domain/iso6346';
import { amountInWordsPaise, formatInrFromPaise } from '@/lib/domain/money';
import { drain, getSyncDb, syncSend, type OutboxRow } from '@/lib/sync';

async function waitForOutboxResult(id: string, timeoutMs = 6_000): Promise<OutboxRow | null> {
  const deadline = Date.now() + timeoutMs;
  const db = getSyncDb();
  while (Date.now() < deadline) {
    const row = await db.outbox.get(id);
    if (
      row &&
      (row.state === 'applied' || row.state === 'needs_attention' || row.state === 'rejected')
    ) {
      return row;
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  return (await db.outbox.get(id)) ?? null;
}

const STEPS = [
  '1. Release Order',
  '2. Pick Container',
  '3. Truck & Checks',
  '4. Charges Statement',
  '5. Release',
] as const;

export default function GateOutPage() {
  const { activeDepotId } = useDepotSession();
  const roQuery = useReleaseOrders(activeDepotId);
  const authQuery = useLeasingAuthorities(activeDepotId);
  const stockQuery = useDailyStock(activeDepotId);
  const mastersQuery = useGateMasters(activeDepotId);

  const [step, setStep] = useState(0);
  const [roLineId, setRoLineId] = useState('');
  const [authId, setAuthId] = useState('');
  const [visitId, setVisitId] = useState('');
  const [partyId, setPartyId] = useState('');
  const [truckNo, setTruckNo] = useState('');
  const [driverName, setDriverName] = useState('');
  const [driverMobile, setDriverMobile] = useState('');
  const [transporterId, setTransporterId] = useState('');

  // C1 Other Charge form
  const [otherCode, setOtherCode] = useState('CLEANING');
  const [otherRupees, setOtherRupees] = useState('');
  const [otherReason, setOtherReason] = useState('');

  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [released, setReleased] = useState(false);
  const [completedGatePassNo, setCompletedGatePassNo] = useState<string | null>(null);
  const [completedEirNo, setCompletedEirNo] = useState<string | null>(null);

  const chargesQuery = useVisitCharges(visitId || null);
  const orders = useMemo(() => roQuery.data ?? [], [roQuery.data]);
  const openRoLines = useMemo(
    () =>
      orders
        .filter((r) => r.status === 'open' || r.status === 'partial')
        .flatMap((ro) =>
          ro.lines
            .filter((l) => l.issued < l.qty)
            .map((line) => ({ ro, line }))
        ),
    [orders]
  );

  const selectedRoEntry = openRoLines.find((e) => e.line.id === roLineId) ?? null;
  const openAuths = useMemo(
    () => (authQuery.data ?? []).filter((a) => a.status === 'open' && a.used < a.qty),
    [authQuery.data]
  );
  const stock = useMemo(() => stockQuery.data ?? [], [stockQuery.data]);
  const eligibleBoxes = useMemo(
    () => stock.filter((b) => b.status === 'Available' || b.status === 'Allocated'),
    [stock]
  );
  const selectedBox = stock.find((b) => b.visit_id === visitId) ?? null;
  const transporters = (mastersQuery.data?.parties ?? []).filter((p) => p.kind === 'transporter');
  const billingParties = (mastersQuery.data?.parties ?? []).filter((p) => p.kind !== 'transporter');

  const chargeRows = useMemo(() => chargesQuery.data ?? [], [chargesQuery.data]);
  const totalPaise = chargeRows.reduce(
    (sum, r) => sum + BigInt(Number(r.total_paise ?? 0)),
    0n
  );

  async function handleAddOtherCharge() {
    if (!activeDepotId || !visitId || !otherReason.trim() || !Number(otherRupees)) return;
    await syncSend(
      'charge.add_other',
      {
        visit_id: visitId,
        charge_code: otherCode,
        qty: 1,
        rate_paise: Math.round(Number(otherRupees) * 100),
        bill_to: 'party',
        bill_to_party_id: partyId || null,
        reason: otherReason.trim(),
      },
      { depotId: activeDepotId }
    );
    setOtherRupees('');
    setOtherReason('');
    setStatusMsg('Other charge saved on device — syncing to Charges Statement.');
  }

  async function handleIssueStatement() {
    if (!activeDepotId || !visitId) return;
    await syncSend('docs.charges_statement', { visit_id: visitId }, { depotId: activeDepotId });
    setStatusMsg('Charges Statement (CS-) requested — separate from Gate Pass & EIR.');
  }

  async function handleRelease() {
    if (!activeDepotId || !visitId) return;
    setCompletedGatePassNo(null);
    setCompletedEirNo(null);
    const outCmdId = await syncSend(
      'gate.out_complete',
      {
        visit_id: visitId,
        release_order_line_id: roLineId || null,
        leasing_authority_id: authId || null,
        party_id: partyId || null,
        truck_no: normalizeTruckNo(truckNo),
        driver_name: driverName.trim(),
        driver_mobile: driverMobile.trim() || null,
        transporter_id: transporterId || null,
      },
      { depotId: activeDepotId }
    );
    void drain();
    const outRow = await waitForOutboxResult(outCmdId, 6_000);
    if (outRow?.state === 'needs_attention' || outRow?.state === 'rejected') {
      setStatusMsg(outRow.last_error ?? 'Gate Out could not be completed by the server.');
      return;
    }
    if (outRow?.state === 'applied') {
      if (typeof outRow.result?.gate_pass_no === 'string') {
        setCompletedGatePassNo(outRow.result.gate_pass_no);
      }
      if (typeof outRow.result?.eir_no === 'string') {
        setCompletedEirNo(outRow.result.eir_no);
      }
    }
    setReleased(true);
    setStatusMsg('Gate Out saved — Gate Pass and EIR issued separately. Storage accrual & Photo ZIP queued.');
  }

  if (roQuery.isLoading || stockQuery.isLoading) return <PageSkeleton title="Gate Out" />;
  if (roQuery.error || stockQuery.error) {
    return (
      <ErrorBanner
        message="Unable to load Gate Out data."
        onRetry={() => {
          void roQuery.refetch();
          void stockQuery.refetch();
        }}
      />
    );
  }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-display text-2xl font-bold">Gate Out (Release)</h1>
        <p className="text-xs text-slate-500">
          Release empties against Release Orders or Leasing Authorities · Separate Gate Pass, EIR &amp; Charges Statement (CS-)
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="space-y-4 lg:col-span-8">
          {/* Pill Stepper */}
          <div className="flex flex-wrap gap-1.5">
            {STEPS.map((label, idx) => (
              <button
                key={label}
                type="button"
                onClick={() => setStep(idx)}
                className={`rounded-lg border px-3 py-1.5 text-xs font-medium ${
                  step === idx
                    ? 'border-[#0A1628] bg-[#0A1628] font-semibold text-white'
                    : 'border-[#E2DBD0] bg-white text-slate-600 hover:border-[#E88B2A] dark:border-slate-700 dark:bg-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="rounded-xl border border-[#E2DBD0] bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            {step === 0 && (
              <div className="space-y-4">
                <h2 className="text-sm font-semibold">1. Select Release Order or Authority</h2>
                <div className="space-y-3">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600">Release Order Line</label>
                    <select
                      value={roLineId}
                      onChange={(e) => {
                        setRoLineId(e.target.value);
                        if (e.target.value) setAuthId('');
                      }}
                      className="h-11 w-full rounded-lg border border-[#E2DBD0] bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-800"
                    >
                      <option value="">Select Release Order line (optional if using authority)</option>
                      {openRoLines.map(({ ro, line }) => (
                        <option key={line.id} value={line.id}>
                          {ro.number} · {ro.booking_no || 'No booking'} · {ro.line?.short_name ?? ro.line?.name} · {line.size_type}&apos; Grade {line.grade} ({line.issued}/{line.qty} out)
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600">Or Leasing Authority (Off-hire / On-hire)</label>
                    <select
                      value={authId}
                      onChange={(e) => {
                        setAuthId(e.target.value);
                        if (e.target.value) setRoLineId('');
                      }}
                      className="h-11 w-full rounded-lg border border-[#E2DBD0] bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-800"
                    >
                      <option value="">None</option>
                      {openAuths.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.number} · {a.kind} · {a.size_type}&apos; ({a.used}/{a.qty})
                        </option>
                      ))}
                    </select>
                  </div>

                  {selectedRoEntry && (
                    <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900">
                      Valid till <strong>{selectedRoEntry.ro.valid_till}</strong> · Balance:{' '}
                      <strong>{selectedRoEntry.line.qty - selectedRoEntry.line.issued}</strong>
                    </div>
                  )}
                </div>
              </div>
            )}

            {step === 1 && (
              <div className="space-y-4">
                <h2 className="text-sm font-semibold">2. Pick Container (FIFO)</h2>
                <select
                  value={visitId}
                  onChange={(e) => setVisitId(e.target.value)}
                  className="font-mono-code h-11 w-full rounded-lg border border-[#E2DBD0] bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-800"
                >
                  <option value="">Select available / allocated container</option>
                  {eligibleBoxes.map((b) => (
                    <option key={b.visit_id} value={b.visit_id}>
                      {formatContainerNo(b.container_no)} · {b.size_ft ?? 20}&apos; Grade {b.grade ?? '—'} · {b.slot_code ? `${b.slot_code}-${b.tier}` : 'Unplaced'} · {b.dwell_days_ist}d
                    </option>
                  ))}
                </select>

                {/* Soft non-blocking Quick Survey pending photos notice (Q1 rule) */}
                {selectedBox && (selectedBox.photo_status === 'pending' || selectedBox.photo_status === 'partial') && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
                    <span className="flex items-center gap-2">
                      <AlertTriangle className="h-4 w-4 text-amber-600" />
                      Photos still pending from Quick Survey. Gate Out is <strong>NOT blocked</strong> — you may add photos now or continue.
                    </span>
                    <Link
                      href="/surveyor"
                      className="rounded border border-amber-400 bg-white px-2.5 py-1 text-[11px] font-semibold"
                    >
                      Add now
                    </Link>
                  </div>
                )}
              </div>
            )}

            {step === 2 && (
              <div className="space-y-4">
                <h2 className="text-sm font-semibold">3. Truck &amp; Billing Party</h2>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <input value={truckNo} onChange={(e) => setTruckNo(e.target.value.toUpperCase())} placeholder="Truck number (GJ-12-...)" className="font-mono-code h-11 rounded-lg border border-[#E2DBD0] px-3 text-xs dark:border-slate-700 dark:bg-slate-800" />
                  <input value={driverName} onChange={(e) => setDriverName(e.target.value)} placeholder="Driver name" className="h-11 rounded-lg border border-[#E2DBD0] px-3 text-xs dark:border-slate-700 dark:bg-slate-800" />
                  <input value={driverMobile} onChange={(e) => setDriverMobile(e.target.value)} placeholder="Driver mobile" className="h-11 rounded-lg border border-[#E2DBD0] px-3 text-xs dark:border-slate-700 dark:bg-slate-800" />
                  <select value={transporterId} onChange={(e) => setTransporterId(e.target.value)} className="h-11 rounded-lg border border-[#E2DBD0] bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-800">
                    <option value="">Transporter (optional)</option>
                    {transporters.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                  </select>
                  <select value={partyId} onChange={(e) => setPartyId(e.target.value)} className="h-11 rounded-lg border border-[#E2DBD0] bg-white px-3 text-xs sm:col-span-2 dark:border-slate-700 dark:bg-slate-800">
                    <option value="">Bill-to party (optional, falls back to line/tariff)</option>
                    {billingParties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                </div>
              </div>
            )}

            {step === 3 && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold">4. Container Charges Statement (CS-)</h2>
                  <button
                    type="button"
                    disabled={!visitId}
                    onClick={() => void handleIssueStatement()}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#E2DBD0] bg-white px-2.5 py-1 text-xs font-semibold hover:border-[#E88B2A] disabled:opacity-40"
                  >
                    <FileText className="h-3.5 w-3.5 text-[#E88B2A]" /> Issue CS- Number
                  </button>
                </div>

                {chargeRows.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-slate-300 p-4 text-center text-xs text-slate-500">
                    No charges accrued yet. Storage &amp; Lift-on LOLO will accrue automatically inside Gate Out.
                  </p>
                ) : (
                  <div className="overflow-x-auto rounded-lg border border-[#E2DBD0]">
                    <table className="w-full text-xs">
                      <thead className="bg-slate-50">
                        <tr>
                          <th className="p-2 text-left">Head</th>
                          <th className="p-2 text-right">Qty</th>
                          <th className="p-2 text-right">Taxable</th>
                          <th className="p-2 text-right">GST</th>
                          <th className="p-2 text-right">Total</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {chargeRows.map((row) => (
                          <tr key={String(row.charge_id ?? row.id)}>
                            <td className="p-2 font-medium">{String(row.charge_code ?? '—')}</td>
                            <td className="font-mono-code p-2 text-right tabular-nums">{String(row.qty ?? 1)}</td>
                            <td className="font-mono-code p-2 text-right tabular-nums">{formatInrFromPaise(Number(row.taxable_paise ?? 0))}</td>
                            <td className="font-mono-code p-2 text-right tabular-nums">{formatInrFromPaise(Number(row.gst_paise ?? 0))}</td>
                            <td className="font-mono-code p-2 text-right font-semibold tabular-nums">{formatInrFromPaise(Number(row.total_paise ?? 0))}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <div className="border-t border-[#E2DBD0] bg-slate-50 px-3 py-2 text-right text-xs">
                      <div className="font-mono-code font-bold">{formatInrFromPaise(totalPaise)}</div>
                      <div className="text-[10px] text-slate-500">{amountInWordsPaise(totalPaise)}</div>
                    </div>
                  </div>
                )}

                {/* Add Other Charge (C1) */}
                <div className="grid grid-cols-1 gap-2 rounded-lg border border-slate-200 bg-[#F9F7F3] p-3 sm:grid-cols-4 dark:border-slate-700 dark:bg-slate-800">
                  <input value={otherCode} onChange={(e) => setOtherCode(e.target.value.toUpperCase())} placeholder="Code" className="font-mono-code h-9 rounded border border-[#E2DBD0] bg-white px-2 text-xs" />
                  <input type="number" min={0} step="0.01" value={otherRupees} onChange={(e) => setOtherRupees(e.target.value)} placeholder="Amount (₹)" className="font-mono-code h-9 rounded border border-[#E2DBD0] bg-white px-2 text-xs" />
                  <input value={otherReason} onChange={(e) => setOtherReason(e.target.value)} placeholder="Reason (required)" className="h-9 rounded border border-[#E2DBD0] bg-white px-2 text-xs" />
                  <button type="button" onClick={() => void handleAddOtherCharge()} className="inline-flex h-9 items-center justify-center gap-1 rounded bg-[#0A1628] text-xs font-semibold text-white">
                    <Plus className="h-3 w-3" /> Add Charge
                  </button>
                </div>
              </div>
            )}

            {step === 4 && (
              <div className="space-y-4">
                <h2 className="text-sm font-semibold">5. Confirm Release</h2>
                <p className="text-xs text-slate-600">
                  Saving Gate Out locks the Release Order line, closes the visit &amp; slot placement, accrues IST storage, posts LIFT_ON, and queues EDI CODECO_OUT + Photo ZIP archive. Printing Gate Pass, EIR, and Charges Statement are always separate and optional.
                </p>

                {statusMsg && (
                  <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800">
                    <div className="flex items-center gap-2 font-semibold">
                      <CheckCircle2 className="h-4 w-4" />
                      {statusMsg}
                    </div>
                  </div>
                )}

                {released && (
                  <div className="flex flex-wrap gap-2">
                    {completedGatePassNo ? (
                      <a
                        href={`/api/docs/gatepass/${encodeURIComponent(completedGatePassNo)}`}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 rounded-lg border border-[#E2DBD0] bg-white px-3 py-1.5 text-xs font-medium text-[#0A1628] hover:border-[#E88B2A]"
                      >
                        <Printer className="h-3.5 w-3.5 text-[#E88B2A]" /> Gate Pass (PDF)
                      </a>
                    ) : (
                      <Link
                        href="/documents"
                        className="inline-flex items-center gap-1 rounded-lg border border-[#E2DBD0] bg-white px-3 py-1.5 text-xs font-medium text-[#0A1628] hover:border-[#E88B2A]"
                      >
                        <Printer className="h-3.5 w-3.5 text-[#E88B2A]" /> Gate Pass (Documents)
                      </Link>
                    )}
                    {completedEirNo ? (
                      <a
                        href={`/api/docs/eir/${encodeURIComponent(completedEirNo)}`}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 rounded-lg border border-[#E2DBD0] bg-white px-3 py-1.5 text-xs font-medium text-[#0A1628] hover:border-[#E88B2A]"
                      >
                        <Printer className="h-3.5 w-3.5 text-teal-600" /> EIR (PDF)
                      </a>
                    ) : (
                      <Link
                        href="/documents"
                        className="inline-flex items-center gap-1 rounded-lg border border-[#E2DBD0] bg-white px-3 py-1.5 text-xs font-medium text-[#0A1628] hover:border-[#E88B2A]"
                      >
                        <Printer className="h-3.5 w-3.5 text-teal-600" /> EIR (Documents)
                      </Link>
                    )}
                    {visitId && (
                      <a
                        href={`/api/docs/charges-statement/${visitId}`}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 rounded-lg border border-[#E2DBD0] bg-white px-3 py-1.5 text-xs font-medium text-[#0A1628] hover:border-[#E88B2A]"
                      >
                        <Printer className="h-3.5 w-3.5 text-amber-600" /> Charges Statement (PDF)
                      </a>
                    )}
                  </div>
                )}
              </div>
            )}

            <div className="mt-6 flex items-center justify-between border-t border-slate-100 pt-4 dark:border-slate-800">
              <button type="button" disabled={step === 0} onClick={() => setStep((s) => Math.max(0, s - 1))} className="rounded-lg border border-[#E2DBD0] bg-white px-4 py-2 text-xs font-medium disabled:opacity-40">
                Back
              </button>
              {step < STEPS.length - 1 ? (
                <button type="button" onClick={() => setStep((s) => s + 1)} className="rounded-lg bg-[#E88B2A] px-5 py-2 text-xs font-semibold text-[#0A1628]">
                  Continue →
                </button>
              ) : (
                <button type="button" disabled={!visitId} onClick={() => void handleRelease()} className="rounded-lg bg-[#E88B2A] px-5 py-2 text-xs font-semibold text-[#0A1628] disabled:opacity-40">
                  Complete Gate Out
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Sticky Release Summary */}
        <aside className="lg:col-span-4">
          <div className="sticky top-20 space-y-3 rounded-xl border border-[#E2DBD0] bg-white p-5 text-xs dark:border-slate-800 dark:bg-slate-900">
            <h2 className="border-b border-slate-100 pb-2 text-sm font-semibold dark:border-slate-800">
              Release Summary
            </h2>
            <dl className="space-y-2.5">
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500">Order</dt>
                <dd className="font-mono-code font-bold">{selectedRoEntry?.ro.number ?? '—'}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500">Container</dt>
                <dd className="font-mono-code font-bold">{selectedBox ? formatContainerNo(selectedBox.container_no) : '—'}</dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-slate-500">Grade / Status</dt>
                <dd className="flex items-center gap-1">
                  {selectedBox ? (
                    <>
                      <GradeChip grade={selectedBox.grade} />
                      <StatusChip status={selectedBox.status} />
                    </>
                  ) : '—'}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-slate-500">Slot</dt>
                <dd><LocationChip slotCode={selectedBox?.slot_code ?? null} tier={selectedBox?.tier ?? null} /></dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500">Truck</dt>
                <dd className="font-mono-code">{truckNo || '—'}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500">Statement Total</dt>
                <dd className="font-mono-code font-bold tabular-nums">{formatInrFromPaise(totalPaise)}</dd>
              </div>
            </dl>
          </div>
        </aside>
      </div>
    </div>
  );
}
