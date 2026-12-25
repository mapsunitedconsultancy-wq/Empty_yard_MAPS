'use client';

import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Download,
  FileText,
  Loader2,
  MapPin,
  Plus,
  Printer,
  SlidersHorizontal,
} from 'lucide-react';
import { useDepotSession } from '@/components/providers';
import { ErrorBanner, PageSkeleton } from '@/components/ui/enterprise-states';
import { LocationChip } from '@/components/ui/location-chip';
import { GradeChip, StatusChip } from '@/components/ui/status-chip';
import { ZipDownloadButton } from '@/components/ui/zip-download-button';
import {
  useContainerDetail,
  useDailyStock,
  useGateMasters,
  useLeasingAuthorities,
  usePreAdvices,
  useReleaseOrders,
  useSlotStack,
  useVisitCharges,
} from '@/lib/data';
import { APPOINTMENT_SLOTS } from '@/lib/domain/appointments';
import { formatIstDateTime, istDateKey } from '@/lib/domain/dates';
import { formatContainerNo, normalizeTruckNo } from '@/lib/domain/iso6346';
import {
  amountInWordsPaise,
  computeLineGstPaise,
  formatInrFromPaise,
  roundDivBigInt,
} from '@/lib/domain/money';
import { FIXED_PHOTO_ANGLES, normalizePhotoAngle } from '@/lib/domain/photo-angles';
import { drain, getSyncDb, syncSend, type OutboxRow } from '@/lib/sync';

const STEP_LABELS = [
  '1. Release Order',
  '2. Pick Container (FIFO)',
  '3. Checks & Slot',
  '4. 8-Angle Compare',
  '5. Release & Invoice',
] as const;

async function waitForOutboxResult(id: string, timeoutMs = 15_000): Promise<OutboxRow | null> {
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
    await new Promise((r) => setTimeout(r, 200));
  }
  return (await db.outbox.get(id)) ?? null;
}

function friendlyChargeLabel(code: string, tariffName?: string | null): string {
  const upper = code.toUpperCase();
  if (upper === 'LIFT_OFF') return 'Lift-Off LOLO (Gate In)';
  if (upper === 'LIFT_ON') return 'Lift-On LOLO (Gate Out)';
  if (upper === 'STORAGE') return 'Yard Storage (IST Days)';
  if (upper.includes('WASH') || upper.includes('CLEAN')) return 'Washing / Cleaning';
  if (upper.includes('MR') || upper.includes('REPAIR')) return 'M&R Repair Charges';
  if (upper.includes('PTI')) return 'Reefer PTI Charges';
  return tariffName ? `${code} · ${tariffName}` : code;
}

interface ReleasedSummary {
  visitId: string;
  containerNo: string;
  orderRef: string;
  releasedSlotCode: string | null;
  releasedTier: number | null;
  gatePassNo: string | null;
  eirNo: string | null;
  statementNo: string | null;
  truckNo: string;
  sealNo: string;
  appointmentSlot: string;
  timestampIso: string;
  paymentMode: string;
  paymentRef: string;
  billToLabel: string;
}

function GateOutContent() {
  const queryClient = useQueryClient();
  const searchParams = useSearchParams();
  const { activeDepotId } = useDepotSession();
  const roQuery = useReleaseOrders(activeDepotId);
  const paQuery = usePreAdvices(activeDepotId);
  const authQuery = useLeasingAuthorities(activeDepotId);
  const stockQuery = useDailyStock(activeDepotId);
  const slotsQuery = useSlotStack(activeDepotId);
  const mastersQuery = useGateMasters(activeDepotId);
  const appliedPaRef = useRef<string | null>(null);
  const [bookingSlot, setBookingSlot] = useState(false);

  const [step, setStep] = useState(1);
  const [roLineId, setRoLineId] = useState('');
  const [authId, setAuthId] = useState('');
  const [visitId, setVisitId] = useState('');
  const [partyId, setPartyId] = useState('');
  const [truckNo, setTruckNo] = useState('');
  const [driverName, setDriverName] = useState('');
  const [driverMobile, setDriverMobile] = useState('');
  const [transporterId, setTransporterId] = useState('');
  const [sealNo, setSealNo] = useState('');
  const [appointmentSlot, setAppointmentSlot] = useState<string>(APPOINTMENT_SLOTS[2]);
  const [compareSwipePct, setCompareSwipePct] = useState(50);
  const [chargesExpanded, setChargesExpanded] = useState(true);
  const [paymentMode, setPaymentMode] = useState<'line' | 'upi' | 'cash' | 'card'>('line');
  const [paymentRef, setPaymentRef] = useState('');

  // C1 Other Charge form
  const [otherCode, setOtherCode] = useState('WASHING');
  const [otherRupees, setOtherRupees] = useState('');
  const [otherReason, setOtherReason] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noteMsg, setNoteMsg] = useState<string | null>(null);
  const [released, setReleased] = useState<ReleasedSummary | null>(null);

  const activeVisitId = released?.visitId ?? (visitId || null);
  const chargesQuery = useVisitCharges(activeVisitId);

  const orders = useMemo(() => roQuery.data ?? [], [roQuery.data]);
  const openRoLines = useMemo(
    () =>
      orders
        .filter((r) => r.status === 'open' || r.status === 'partial' || r.status === 'expired')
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
  const selectedAuth = openAuths.find((a) => a.id === authId) ?? null;

  const todayIst = istDateKey(new Date());
  const isRoExpired = Boolean(
    selectedRoEntry &&
      (selectedRoEntry.ro.status === 'cancelled' ||
        selectedRoEntry.ro.status === 'expired' ||
        selectedRoEntry.ro.valid_till < todayIst)
  );
  const balanceLeft = selectedRoEntry
    ? selectedRoEntry.line.qty - selectedRoEntry.line.issued
    : selectedAuth
      ? selectedAuth.qty - selectedAuth.used
      : null;

  const stock = useMemo(() => stockQuery.data ?? [], [stockQuery.data]);
  const slots = useMemo(() => slotsQuery.data ?? [], [slotsQuery.data]);

  // True FIFO Pick List: oldest Gate-In first, RO-compatible size/grade flagged, real tiersAbove from slot_stack
  const pickList = useMemo(() => {
    const slotByCode = new Map(slots.map((s) => [s.code, s]));
    const reqSize = selectedRoEntry ? Number(selectedRoEntry.line.size_type) : null;
    const reqGrade = selectedRoEntry?.line.grade;

    return stock
      .filter((b) => b.status === 'Available' || b.status === 'Allocated')
      .map((b) => {
        const slot = b.slot_code ? slotByCode.get(b.slot_code) : undefined;
        const tiersAbove =
          slot && b.tier !== null
            ? slot.tiers.filter((t) => t.tier > b.tier!).length
            : 0;
        const sizeMatch = !reqSize || b.size_ft === reqSize;
        const gradeMatch =
          !reqGrade || reqGrade === 'ANY' || (b.grade ?? '') === reqGrade;
        const lineMatch =
          !selectedRoEntry || b.owner_party_id === selectedRoEntry.ro.line_id;
        return {
          box: b,
          tiersAbove,
          sizeMatch,
          gradeMatch,
          lineMatch,
          compatible: sizeMatch && gradeMatch && lineMatch,
          pickStatus:
            tiersAbove === 0 ? 'Free to pick' : `Blocked (${tiersAbove} above)`,
        };
      })
      .sort((a, b) => {
        if (a.compatible !== b.compatible) return a.compatible ? -1 : 1;
        if ((a.box.status === 'Allocated') !== (b.box.status === 'Allocated')) {
          return a.box.status === 'Allocated' ? -1 : 1;
        }
        return new Date(a.box.in_at).getTime() - new Date(b.box.in_at).getTime();
      });
  }, [stock, slots, selectedRoEntry]);

  const selectedCand = pickList.find((c) => c.box.visit_id === visitId) ?? null;
  const selectedBox =
    selectedCand?.box ?? stock.find((b) => b.visit_id === visitId) ?? null;

  // Prefill from ?preadvice=<id> (AI Studio Pre-Advice -> Gate-Out Process flow)
  useEffect(() => {
    const paId = searchParams.get('preadvice');
    if (!paId || appliedPaRef.current === paId || !paQuery.data) return;
    const pa = paQuery.data.find((p) => p.id === paId);
    if (!pa) return;
    appliedPaRef.current = paId;
    if (pa.truck_no) setTruckNo(pa.truck_no);
    if (pa.driver_name) setDriverName(pa.driver_name);
    if (pa.driver_mobile) setDriverMobile(pa.driver_mobile);
    if (pa.slot_window && (APPOINTMENT_SLOTS as readonly string[]).includes(pa.slot_window)) {
      setAppointmentSlot(pa.slot_window);
    }
    if (pa.release_order_id && openRoLines.length > 0) {
      const hit = openRoLines.find((e) => e.ro.id === pa.release_order_id);
      if (hit) setRoLineId(hit.line.id);
    }
    if (pa.container_no) {
      const box = stock.find((b) => b.container_no === pa.container_no);
      if (box) setVisitId(box.visit_id);
    }
    setNoteMsg(
      `Loaded Gate-Out appointment for ${pa.truck_no || pa.container_no || 'truck'}${pa.slot_window ? ` (${pa.slot_window})` : ''}.`
    );
  }, [searchParams, paQuery.data, openRoLines, stock]);

  async function handleBookSlot() {
    if (!activeDepotId || bookingSlot) return;
    setErrorMsg(null);
    setNoteMsg(null);
    if (!truckNo.trim()) {
      setErrorMsg('Enter Truck No. before booking a 30-min slot.');
      return;
    }
    if (!selectedRoEntry && !selectedBox) {
      setErrorMsg('Select a Release Order or container before booking a slot.');
      return;
    }
    setBookingSlot(true);
    try {
      const cmdId = await syncSend(
        'preadvice.create',
        {
          kind: 'pickup',
          container_no: selectedBox?.container_no ?? null,
          truck_no: normalizeTruckNo(truckNo),
          driver_name: driverName.trim() || null,
          driver_mobile: driverMobile.trim() || null,
          release_order_id: selectedRoEntry?.ro.id ?? null,
          line_id: selectedRoEntry?.ro.line_id ?? selectedBox?.owner_party_id ?? null,
          party_id: selectedRoEntry?.ro.exporter_id ?? null,
          return_ref: selectedRoEntry?.ro.number ?? null,
          slot_window: appointmentSlot,
        },
        { depotId: activeDepotId }
      );
      void drain();
      const res = await waitForOutboxResult(cmdId, 10_000);
      if (res?.state === 'needs_attention' || res?.state === 'rejected') {
        setErrorMsg(res.last_error ?? 'Could not book appointment slot.');
        return;
      }
      setNoteMsg(
        `30-min slot booked: ${normalizeTruckNo(truckNo)} at ${appointmentSlot}${selectedRoEntry ? ` (${selectedRoEntry.ro.number})` : ''}.`
      );
      void queryClient.invalidateQueries({ queryKey: ['pre-advices', activeDepotId] });
    } finally {
      setBookingSlot(false);
    }
  }

  // Load real signed Gate-In photos for Step 4 (8-Angle Compare)
  const containerDetailQuery = useContainerDetail(
    activeDepotId,
    selectedBox?.container_no ?? ''
  );
  const realPhotos = containerDetailQuery.data?.photos ?? [];

  const transporters = (mastersQuery.data?.parties ?? []).filter((p) => p.kind === 'transporter');
  const billingParties = (mastersQuery.data?.parties ?? []).filter((p) => p.kind !== 'transporter');

  // Live Lift-on LOLO Tariff Preview from Postgres
  const liftOnPreview = useMemo(() => {
    const rates = mastersQuery.data?.liftOnRates ?? [];
    if (rates.length === 0 || !selectedBox) return null;
    const sizeKey = String(selectedBox.size_ft ?? 20);
    const match =
      rates.find(
        (r) =>
          (r.size_type === sizeKey || r.size_type === selectedBox.iso_code) &&
          r.tariff_party_id &&
          r.tariff_party_id === selectedBox.owner_party_id
      ) ??
      rates.find((r) => r.size_type === sizeKey && !r.tariff_party_id) ??
      rates.find((r) => r.size_type === 'ALL' || r.size_type === '*') ??
      rates[0];
    if (!match) return null;
    const gst = computeLineGstPaise(BigInt(match.rate_paise), match.gst_pct, true);
    return {
      tariffName: match.tariff_name,
      sac: match.sac,
      gstPct: match.gst_pct,
      billTo: match.bill_to,
      basePaise: BigInt(match.rate_paise),
      gstPaise: gst.gstPaise,
      totalPaise: gst.totalPaise,
    };
  }, [mastersQuery.data?.liftOnRates, selectedBox]);

  // All accrued charges from Postgres v_visit_charges
  const chargeRows = useMemo(() => chargesQuery.data ?? [], [chargesQuery.data]);
  const hasLiftOnLine = chargeRows.some(
    (r) => String(r.charge_code ?? '').toUpperCase() === 'LIFT_ON'
  );

  const totals = useMemo(() => {
    let taxable = 0n;
    let gst = 0n;
    const byBillTo = new Map<string, bigint>();
    for (const r of chargeRows) {
      const tax = BigInt(Math.round(Number(r.taxable_paise ?? 0)));
      const g = BigInt(Math.round(Number(r.gst_paise ?? 0)));
      const tot = BigInt(Math.round(Number(r.total_paise ?? tax + g)));
      taxable += tax;
      gst += g;
      const key = String(r.bill_to_name ?? r.bill_to ?? 'line').toUpperCase();
      byBillTo.set(key, (byBillTo.get(key) ?? 0n) + tot);
    }
    const raw = taxable + gst;
    const grand = roundDivBigInt(raw, 100n) * 100n;
    const roundOff = grand - raw;

    // Preview estimated grand total including Lift-On before Gate Out commits
    let estTaxable = taxable;
    let estGst = gst;
    if (!released && !hasLiftOnLine && liftOnPreview) {
      estTaxable += liftOnPreview.basePaise;
      estGst += liftOnPreview.gstPaise;
    }
    const estGrand = roundDivBigInt(estTaxable + estGst, 100n) * 100n;

    return { taxable, gst, roundOff, grand, estGrand, byBillTo };
  }, [chargeRows, released, hasLiftOnLine, liftOnPreview]);

  const checks = [
    {
      label: selectedRoEntry
        ? `Release Order validity (valid till ${selectedRoEntry.ro.valid_till})`
        : selectedAuth
          ? `Leasing Authority (${selectedAuth.number})`
          : 'Release Order / Authority selected (optional)',
      ok: !isRoExpired,
    },
    {
      label:
        balanceLeft !== null
          ? `Quantity balance left (${balanceLeft} remaining)`
          : 'Balance check not restricted',
      ok: balanceLeft === null || balanceLeft > 0,
    },
    {
      label: 'Container selected & Available/Allocated (not on hold)',
      ok: Boolean(
        selectedBox &&
          (selectedBox.status === 'Available' || selectedBox.status === 'Allocated')
      ),
    },
    {
      label: selectedCand
        ? `Stack clearance (${selectedCand.pickStatus})`
        : 'Stack clearance',
      ok: !selectedCand || selectedCand.tiersAbove === 0,
    },
    {
      label: `Truck number entered (${truckNo || 'missing'})`,
      ok: Boolean(truckNo.trim()),
    },
    {
      label: `Appointment window selected (${appointmentSlot})`,
      ok: Boolean(appointmentSlot),
    },
  ];

  async function handleAddOtherCharge() {
    if (!activeDepotId || !visitId || !otherReason.trim() || !Number(otherRupees)) return;
    setErrorMsg(null);
    const cmdId = await syncSend(
      'charge.add_other',
      {
        visit_id: visitId,
        charge_code: otherCode.trim().toUpperCase(),
        qty: 1,
        rate_paise: Math.round(Number(otherRupees) * 100),
        bill_to: 'party',
        bill_to_party_id: partyId || null,
        reason: otherReason.trim(),
      },
      { depotId: activeDepotId }
    );
    void drain();
    await waitForOutboxResult(cmdId, 8_000);
    await queryClient.invalidateQueries({ queryKey: ['visit-charges', visitId] });
    setOtherRupees('');
    setOtherReason('');
    setNoteMsg('Extra charge added to this container visit invoice.');
  }

  async function handleRelease() {
    if (!activeDepotId || !visitId || !selectedBox || submitting) return;
    setErrorMsg(null);
    setNoteMsg(null);

    if (isRoExpired) {
      setErrorMsg('Cannot release: Release Order has expired.');
      return;
    }
    if (selectedCand && selectedCand.tiersAbove > 0) {
      setErrorMsg(
        `Cannot release: ${selectedCand.tiersAbove} container(s) sit above ${selectedBox.slot_code}-${selectedBox.tier}. Shift them first.`
      );
      return;
    }

    setSubmitting(true);
    try {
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
          gate: 'Gate 2 (Out)',
          lane: appointmentSlot,
        },
        { depotId: activeDepotId }
      );
      void drain();

      const outRow = await waitForOutboxResult(outCmdId, 15_000);
      if (outRow?.state === 'needs_attention' || outRow?.state === 'rejected') {
        setErrorMsg(outRow.last_error ?? 'Gate Out was rejected by the server.');
        return;
      }

      const gpNo =
        outRow?.state === 'applied' && typeof outRow.result?.gate_pass_no === 'string'
          ? outRow.result.gate_pass_no
          : null;
      const eirNo =
        outRow?.state === 'applied' && typeof outRow.result?.eir_no === 'string'
          ? outRow.result.eir_no
          : null;

      // Immediately issue the official Charges Statement / Invoice (CS-YYMM-XXXX)
      let statementNo: string | null = null;
      if (outRow?.state === 'applied') {
        const csCmdId = await syncSend(
          'docs.charges_statement',
          { visit_id: visitId },
          { depotId: activeDepotId, dependsOn: [outCmdId] }
        );
        void drain();
        const csRow = await waitForOutboxResult(csCmdId, 10_000);
        if (csRow?.state === 'applied' && typeof csRow.result?.number === 'string') {
          statementNo = csRow.result.number;
        }
      }

      const billPartyName =
        billingParties.find((p) => p.id === partyId)?.name ??
        selectedBox.owner_name ??
        'Line / Party';

      setReleased({
        visitId,
        containerNo: selectedBox.container_no,
        orderRef: selectedRoEntry?.ro.number ?? selectedAuth?.number ?? 'Direct Release',
        releasedSlotCode: selectedBox.slot_code,
        releasedTier: selectedBox.tier,
        gatePassNo: gpNo,
        eirNo,
        statementNo,
        truckNo: normalizeTruckNo(truckNo),
        sealNo: sealNo.trim() || '—',
        appointmentSlot,
        timestampIso: new Date().toISOString(),
        paymentMode: paymentMode === 'line' ? 'Monthly Line Bill' : paymentMode.toUpperCase(),
        paymentRef: paymentRef.trim(),
        billToLabel: billPartyName,
      });

      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['visit-charges', visitId] }),
        queryClient.invalidateQueries({ queryKey: ['daily-stock', activeDepotId] }),
        queryClient.invalidateQueries({ queryKey: ['slot-stack', activeDepotId] }),
        queryClient.invalidateQueries({ queryKey: ['release-orders', activeDepotId] }),
      ]);
    } finally {
      setSubmitting(false);
    }
  }

  function handleNextTruck() {
    setReleased(null);
    setStep(1);
    setVisitId('');
    setRoLineId('');
    setAuthId('');
    setTruckNo('');
    setDriverName('');
    setDriverMobile('');
    setSealNo('');
    setPaymentMode('line');
    setPaymentRef('');
    setErrorMsg(null);
    setNoteMsg(null);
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
          Release empties against Release Orders or Leasing Authorities · Separate Gate Pass, EIR-Out &amp; full Charges Statement / Invoice (CS-) at completion
        </p>
      </div>

      {errorMsg && (
        <div className="flex items-start gap-2 rounded-xl border border-red-300 bg-red-50 p-3 text-xs text-red-800 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
          <span>{errorMsg}</span>
        </div>
      )}

      {noteMsg && !released && (
        <div className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{noteMsg}</span>
        </div>
      )}

      {/* DEDICATED AI STUDIO GATE-OUT COMPLETE & FINALIZED CHARGES INVOICE */}
      {released ? (
        <div className="space-y-5 rounded-xl border border-emerald-300 bg-white p-6 dark:border-emerald-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-center gap-3 text-emerald-700 dark:text-emerald-400">
              <CheckCircle2 className="h-9 w-9 shrink-0" />
              <div>
                <h2 className="font-display text-xl font-bold">
                  Gate-Out Released · {released.eirNo ?? 'Issued'}
                </h2>
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  <strong className="font-mono-code">{formatContainerNo(released.containerNo)}</strong>{' '}
                  released against <strong>{released.orderRef}</strong> · Yard slot freed · CODECO gate-out &amp; Photo ZIP queued
                </p>
              </div>
            </div>
            <LocationChip slotCode={released.releasedSlotCode} tier={released.releasedTier} size="lg" />
          </div>

          {/* Document Action Bar */}
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-[#F9F7F3] p-3 dark:border-slate-700 dark:bg-slate-800/60">
            <a
              href={`/api/docs/charges-statement/${encodeURIComponent(released.visitId)}?download=1`}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#E88B2A] px-4 py-2 text-xs font-bold text-[#0A1628] hover:opacity-95"
            >
              <Download className="h-3.5 w-3.5" /> Download Charges Invoice (PDF)
            </a>
            <a
              href={`/api/docs/charges-statement/${encodeURIComponent(released.visitId)}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E88B2A] bg-white px-3.5 py-2 text-xs font-semibold text-[#0A1628] hover:bg-amber-50 dark:bg-slate-900 dark:text-white"
            >
              <Printer className="h-3.5 w-3.5 text-[#E88B2A]" /> Print Charges Invoice
            </a>
            {released.gatePassNo && (
              <>
                <a
                  href={`/api/docs/gatepass/${encodeURIComponent(released.gatePassNo)}?download=1`}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#0A1628] px-3.5 py-2 text-xs font-semibold text-white hover:opacity-95"
                >
                  <Download className="h-3.5 w-3.5" /> Download Gate Pass
                </a>
                <a
                  href={`/api/docs/gatepass/${encodeURIComponent(released.gatePassNo)}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-[#0A1628] hover:border-[#E88B2A] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                >
                  <FileText className="h-3.5 w-3.5 text-[#E88B2A]" /> Print Gate Pass
                </a>
              </>
            )}
            {released.eirNo && (
              <>
                <a
                  href={`/api/docs/eir/${encodeURIComponent(released.eirNo)}?download=1`}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-[#0A1628] hover:border-[#E88B2A] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                >
                  <Download className="h-3.5 w-3.5 text-teal-600" /> Download EIR-Out
                </a>
              </>
            )}
            <ZipDownloadButton
              url={`/api/docs/container-bundle/${encodeURIComponent(released.visitId)}`}
              fallbackFilename={`${released.containerNo}_reports_and_photos.zip`}
              label="Download All ZIP (3 PDFs + Photos)"
              onError={(msg) => setErrorMsg(msg)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-[#0A1628] hover:border-[#E88B2A] disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            />
            <button
              type="button"
              onClick={handleNextTruck}
              className="ml-auto rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900"
            >
              Next Truck
            </button>
          </div>

          {/* FINAL ITEMIZED CHARGES INVOICE DISPLAYED DIRECTLY ON SCREEN */}
          <div className="overflow-hidden rounded-xl border-2 border-[#0A1628]/15 bg-white dark:border-slate-700 dark:bg-slate-900">
            <div className="flex flex-wrap items-center justify-between gap-2 bg-[#0A1628] px-4 py-3 text-white">
              <div>
                <div className="text-[10px] font-bold uppercase tracking-wider text-[#E88B2A]">
                  Final Container Charges Invoice / Statement
                </div>
                <div className="font-display text-base font-bold">
                  {released.statementNo ?? `CS-DRAFT-${released.visitId.slice(0, 6).toUpperCase()}`} ·{' '}
                  {formatContainerNo(released.containerNo)}
                </div>
              </div>
              <div className="text-right text-[11px] text-slate-300">
                <div>Issued: {formatIstDateTime(released.timestampIso)} IST</div>
                <div>Bill To: {released.billToLabel} · {released.paymentMode}</div>
              </div>
            </div>

            {chargesQuery.isLoading ? (
              <div className="flex items-center justify-center gap-2 p-6 text-xs text-slate-500">
                <Loader2 className="h-4 w-4 animate-spin text-[#E88B2A]" />
                Loading finalized charges from database…
              </div>
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-800">
                      <tr>
                        <th className="px-3 py-2 font-semibold">#</th>
                        <th className="px-3 py-2 font-semibold">Charge Head (Washing / M&amp;R / Storage / LOLO)</th>
                        <th className="px-3 py-2 font-semibold">SAC</th>
                        <th className="px-3 py-2 text-right font-semibold">Qty</th>
                        <th className="px-3 py-2 text-right font-semibold">Rate</th>
                        <th className="px-3 py-2 text-right font-semibold">Taxable</th>
                        <th className="px-3 py-2 text-right font-semibold">GST</th>
                        <th className="px-3 py-2 text-right font-semibold">Line Total</th>
                        <th className="px-3 py-2 text-right font-semibold">Bill To</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {chargeRows.length === 0 ? (
                        <tr>
                          <td colSpan={9} className="px-3 py-5 text-center text-slate-400">
                            No billable charges recorded for this container visit.
                          </td>
                        </tr>
                      ) : (
                        chargeRows.map((row, idx) => (
                          <tr key={String(row.charge_id ?? idx)}>
                            <td className="font-mono-code px-3 py-2">{idx + 1}</td>
                            <td className="px-3 py-2">
                              <div className="font-semibold text-[#0A1628] dark:text-slate-100">
                                {friendlyChargeLabel(
                                  String(row.charge_code ?? '—'),
                                  row.tariff_name as string | null
                                )}
                              </div>
                              {row.tariff_name ? (
                                <div className="text-[10px] text-slate-500">
                                  {String(row.tariff_name)}
                                </div>
                              ) : null}
                            </td>
                            <td className="font-mono-code px-3 py-2">{String(row.sac ?? '996719')}</td>
                            <td className="font-mono-code px-3 py-2 text-right tabular-nums">{String(row.qty ?? 1)}</td>
                            <td className="font-mono-code px-3 py-2 text-right tabular-nums">
                              {formatInrFromPaise(Number(row.rate_paise ?? 0))}
                            </td>
                            <td className="font-mono-code px-3 py-2 text-right tabular-nums">
                              {formatInrFromPaise(Number(row.taxable_paise ?? 0))}
                            </td>
                            <td className="font-mono-code px-3 py-2 text-right tabular-nums">
                              {formatInrFromPaise(Number(row.gst_paise ?? 0))}
                            </td>
                            <td className="font-mono-code px-3 py-2 text-right font-bold tabular-nums">
                              {formatInrFromPaise(Number(row.total_paise ?? 0))}
                            </td>
                            <td className="px-3 py-2 text-right text-[11px]">
                              {String(row.bill_to_name ?? row.bill_to ?? '—')}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>

                {/* Totals Footer */}
                <div className="grid grid-cols-1 gap-4 border-t border-slate-200 bg-[#F9F7F3] p-4 sm:grid-cols-2 dark:border-slate-700 dark:bg-slate-800/60">
                  <div className="space-y-2 text-xs">
                    {totals.byBillTo.size > 0 && (
                      <div>
                        <div className="mb-1 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                          Subtotal by Bill-To Party
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {Array.from(totals.byBillTo.entries()).map(([party, amt]) => (
                            <span
                              key={party}
                              className="rounded border border-slate-200 bg-white px-2 py-1 font-mono-code text-[11px] dark:border-slate-700 dark:bg-slate-900"
                            >
                              <strong>{party}:</strong> {formatInrFromPaise(amt)}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                    <div className="rounded-lg border border-[#E88B2A]/40 bg-amber-50/70 p-2.5 dark:bg-amber-950/30">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-[#B5630F] dark:text-[#E88B2A]">
                        Total Amount in Words
                      </div>
                      <div className="mt-0.5 text-xs font-semibold text-[#0A1628] dark:text-slate-100">
                        {amountInWordsPaise(totals.grand)}
                      </div>
                    </div>
                  </div>

                  <div className="space-y-1.5 rounded-lg border border-slate-200 bg-white p-3 text-xs dark:border-slate-700 dark:bg-slate-900">
                    <div className="flex justify-between">
                      <span className="text-slate-500">Taxable Subtotal</span>
                      <span className="font-mono-code tabular-nums">{formatInrFromPaise(totals.taxable)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Total GST (CGST+SGST / IGST)</span>
                      <span className="font-mono-code tabular-nums">{formatInrFromPaise(totals.gst)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Round-off</span>
                      <span className="font-mono-code tabular-nums">{formatInrFromPaise(totals.roundOff)}</span>
                    </div>
                    <div className="flex justify-between border-t border-[#0A1628] pt-2 text-base font-bold text-[#0A1628] dark:border-slate-500 dark:text-[#E88B2A]">
                      <span>Total Amount</span>
                      <span className="font-mono-code tabular-nums">{formatInrFromPaise(totals.grand)}</span>
                    </div>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      ) : (
        /* MAIN 5-STEP AI STUDIO GATE-OUT FLOW */
        <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-8">
            {/* Single-line 5-step pill stepper */}
            <div className="flex flex-nowrap gap-1.5 overflow-x-auto rounded-xl border border-[#E2DBD0] bg-white p-2 text-xs dark:border-slate-800 dark:bg-slate-900">
              {STEP_LABELS.map((lbl, idx) => (
                <button
                  key={lbl}
                  type="button"
                  onClick={() => setStep(idx + 1)}
                  className={`flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1.5 font-medium ${
                    step === idx + 1
                      ? 'bg-[#0A1628] text-white ring-2 ring-[#E88B2A]/60'
                      : idx + 1 < step
                        ? 'border border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300'
                        : 'border border-[#E2DBD0] text-slate-600 hover:bg-slate-100 dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-800'
                  }`}
                >
                  {idx + 1 < step && <Check className="h-3 w-3" />}
                  <span>{lbl}</span>
                </button>
              ))}
            </div>

            <div className="space-y-4 rounded-xl border border-[#E2DBD0] bg-white p-5 text-xs dark:border-slate-800 dark:bg-slate-900">
              {/* STEP 1 — Release Order / Authority */}
              {step === 1 && (
                <>
                  <h2 className="text-base font-semibold">1. Select Release Order / Booking / Authority</h2>
                  <div className="space-y-3">
                    <div>
                      <label className="mb-1 block text-slate-500">Release Order Line</label>
                      <select
                        value={roLineId}
                        onChange={(e) => {
                          setRoLineId(e.target.value);
                          if (e.target.value) setAuthId('');
                        }}
                        className="h-11 w-full rounded-lg border border-slate-300 bg-white px-3 dark:border-slate-700 dark:bg-slate-800"
                      >
                        <option value="">Select Release Order line (optional)</option>
                        {openRoLines.map(({ ro, line }) => {
                          const expired = ro.valid_till < todayIst || ro.status === 'expired';
                          return (
                            <option key={line.id} value={line.id}>
                              {ro.number} · Booking {ro.booking_no || '—'} · {ro.line?.short_name ?? ro.line?.name} · {line.size_type}&apos; Grade {line.grade} ({line.issued}/{line.qty} out){expired ? ' [EXPIRED]' : ''}
                            </option>
                          );
                        })}
                      </select>
                    </div>

                    <div>
                      <label className="mb-1 block text-slate-500">Or Leasing Authority (Off-hire / On-hire)</label>
                      <select
                        value={authId}
                        onChange={(e) => {
                          setAuthId(e.target.value);
                          if (e.target.value) setRoLineId('');
                        }}
                        className="h-11 w-full rounded-lg border border-slate-300 bg-white px-3 dark:border-slate-700 dark:bg-slate-800"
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
                      <>
                        <div
                          className={`flex items-center justify-between rounded-lg border p-3 font-semibold ${
                            isRoExpired
                              ? 'border-red-300 bg-red-50 text-red-800'
                              : 'border-emerald-200 bg-emerald-50 text-emerald-800'
                          }`}
                        >
                          <span className="inline-flex items-center gap-2">
                            <Clock className="h-4 w-4" />
                            {isRoExpired
                              ? `Release blocked — expired (${selectedRoEntry.ro.valid_till})`
                              : `Valid till ${selectedRoEntry.ro.valid_till}`}
                          </span>
                          <span className="font-mono-code text-[11px]">
                            {selectedRoEntry.ro.booking_no || selectedRoEntry.ro.number}
                          </span>
                        </div>
                        <div className="grid grid-cols-2 gap-3 rounded-lg bg-slate-50 p-3 sm:grid-cols-4 dark:bg-slate-800">
                          <div>
                            <span className="text-slate-500">Line:</span>{' '}
                            <strong>{selectedRoEntry.ro.line?.short_name ?? selectedRoEntry.ro.line?.name ?? '—'}</strong>
                          </div>
                          <div>
                            <span className="text-slate-500">Type / Grade:</span>{' '}
                            <strong>{selectedRoEntry.line.size_type}&apos; Grade {selectedRoEntry.line.grade}</strong>
                          </div>
                          <div>
                            <span className="text-slate-500">Balance:</span>{' '}
                            <strong className="font-mono-code">{balanceLeft}</strong>
                          </div>
                          <div>
                            <span className="text-slate-500">Exporter:</span>{' '}
                            <strong>{selectedRoEntry.ro.exporter?.short_name ?? selectedRoEntry.ro.exporter?.name ?? '—'}</strong>
                          </div>
                        </div>
                      </>
                    )}
                  </div>
                  <div className="flex justify-end pt-2">
                    <button
                      type="button"
                      disabled={isRoExpired}
                      onClick={() => setStep(2)}
                      className="rounded-lg bg-[#E88B2A] px-4 py-2 font-semibold text-[#0A1628] disabled:opacity-45"
                    >
                      Pick Container →
                    </button>
                  </div>
                </>
              )}

              {/* STEP 2 — Pick Container (True FIFO) */}
              {step === 2 && (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-base font-semibold">
                      2. Pick Container (True FIFO · Oldest Gate-In First)
                    </h2>
                    <span className="text-[11px] text-slate-500">{pickList.length} eligible containers</span>
                  </div>
                  <div className="max-h-96 space-y-2 overflow-y-auto pr-1">
                    {pickList.length === 0 ? (
                      <div className="rounded-lg border border-dashed border-slate-300 p-6 text-center text-slate-500">
                        No Available or Allocated containers in yard right now.
                      </div>
                    ) : (
                      pickList.slice(0, 40).map((cand) => {
                        const c = cand.box;
                        const active = c.visit_id === visitId;
                        return (
                          <div
                            key={c.visit_id}
                            role="button"
                            tabIndex={0}
                            onClick={() => setVisitId(c.visit_id)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                setVisitId(c.visit_id);
                              }
                            }}
                            className={`flex cursor-pointer items-center justify-between gap-3 rounded-lg border p-3 ${
                              active
                                ? 'border-[#E88B2A] bg-amber-50/50 dark:bg-amber-950/25'
                                : 'border-slate-200 hover:border-slate-400 dark:border-slate-700'
                            }`}
                          >
                            <div>
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-mono-code text-sm font-bold">
                                  {formatContainerNo(c.container_no)}
                                </span>
                                {c.status === 'Allocated' && (
                                  <span className="rounded bg-teal-100 px-1.5 py-0.5 text-[10px] font-semibold text-teal-800">
                                    Allocated
                                  </span>
                                )}
                                {cand.compatible && selectedRoEntry && (
                                  <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800">
                                    Matches RO
                                  </span>
                                )}
                              </div>
                              <div className="mt-0.5 text-slate-500">
                                {c.size_ft ?? 20}&apos; · Grade {c.grade ?? '—'} · Gate-In{' '}
                                {formatIstDateTime(c.in_at).slice(0, 10)} ({c.dwell_days_ist}d dwell) ·{' '}
                                <span
                                  className={
                                    cand.tiersAbove === 0
                                      ? 'font-semibold text-emerald-700'
                                      : 'font-semibold text-amber-700'
                                  }
                                >
                                  {cand.pickStatus}
                                </span>
                              </div>
                            </div>
                            <div
                              className="flex items-center gap-1.5"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <LocationChip slotCode={c.slot_code} tier={c.tier} />
                              {c.slot_code && (
                                <Link
                                  href={`/map?locate=${encodeURIComponent(c.slot_code)}`}
                                  title="Locate on Yard Map"
                                  className="rounded border border-slate-200 bg-white p-1 hover:border-[#E88B2A] dark:border-slate-700 dark:bg-slate-900"
                                >
                                  <MapPin className="h-3 w-3 text-[#E88B2A]" />
                                </Link>
                              )}
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>

                  {selectedBox &&
                    (selectedBox.photo_status === 'pending' ||
                      selectedBox.photo_status === 'partial') && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-amber-900">
                        <span className="flex items-center gap-2">
                          <AlertTriangle className="h-4 w-4 text-amber-600" />
                          Photos still pending from Quick Survey. Gate Out is{' '}
                          <strong>NOT blocked</strong>.
                        </span>
                        <Link
                          href="/surveyor"
                          className="rounded border border-amber-400 bg-white px-2.5 py-1 text-[11px] font-semibold"
                        >
                          Add now
                        </Link>
                      </div>
                    )}

                  <div className="flex justify-between pt-2">
                    <button
                      type="button"
                      onClick={() => setStep(1)}
                      className="rounded-lg border border-slate-300 px-3 py-2 dark:border-slate-700"
                    >
                      ← Back
                    </button>
                    <button
                      type="button"
                      disabled={!visitId}
                      onClick={() => setStep(3)}
                      className="rounded-lg bg-[#E88B2A] px-4 py-2 font-semibold text-[#0A1628] disabled:opacity-45"
                    >
                      Run Checks →
                    </button>
                  </div>
                </>
              )}

              {/* STEP 3 — Checks & 30-Min Slot */}
              {step === 3 && (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-base font-semibold">
                      3. Gate-Out Checks &amp; 30-Min Truck Appointment Slot
                    </h2>
                    {selectedBox && (
                      <div className="flex items-center gap-2">
                        <span className="font-mono-code font-bold">
                          {formatContainerNo(selectedBox.container_no)}
                        </span>
                        <LocationChip slotCode={selectedBox.slot_code} tier={selectedBox.tier} />
                        <button
                          type="button"
                          onClick={() => setStep(2)}
                          className="rounded border border-slate-300 px-2 py-1 text-[11px] font-semibold hover:border-[#E88B2A]"
                        >
                          Change box
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="space-y-2">
                    {checks.map((ck) => (
                      <div
                        key={ck.label}
                        className="flex items-center justify-between rounded-lg border border-slate-200 p-2.5 dark:border-slate-700"
                      >
                        <span>{ck.label}</span>
                        {ck.ok ? (
                          <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                        ) : (
                          <AlertTriangle className="h-4 w-4 text-red-600" />
                        )}
                      </div>
                    ))}
                  </div>

                  <div className="grid grid-cols-1 gap-3 pt-2 sm:grid-cols-3">
                    <div>
                      <label className="mb-1 block text-slate-500">Truck No. *</label>
                      <input
                        value={truckNo}
                        onChange={(e) => setTruckNo(e.target.value.toUpperCase())}
                        placeholder="GJ-12-BV-9104"
                        className="font-mono-code h-10 w-full rounded-lg border border-slate-300 bg-transparent px-3 dark:border-slate-700"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-slate-500">Export Seal Issued</label>
                      <input
                        value={sealNo}
                        onChange={(e) => setSealNo(e.target.value)}
                        placeholder="MSC-GDM-..."
                        className="font-mono-code h-10 w-full rounded-lg border border-slate-300 bg-transparent px-3 dark:border-slate-700"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-slate-500">30-Min Gate Slot</label>
                      <div className="flex gap-1.5">
                        <select
                          value={appointmentSlot}
                          onChange={(e) => setAppointmentSlot(e.target.value)}
                          className="font-mono-code h-10 flex-1 rounded-lg border border-slate-300 bg-white px-2.5 dark:border-slate-700 dark:bg-slate-800"
                        >
                          {APPOINTMENT_SLOTS.map((sl) => (
                            <option key={sl} value={sl}>
                              {sl}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          disabled={bookingSlot}
                          onClick={() => void handleBookSlot()}
                          className="shrink-0 rounded-lg bg-[#0A1628] px-2.5 text-[11px] font-semibold text-white hover:opacity-90 disabled:opacity-50"
                        >
                          {bookingSlot ? '…' : 'Book Slot'}
                        </button>
                      </div>
                    </div>
                    <div>
                      <label className="mb-1 block text-slate-500">Driver Name</label>
                      <input
                        value={driverName}
                        onChange={(e) => setDriverName(e.target.value)}
                        placeholder="Driver name"
                        className="h-10 w-full rounded-lg border border-slate-300 bg-transparent px-3 dark:border-slate-700"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-slate-500">Driver Mobile</label>
                      <input
                        value={driverMobile}
                        onChange={(e) => setDriverMobile(e.target.value)}
                        placeholder="+91 ..."
                        className="font-mono-code h-10 w-full rounded-lg border border-slate-300 bg-transparent px-3 dark:border-slate-700"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-slate-500">Transporter</label>
                      <select
                        value={transporterId}
                        onChange={(e) => setTransporterId(e.target.value)}
                        className="h-10 w-full rounded-lg border border-slate-300 bg-white px-2.5 dark:border-slate-700 dark:bg-slate-800"
                      >
                        <option value="">Optional</option>
                        {transporters.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="sm:col-span-3">
                      <label className="mb-1 block text-slate-500">Bill-To Party (for Invoice / Charges Statement)</label>
                      <select
                        value={partyId}
                        onChange={(e) => setPartyId(e.target.value)}
                        className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 dark:border-slate-700 dark:bg-slate-800"
                      >
                        <option value="">Default from Shipping Line / Tariff</option>
                        {billingParties.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="flex justify-between pt-2">
                    <button
                      type="button"
                      onClick={() => setStep(2)}
                      className="rounded-lg border border-slate-300 px-3 py-2 dark:border-slate-700"
                    >
                      ← Back
                    </button>
                    <button
                      type="button"
                      onClick={() => setStep(4)}
                      className="rounded-lg bg-[#E88B2A] px-4 py-2 font-semibold text-[#0A1628]"
                    >
                      Compare 8 Angles →
                    </button>
                  </div>
                </>
              )}

              {/* STEP 4 — 8-Angle Compare (Real Signed Supabase Photos) */}
              {step === 4 && (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-base font-semibold">
                      4. Compare All 8 Angles (Gate-In Photos)
                    </h2>
                    <div className="flex items-center gap-2 text-[11px]">
                      <SlidersHorizontal className="h-3.5 w-3.5 text-[#E88B2A]" />
                      <span>Preview split:</span>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        value={compareSwipePct}
                        onChange={(e) => setCompareSwipePct(Number(e.target.value))}
                        className="w-24 accent-[#E88B2A]"
                        aria-label="Compare slider"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    {FIXED_PHOTO_ANGLES.map((ang) => {
                      const match = realPhotos.find(
                        (p) => normalizePhotoAngle(String(p.slot_code)) === ang.code
                      );
                      return (
                        <div
                          key={ang.code}
                          className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-700"
                        >
                          <div className="relative flex h-28 items-center justify-center bg-slate-100 dark:bg-slate-800">
                            {match?.signed_url ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img
                                src={match.signed_url}
                                alt={ang.label}
                                className="h-full w-full object-cover"
                              />
                            ) : (
                              <span className="px-2 text-center text-[10px] text-slate-400">
                                Not captured
                              </span>
                            )}
                          </div>
                          <div className="flex justify-between bg-slate-50 p-1.5 text-[10px] dark:bg-slate-800">
                            <span className="truncate font-semibold">{ang.code}</span>
                            <span
                              className={
                                match?.signed_url
                                  ? 'font-semibold text-emerald-600'
                                  : 'text-slate-400'
                              }
                            >
                              {match?.signed_url ? 'On file' : 'Pending'}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  <div className="flex justify-between pt-2">
                    <button
                      type="button"
                      onClick={() => setStep(3)}
                      className="rounded-lg border border-slate-300 px-3 py-2 dark:border-slate-700"
                    >
                      ← Back
                    </button>
                    <button
                      type="button"
                      onClick={() => setStep(5)}
                      className="rounded-lg bg-[#E88B2A] px-4 py-2 font-semibold text-[#0A1628]"
                    >
                      Review Charges &amp; Release →
                    </button>
                  </div>
                </>
              )}

              {/* STEP 5 — Release, LOLO Fee & Charges Invoice Preview */}
              {step === 5 && (
                <>
                  <h2 className="text-base font-semibold">
                    5. Release, LOLO Fee &amp; Container Charges Invoice
                  </h2>
                  <p className="text-slate-600 dark:text-slate-300">
                    Releasing{' '}
                    <strong className="font-mono-code">
                      {selectedBox ? formatContainerNo(selectedBox.container_no) : '—'}
                    </strong>{' '}
                    from{' '}
                    <strong>
                      {selectedBox?.slot_code
                        ? `${selectedBox.slot_code}-${selectedBox.tier}`
                        : 'yard'}
                    </strong>{' '}
                    on truck <strong className="font-mono-code">{truckNo || '—'}</strong> (slot{' '}
                    {appointmentSlot}).
                  </p>

                  {/* Live Lift-on LOLO Card */}
                  <div className="space-y-2.5 rounded-xl border border-[#E88B2A]/50 bg-amber-50/60 p-3.5 dark:bg-amber-950/25">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-sm font-semibold text-[#0A1628] dark:text-white">
                          LOLO Handling — Lift-on ({selectedBox?.size_ft ?? 20} ft)
                        </div>
                        <div className="text-[11px] text-slate-600 dark:text-slate-300">
                          {liftOnPreview
                            ? `Tariff: ${liftOnPreview.tariffName} · SAC ${liftOnPreview.sac} · Bill to: ${liftOnPreview.billTo}`
                            : 'Posted automatically from depot tariff rates on release'}
                        </div>
                      </div>
                      {liftOnPreview && (
                        <div className="font-mono-code text-right">
                          <div className="text-sm font-bold tabular-nums text-[#0A1628] dark:text-[#E88B2A]">
                            {formatInrFromPaise(liftOnPreview.totalPaise)}
                          </div>
                          <div className="text-[11px] tabular-nums text-slate-500">
                            Base {formatInrFromPaise(liftOnPreview.basePaise)} + {liftOnPreview.gstPct}% GST
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="grid grid-cols-1 gap-2 border-t border-[#E88B2A]/20 pt-2 sm:grid-cols-2">
                      <select
                        value={paymentMode}
                        onChange={(e) =>
                          setPaymentMode(e.target.value as 'line' | 'upi' | 'cash' | 'card')
                        }
                        className="h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                      >
                        <option value="line">Monthly Line Bill</option>
                        <option value="upi">Gate UPI Receipt</option>
                        <option value="cash">Gate Cash Receipt</option>
                        <option value="card">Gate Card Receipt</option>
                      </select>
                      {paymentMode !== 'line' && (
                        <input
                          value={paymentRef}
                          onChange={(e) => setPaymentRef(e.target.value.toUpperCase())}
                          placeholder="Receipt / UTR ref"
                          className="font-mono-code h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                        />
                      )}
                    </div>
                  </div>

                  {/* Expandable "Charges for this visit" Invoice Preview Card */}
                  <div className="overflow-hidden rounded-xl border border-[#E2DBD0] bg-white dark:border-slate-700 dark:bg-slate-900">
                    <button
                      type="button"
                      onClick={() => setChargesExpanded((v) => !v)}
                      className="flex w-full items-center justify-between gap-2 bg-slate-50 px-3.5 py-2.5 text-left dark:bg-slate-800/60"
                    >
                      <div>
                        <div className="text-xs font-semibold text-[#0A1628] dark:text-white">
                          Charges for this visit ({selectedBox?.dwell_days_ist ?? 0}d dwell · Washing, M&amp;R, Storage, LOLO)
                        </div>
                        <div className="text-[11px] text-slate-500">
                          Final GST invoice statement (CS-) is auto-generated right after release
                        </div>
                      </div>
                      <div className="font-mono-code text-right">
                        <div className="text-sm font-bold text-[#0A1628] dark:text-[#E88B2A]">
                          {formatInrFromPaise(totals.estGrand)}
                        </div>
                        <div className="text-[10px] text-slate-500">
                          {chargesExpanded ? 'Hide ▾' : 'Details ▸'}
                        </div>
                      </div>
                    </button>

                    {chargesExpanded && (
                      <div className="space-y-3 p-3">
                        <div className="overflow-x-auto">
                          <table className="w-full text-[11px]">
                            <thead className="border-b border-slate-200 text-slate-500 dark:border-slate-700">
                              <tr>
                                <th className="py-1 text-left">Charge</th>
                                <th className="py-1 text-left">Bill To</th>
                                <th className="py-1 text-right">Qty</th>
                                <th className="py-1 text-right">Taxable</th>
                                <th className="py-1 text-right">GST</th>
                                <th className="py-1 text-right">Total</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                              {chargeRows.map((row) => (
                                <tr key={String(row.charge_id ?? row.id)}>
                                  <td className="py-1.5 pr-2 font-medium">
                                    {friendlyChargeLabel(
                                      String(row.charge_code ?? '—'),
                                      row.tariff_name as string | null
                                    )}
                                  </td>
                                  <td className="py-1.5 pr-2">
                                    {String(row.bill_to_name ?? row.bill_to ?? '—')}
                                  </td>
                                  <td className="font-mono-code py-1.5 text-right tabular-nums">
                                    {String(row.qty ?? 1)}
                                  </td>
                                  <td className="font-mono-code py-1.5 text-right tabular-nums">
                                    {formatInrFromPaise(Number(row.taxable_paise ?? 0))}
                                  </td>
                                  <td className="font-mono-code py-1.5 text-right tabular-nums">
                                    {formatInrFromPaise(Number(row.gst_paise ?? 0))}
                                  </td>
                                  <td className="font-mono-code py-1.5 text-right font-semibold tabular-nums">
                                    {formatInrFromPaise(Number(row.total_paise ?? 0))}
                                  </td>
                                </tr>
                              ))}
                              {!hasLiftOnLine && liftOnPreview && (
                                <tr className="bg-amber-50/40 dark:bg-amber-950/20">
                                  <td className="py-1.5 pr-2 font-medium">
                                    Lift-On LOLO (added on release)
                                  </td>
                                  <td className="py-1.5 pr-2 uppercase">{liftOnPreview.billTo}</td>
                                  <td className="font-mono-code py-1.5 text-right">1</td>
                                  <td className="font-mono-code py-1.5 text-right">
                                    {formatInrFromPaise(liftOnPreview.basePaise)}
                                  </td>
                                  <td className="font-mono-code py-1.5 text-right">
                                    {formatInrFromPaise(liftOnPreview.gstPaise)}
                                  </td>
                                  <td className="font-mono-code py-1.5 text-right font-semibold">
                                    {formatInrFromPaise(liftOnPreview.totalPaise)}
                                  </td>
                                </tr>
                              )}
                              {chargeRows.length === 0 && !liftOnPreview && (
                                <tr>
                                  <td colSpan={6} className="py-3 text-center text-slate-400">
                                    Storage &amp; Lift-On LOLO will be accrued automatically on release.
                                  </td>
                                </tr>
                              )}
                            </tbody>
                          </table>
                        </div>

                        {/* Add Extra Charge (Washing / M&R / Other) */}
                        <div className="grid grid-cols-1 gap-2 rounded-lg border border-slate-200 bg-[#F9F7F3] p-2.5 sm:grid-cols-4 dark:border-slate-700 dark:bg-slate-800">
                          <select
                            value={otherCode}
                            onChange={(e) => setOtherCode(e.target.value)}
                            className="h-8 rounded border border-[#E2DBD0] bg-white px-2 text-[11px] dark:border-slate-700 dark:bg-slate-900"
                          >
                            <option value="WASHING">WASHING</option>
                            <option value="MR_REPAIR">M&amp;R REPAIR</option>
                            <option value="CLEANING">CLEANING</option>
                            <option value="PTI">REEFER PTI</option>
                            <option value="OTHER">OTHER</option>
                          </select>
                          <input
                            type="number"
                            min={0}
                            step="0.01"
                            value={otherRupees}
                            onChange={(e) => setOtherRupees(e.target.value)}
                            placeholder="Amount (₹)"
                            className="font-mono-code h-8 rounded border border-[#E2DBD0] bg-white px-2 text-[11px] dark:border-slate-700 dark:bg-slate-900"
                          />
                          <input
                            value={otherReason}
                            onChange={(e) => setOtherReason(e.target.value)}
                            placeholder="Reason (required)"
                            className="h-8 rounded border border-[#E2DBD0] bg-white px-2 text-[11px] dark:border-slate-700 dark:bg-slate-900"
                          />
                          <button
                            type="button"
                            disabled={!visitId || !otherReason.trim() || !Number(otherRupees)}
                            onClick={() => void handleAddOtherCharge()}
                            className="inline-flex h-8 items-center justify-center gap-1 rounded bg-[#0A1628] text-[11px] font-semibold text-white disabled:opacity-45"
                          >
                            <Plus className="h-3 w-3" /> Add Charge
                          </button>
                        </div>

                        <div className="flex flex-wrap justify-between gap-2 border-t border-slate-200 pt-2 text-[11px] dark:border-slate-700">
                          <span className="text-slate-500">{amountInWordsPaise(totals.estGrand)}</span>
                          <span className="font-mono-code font-bold text-[#0A1628] dark:text-[#E88B2A]">
                            Est. Total: {formatInrFromPaise(totals.estGrand)}
                          </span>
                        </div>
                      </div>
                    )}
                  </div>

                  {isRoExpired && (
                    <div className="rounded-lg border border-red-300 bg-red-50 p-3 font-semibold text-red-800">
                      Cannot release: Release Order has expired.
                    </div>
                  )}

                  <div className="flex flex-wrap justify-between gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => setStep(4)}
                      className="rounded-lg border border-slate-300 px-3 py-2 dark:border-slate-700"
                    >
                      ← Back
                    </button>
                    <button
                      type="button"
                      disabled={!visitId || isRoExpired || submitting || (selectedCand !== null && selectedCand.tiersAbove > 0)}
                      onClick={() => void handleRelease()}
                      className="inline-flex items-center gap-2 rounded-lg bg-[#E88B2A] px-5 py-2.5 font-semibold text-[#0A1628] hover:bg-[#d67d20] disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                      {submitting
                        ? 'Releasing & Generating Invoice…'
                        : 'Release Container & Issue Invoice'}
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>

          {/* Sticky Right Release Summary */}
          <aside className="sticky top-20 space-y-2.5 rounded-xl border border-[#E2DBD0] bg-white p-4 text-xs lg:col-span-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="border-b border-slate-100 pb-2 text-sm font-semibold dark:border-slate-800">
              Release Summary
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">Order</span>
              <span className="font-mono-code font-bold">
                {selectedRoEntry?.ro.number ?? selectedAuth?.number ?? '—'}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">Validity</span>
              <span className={isRoExpired ? 'font-semibold text-red-600' : 'font-semibold text-emerald-600'}>
                {selectedRoEntry ? selectedRoEntry.ro.valid_till : selectedAuth ? 'Open' : '—'}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500">Container</span>
              <span className="flex items-center gap-2">
                <span className="font-mono-code font-bold">
                  {selectedBox ? formatContainerNo(selectedBox.container_no) : '—'}
                </span>
                {selectedBox && (
                  <button
                    type="button"
                    onClick={() => setStep(2)}
                    className="text-[11px] font-semibold text-[#B5630F] hover:underline"
                  >
                    Change
                  </button>
                )}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500">Grade / Status</span>
              <span className="flex items-center gap-1">
                {selectedBox ? (
                  <>
                    <GradeChip grade={selectedBox.grade} />
                    <StatusChip status={selectedBox.status} />
                  </>
                ) : (
                  '—'
                )}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500">Slot</span>
              <LocationChip
                slotCode={selectedBox?.slot_code ?? null}
                tier={selectedBox?.tier ?? null}
              />
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">Truck</span>
              <span className="font-mono-code">{truckNo || '—'}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">Gate Window</span>
              <span className="font-mono-code">{appointmentSlot}</span>
            </div>
            <div className="flex justify-between gap-2 border-t border-slate-100 pt-2 dark:border-slate-800">
              <span className="text-slate-500">Lift-on LOLO</span>
              <span className="font-mono-code font-semibold tabular-nums">
                {liftOnPreview ? formatInrFromPaise(liftOnPreview.totalPaise) : 'Auto'}
              </span>
            </div>
            <div className="flex justify-between gap-2 border-t border-slate-100 pt-2 text-sm font-bold dark:border-slate-800">
              <span>Invoice Total</span>
              <span className="font-mono-code tabular-nums text-[#0A1628] dark:text-[#E88B2A]">
                {formatInrFromPaise(totals.estGrand)}
              </span>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}

export default function GateOutPage() {
  return (
    <Suspense fallback={<PageSkeleton title="Gate Out" />}>
      <GateOutContent />
    </Suspense>
  );
}
