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
  QrCode,
  Search,
  Trash2,
} from 'lucide-react';
import { LiveCameraModal } from '@/components/gate/camera-photo-studio';
import {
  GateOutPhotoCaptureGrid,
  pickGateInAndOutPhotos,
  type LocalGateOutPhoto,
} from '@/components/gate/gate-out-photo-steps';
import { useDepotSession } from '@/components/providers';
import { ErrorBanner, PageSkeleton } from '@/components/ui/enterprise-states';
import { LocationChip } from '@/components/ui/location-chip';
import { GradeChip, StatusChip } from '@/components/ui/status-chip';
import { ZipDownloadButton } from '@/components/ui/zip-download-button';
import {
  useContainerDetail,
  useDailyStock,
  useGateMasters,
  useGateOutPhotoCounts,
  useLeasingAuthorities,
  usePendingSurveyorGateOuts,
  usePreAdvices,
  useReleaseOrders,
  useSlotStack,
  useVisitCharges,
  type PendingSurveyorGateOutRow,
} from '@/lib/data';
import { APPOINTMENT_SLOTS } from '@/lib/domain/appointments';
import { formatIstDateTime, isEndingSoon, istDateKey, istDateTimeLocalToIso } from '@/lib/domain/dates';
import { formatContainerNo, normalizeTruckNo } from '@/lib/domain/iso6346';
import { formatLineDisplayName, formatRoSizeTypeLabel, matchesRoLineType } from '@/lib/domain/lines';
import { formatIstDdMmYyyy } from '@/lib/domain/release-letter';
import {
  amountInWordsPaise,
  computeLineGstPaise,
  formatInrFromPaise,
  roundDivBigInt,
} from '@/lib/domain/money';
import { FIXED_PHOTO_ANGLES } from '@/lib/domain/photo-angles';
import {
  captureAndStorePhoto,
  drain,
  drainPhotoUploads,
  getSyncDb,
  logActivity,
  syncSend,
  waitForSurveyPhotosSynced,
  type OutboxRow,
} from '@/lib/sync';

const STEP_LABELS = [
  '1. Release Order',
  '2. Pick Container (FIFO)',
  '3. Checks & Slot',
  '4. Gate-Out Photos (8)',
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
  const { activeDepotId, userEmail } = useDepotSession();
  const roQuery = useReleaseOrders(activeDepotId);
  const paQuery = usePreAdvices(activeDepotId);
  const authQuery = useLeasingAuthorities(activeDepotId);
  const stockQuery = useDailyStock(activeDepotId);
  const slotsQuery = useSlotStack(activeDepotId);
  const mastersQuery = useGateMasters(activeDepotId);
  const outCountsQuery = useGateOutPhotoCounts(activeDepotId);
  const pendingSurveyorGateOutQuery = usePendingSurveyorGateOuts(activeDepotId);
  const appliedPaRef = useRef<string | null>(null);
  const createdUrlsRef = useRef<string[]>([]);
  const [bookingSlot, setBookingSlot] = useState(false);

  const [outSurveyMap, setOutSurveyMap] = useState<Record<string, string>>({});
  const [localPhotosByVisit, setLocalPhotosByVisit] = useState<
    Record<string, Record<string, LocalGateOutPhoto>>
  >({});
  const [cameraTarget, setCameraTarget] = useState<{ code: string; label: string } | null>(null);
  const [guidedQueue, setGuidedQueue] = useState<Array<{ code: string; label: string }>>([]);
  const [guidedTotal, setGuidedTotal] = useState(0);
  const [syncingPhotos, setSyncingPhotos] = useState(false);

  useEffect(() => {
    const urls = createdUrlsRef.current;
    return () => {
      for (const u of urls) URL.revokeObjectURL(u);
    };
  }, []);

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
  const [searchQuery, setSearchQuery] = useState('');
  const [stockFilter, setStockFilter] = useState<'all' | 'ready' | 'ro' | 'other'>('all');
  const [chargesExpanded, setChargesExpanded] = useState(true);
  const [paymentMode, setPaymentMode] = useState<'line' | 'upi' | 'cash' | 'card'>('line');
  const [paymentRef, setPaymentRef] = useState('');
  const [customGateOutAt, setCustomGateOutAt] = useState('');
  const [cancellingId, setCancellingId] = useState<string | null>(null);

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
  const pendingSurveyorGateOuts = useMemo(
    () => pendingSurveyorGateOutQuery.data ?? [],
    [pendingSurveyorGateOutQuery.data]
  );
  const pendingGateOutByVisit = useMemo(() => {
    const m = new Map<string, PendingSurveyorGateOutRow>();
    for (const sv of pendingSurveyorGateOuts) {
      if (!m.has(sv.visit_id)) m.set(sv.visit_id, sv);
    }
    return m;
  }, [pendingSurveyorGateOuts]);
  const appliedSurveyIdRef = useRef<string | null>(null);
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
  const roValidityLabel = useMemo(() => {
    if (!selectedRoEntry) return 'No Release Order selected';
    const validFmt = formatIstDdMmYyyy(selectedRoEntry.ro.valid_till) || selectedRoEntry.ro.valid_till;
    if (isRoExpired) {
      return `Expired (${validFmt})`;
    }
    const diffDays = Math.max(
      0,
      Math.round(
        (new Date(`${selectedRoEntry.ro.valid_till}T00:00:00Z`).getTime() -
          new Date(`${todayIst}T00:00:00Z`).getTime()) /
          86_400_000
      )
    );
    return diffDays === 0
      ? `Valid till today (${validFmt})`
      : `Valid till ${validFmt} · ${diffDays}d left`;
  }, [selectedRoEntry, isRoExpired, todayIst]);
  const balanceLeft = selectedRoEntry
    ? selectedRoEntry.line.qty - selectedRoEntry.line.issued
    : selectedAuth
      ? selectedAuth.qty - selectedAuth.used
      : null;

  const stock = useMemo(() => stockQuery.data ?? [], [stockQuery.data]);
  const slots = useMemo(() => slotsQuery.data ?? [], [slotsQuery.data]);

  // ALL placed containers in yard (True FIFO: oldest Gate-In first, RO-compatible flagged, real tiersAbove)
  const pickList = useMemo(() => {
    const slotByCode = new Map(slots.map((s) => [s.code, s]));
    const reqGrade = selectedRoEntry?.line.grade;

    return stock
      .filter((b) => Boolean(b.slot_code))
      .map((b) => {
        const slot = b.slot_code ? slotByCode.get(b.slot_code) : undefined;
        const tiersAbove =
          slot && b.tier !== null
            ? slot.tiers.filter((t) => t.tier > b.tier!).length
            : 0;
        const sizeMatch = !selectedRoEntry || matchesRoLineType(b, selectedRoEntry.line.size_type);
        const gradeMatch =
          !reqGrade || reqGrade === 'ANY' || (b.grade ?? '') === reqGrade;
        const lineMatch =
          !selectedRoEntry || b.owner_party_id === selectedRoEntry.ro.line_id;
        const isReady = b.status === 'Available' || b.status === 'Allocated';
        const isHold = b.status === 'On hold';
        return {
          box: b,
          tiersAbove,
          sizeMatch,
          gradeMatch,
          lineMatch,
          isReady,
          isHold,
          compatible: sizeMatch && gradeMatch && lineMatch,
          pickStatus: isHold
            ? 'On hold (blocked)'
            : tiersAbove === 0
              ? 'Free to pick'
              : `Blocked (${tiersAbove} above)`,
        };
      })
      .sort((a, b) => {
        if (selectedRoEntry && a.compatible !== b.compatible) return a.compatible ? -1 : 1;
        if ((a.box.status === 'Allocated') !== (b.box.status === 'Allocated')) {
          return a.box.status === 'Allocated' ? -1 : 1;
        }
        if (a.isReady !== b.isReady) return a.isReady ? -1 : 1;
        if (a.isHold !== b.isHold) return a.isHold ? 1 : -1;
        return new Date(a.box.in_at).getTime() - new Date(b.box.in_at).getTime();
      });
  }, [stock, slots, selectedRoEntry]);

  const filterCounts = useMemo(() => {
    let ready = 0;
    let ro = 0;
    let other = 0;
    for (const c of pickList) {
      if (c.isReady) ready += 1;
      else other += 1;
      if (selectedRoEntry && c.compatible) ro += 1;
    }
    return { all: pickList.length, ready, ro, other };
  }, [pickList, selectedRoEntry]);

  const filteredPickList = useMemo(() => {
    const q = searchQuery.trim().toUpperCase();
    return pickList.filter((cand) => {
      if (stockFilter === 'ready' && !cand.isReady) return false;
      if (stockFilter === 'ro' && (!selectedRoEntry || !cand.compatible)) return false;
      if (stockFilter === 'other' && cand.isReady) return false;
      if (!q) return true;
      const b = cand.box;
      return (
        b.container_no.toUpperCase().includes(q) ||
        (b.slot_code ?? '').toUpperCase().includes(q) ||
        (b.owner_name ?? '').toUpperCase().includes(q) ||
        (b.status ?? '').toUpperCase().includes(q) ||
        (b.grade ?? '').toUpperCase().includes(q)
      );
    });
  }, [pickList, stockFilter, selectedRoEntry, searchQuery]);

  function handleSelectRoLine(nextLineId: string) {
    setRoLineId(nextLineId);
    if (nextLineId) setAuthId('');
    const nextEntry = openRoLines.find((e) => e.line.id === nextLineId) ?? null;
    if (!nextEntry) return;
    const nextExpired =
      nextEntry.ro.status === 'cancelled' ||
      nextEntry.ro.status === 'expired' ||
      nextEntry.ro.valid_till < todayIst;
    if (nextExpired) return;
    const reqGrade = nextEntry.line.grade;
    const best = pickList.find(
      (c) =>
        !c.isHold &&
        c.tiersAbove === 0 &&
        c.box.owner_party_id === nextEntry.ro.line_id &&
        matchesRoLineType(c.box, nextEntry.line.size_type) &&
        (reqGrade === 'ANY' || (c.box.grade ?? '') === reqGrade)
    );
    if (best) {
      setVisitId(best.box.visit_id);
      setNoteMsg(
        `FIFO box auto-selected: ${formatContainerNo(best.box.container_no)} (${best.box.slot_code ?? '—'}${best.box.tier ? `-${best.box.tier}` : ''})`
      );
    }
  }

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

  // Load real signed Gate-In & Gate-Out photos for Step 4 & Step 5
  const containerDetailQuery = useContainerDetail(
    activeDepotId,
    selectedBox?.container_no ?? ''
  );
  const realPhotos = useMemo(
    () => containerDetailQuery.data?.photos ?? [],
    [containerDetailQuery.data?.photos]
  );
  const outCounts = useMemo(() => outCountsQuery.data ?? {}, [outCountsQuery.data]);
  const localOutPhotos = useMemo(
    () => (visitId ? (localPhotosByVisit[visitId] ?? {}) : {}),
    [localPhotosByVisit, visitId]
  );
  const activeOutSurveyId = visitId ? (outSurveyMap[visitId] ?? '') : '';

  // Live fallback polling on Step 4 while Gate-Out photos are still syncing (< 8),
  // matching Gate-In Desk's useVisitGateInPrefill live sync behavior.
  const syncedOutCount = useMemo(
    () =>
      pickGateInAndOutPhotos(realPhotos, localOutPhotos).filter((p) => p.outRemoteSynced).length,
    [realPhotos, localOutPhotos]
  );
  useEffect(() => {
    if (step !== 4 || !selectedBox?.container_no || syncedOutCount >= 8) return;
    const timer = window.setInterval(() => {
      void containerDetailQuery.refetch();
      void outCountsQuery.refetch();
    }, 3_000);
    return () => window.clearInterval(timer);
  }, [step, selectedBox?.container_no, syncedOutCount, containerDetailQuery, outCountsQuery]);

  function getOrCreateOutSurveyId(targetVisitId: string): string {
    const existing = outSurveyMap[targetVisitId];
    if (existing) return existing;
    const id = crypto.randomUUID();
    setOutSurveyMap((prev) => ({ ...prev, [targetVisitId]: id }));
    return id;
  }

  async function refreshGateOutPhotos() {
    if (!activeDepotId) return;
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['gate-out-photo-counts', activeDepotId] }),
      queryClient.invalidateQueries({ queryKey: ['container-detail', activeDepotId] }),
    ]);
  }

  async function handleStoreOutPhoto(
    angle: { code: string; label: string },
    blob: Blob,
    source: 'desk_webcam' | 'phone' | 'file'
  ) {
    if (!activeDepotId || !selectedBox) return;
    const srvId = getOrCreateOutSurveyId(selectedBox.visit_id);
    try {
      const res = await captureAndStorePhoto({
        file: blob,
        depotId: activeDepotId,
        deviceId: null,
        surveyId: srvId,
        visitId: selectedBox.visit_id,
        slotCode: angle.code,
        slotLabel: `OUT · ${angle.label}`,
        containerNo: selectedBox.container_no,
        gateLabel: 'Gate 2 (Out)',
        userName: userEmail?.split('@')[0] ?? 'Desk',
        stage: 'GATE_OUT',
        takenPlace: selectedBox.slot_code
          ? `${selectedBox.slot_code}-${selectedBox.tier ?? 1}`
          : 'Gate Out',
        source,
        holdUntilSubmit: false,
      });
      const url = URL.createObjectURL(res.thumb);
      createdUrlsRef.current.push(url);
      setLocalPhotosByVisit((prev) => ({
        ...prev,
        [selectedBox.visit_id]: {
          ...(prev[selectedBox.visit_id] ?? {}),
          [angle.code]: {
            photoId: res.photoId,
            slotCode: angle.code,
            slotLabel: angle.label,
            url,
            bytes: res.bytes,
          },
        },
      }));
      setNoteMsg(`${angle.label} captured (${Math.round(res.bytes / 1024)} KB) — syncing live.`);
      void drainPhotoUploads().then(() => {
        void drain();
        setTimeout(() => void refreshGateOutPhotos(), 1500);
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save Gate-Out photo.');
    }
  }

  function startGuidedOutCapture() {
    if (!selectedBox) return;
    const pairs = pickGateInAndOutPhotos(realPhotos, localOutPhotos);
    const missing = pairs.filter((p) => !p.outUrl).map((p) => ({ code: p.code, label: p.label }));
    const queue =
      missing.length > 0 ? missing : FIXED_PHOTO_ANGLES.map((a) => ({ code: a.code, label: a.label }));
    const first = queue[0];
    if (!first) return;
    setGuidedTotal(queue.length);
    setGuidedQueue(queue.slice(1));
    setCameraTarget(first);
  }

  function advanceGuidedOut() {
    const next = guidedQueue[0];
    if (next) {
      setGuidedQueue((q) => q.slice(1));
      setCameraTarget(next);
    } else {
      setCameraTarget(null);
      setGuidedTotal(0);
    }
  }

  async function handleSyncOutPhotos() {
    if (!selectedBox) return;
    setSyncingPhotos(true);
    try {
      if (activeOutSurveyId) {
        const res = await waitForSurveyPhotosSynced(activeOutSurveyId, { timeoutMs: 25_000 });
        setNoteMsg(
          res.failed > 0
            ? `${res.failed} Gate-Out photo(s) still queued — will retry automatically.`
            : `${res.uploaded}/${res.total} Gate-Out photos synced to Supabase.`
        );
      } else {
        await drainPhotoUploads();
        await drain();
      }
      await refreshGateOutPhotos();
    } finally {
      setSyncingPhotos(false);
    }
  }

  const transporters = (mastersQuery.data?.parties ?? []).filter((p) => p.kind === 'transporter');
  const billingParties = (mastersQuery.data?.parties ?? []).filter((p) => p.kind !== 'transporter');

  // Live Lift-on LOLO Tariff Preview from Postgres
  const liftOnPreview = useMemo(() => {
    const rates = mastersQuery.data?.liftOnRates ?? [];
    if (rates.length === 0 || !selectedBox) return null;
    const sizeKey = String(selectedBox.size_ft ?? 20);
    const match =
      rates.find(
        (r) => r.size_type === selectedBox.iso_code && r.tariff_party_id === selectedBox.owner_party_id
      ) ??
      rates.find(
        (r) => r.size_type === sizeKey && r.tariff_party_id === selectedBox.owner_party_id
      ) ??
      rates.find((r) => r.size_type === selectedBox.iso_code && !r.tariff_party_id) ??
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
        ? `Order validity (${roValidityLabel})`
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
      label: selectedRoEntry
        ? `Container grade matches order (${selectedRoEntry.line.grade})`
        : 'Container grade checked',
      ok:
        !selectedRoEntry ||
        selectedRoEntry.line.grade === 'ANY' ||
        selectedBox?.grade === selectedRoEntry.line.grade,
    },
    {
      label: selectedBox
        ? `Container status (${selectedBox.status}${selectedBox.status === 'On hold' ? ' — blocked' : ''})`
        : 'Container selected',
      ok: Boolean(selectedBox && selectedBox.status !== 'On hold'),
    },
    {
      label: selectedCand
        ? `Stack clearance (${selectedCand.pickStatus})`
        : 'Stack clearance',
      ok: !selectedCand || selectedCand.tiersAbove === 0,
    },
    {
      label: `Truck & 30-min gate window (${truckNo || 'missing'} · ${appointmentSlot})`,
      ok: Boolean(truckNo.trim() && appointmentSlot),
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
    if (selectedBox.status === 'On hold') {
      setErrorMsg('Cannot release: Container is On hold. Clear the hold before Gate Out.');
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
      // Flush any locally captured Gate-Out photos before completing release so the archive ZIP has all 8/8.
      if (activeOutSurveyId) {
        await waitForSurveyPhotosSynced(activeOutSurveyId, { timeoutMs: 20_000 });
      }
      const customOccurredAtIso = istDateTimeLocalToIso(customGateOutAt);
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
          ...(customOccurredAtIso ? { custom_occurred_at: customOccurredAtIso } : {}),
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
        queryClient.invalidateQueries({ queryKey: ['yard-map-bundle', activeDepotId] }),
        queryClient.invalidateQueries({ queryKey: ['release-orders', activeDepotId] }),
        queryClient.invalidateQueries({ queryKey: ['pending-surveyor-gateout', activeDepotId] }),
      ]);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDeletePendingGateOut(sv: { survey_id: string; container_no: string }) {
    if (!activeDepotId || cancellingId) return;
    const ok = window.confirm(
      `Delete pending Gate-Out survey for ${formatContainerNo(sv.container_no)}? It will be removed from the Desk & Surveyor queues.`
    );
    if (!ok) return;
    setCancellingId(sv.survey_id);
    setErrorMsg(null);
    try {
      const cmdId = await syncSend(
        'survey.cancel',
        { survey_id: sv.survey_id, reason: 'Deleted from Gate-Out Desk' },
        { depotId: activeDepotId }
      );
      void drain();
      const row = await waitForOutboxResult(cmdId, 12_000);
      if (row?.state === 'rejected' || row?.state === 'needs_attention') {
        setErrorMsg(row.last_error ?? 'Could not delete Gate-Out survey.');
        return;
      }
      void logActivity(activeDepotId, {
        surface: 'desk',
        action: 'gate_out.pending_deleted',
        severity: 'deleted',
        containerNo: sv.container_no,
        surveyId: sv.survey_id,
        photoCount:
          Object.keys(localOutPhotos).length ||
          realPhotos.filter((p) => String(p.stage ?? '').toUpperCase() === 'GATE_OUT').length,
        summary: `Deleted pending Gate-Out survey for ${formatContainerNo(sv.container_no)}`,
        detail: { reason: 'Deleted from Gate-Out Desk' },
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['pending-surveyor-gateout', activeDepotId] }),
        queryClient.invalidateQueries({ queryKey: ['surveys-list', activeDepotId] }),
      ]);
      if (activeOutSurveyId === sv.survey_id) {
        setVisitId('');
        setStep(1);
      }
      setNoteMsg(`Deleted pending Gate-Out survey for ${formatContainerNo(sv.container_no)}.`);
    } finally {
      setCancellingId(null);
    }
  }

  async function handleUndoCompletedGateOut(targetVisitId: string, containerNo: string) {
    if (!activeDepotId || cancellingId) return;
    const ok = window.confirm(
      `Cancel / Undo Gate-Out for ${formatContainerNo(containerNo)}? This re-opens the container visit in the yard and voids GP-OUT / EIR-OUT (check RO line balance if applicable).`
    );
    if (!ok) return;
    setCancellingId(targetVisitId);
    setErrorMsg(null);
    try {
      const cmdId = await syncSend(
        'gate.out_cancel',
        { visit_id: targetVisitId, reason: 'Reversed from Gate-Out Desk' },
        { depotId: activeDepotId }
      );
      void drain();
      const row = await waitForOutboxResult(cmdId, 12_000);
      if (row?.state === 'rejected' || row?.state === 'needs_attention') {
        setErrorMsg(row.last_error ?? 'Could not reverse Gate-Out.');
        return;
      }
      void logActivity(activeDepotId, {
        surface: 'desk',
        action: 'gate_out.reversed',
        severity: 'deleted',
        containerNo,
        visitId: targetVisitId,
        summary: `Cancelled / Reversed Gate-Out for ${formatContainerNo(containerNo)} — returned to yard`,
        detail: { reason: 'Reversed from Gate-Out Desk' },
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['daily-stock', activeDepotId] }),
        queryClient.invalidateQueries({ queryKey: ['slot-stack', activeDepotId] }),
        queryClient.invalidateQueries({ queryKey: ['yard-map-bundle', activeDepotId] }),
        queryClient.invalidateQueries({ queryKey: ['surveys-list', activeDepotId] }),
        queryClient.invalidateQueries({ queryKey: ['pending-surveyor-gateout', activeDepotId] }),
      ]);
      setReleased(null);
      setCustomGateOutAt('');
      setStep(1);
      setNoteMsg(`Cancelled Gate-Out for ${formatContainerNo(containerNo)} — container is back in yard.`);
    } finally {
      setCancellingId(null);
    }
  }

  function applySurveyorGateOutDetails(
    sv: PendingSurveyorGateOutRow,
    opts?: { jumpToStep?: number; force?: boolean }
  ) {
    if (!opts?.force && appliedSurveyIdRef.current === sv.survey_id) return;
    appliedSurveyIdRef.current = sv.survey_id;
    setErrorMsg(null);
    setVisitId(sv.visit_id);
    const meta = sv.gate_out_meta;
    setAuthId('');
    if (meta?.release_order_line_id) {
      const exists = openRoLines.some((e) => e.line.id === meta.release_order_line_id);
      if (exists) setRoLineId(meta.release_order_line_id);
      else if (opts?.force) setRoLineId('');
    } else if (opts?.force) {
      setRoLineId('');
    }
    if (meta?.truck_no) setTruckNo(meta.truck_no.toUpperCase());
    else if (opts?.force) setTruckNo('');
    if (meta?.driver_name) setDriverName(meta.driver_name);
    else if (opts?.force) setDriverName('');
    if (meta?.driver_mobile) setDriverMobile(meta.driver_mobile);
    else if (opts?.force) setDriverMobile('');
    const nextSeal = (meta?.seal_no ?? sv.seal_no ?? '').toUpperCase();
    if (nextSeal) setSealNo(nextSeal);
    else if (opts?.force) setSealNo('');
    if (
      meta?.appointment_slot &&
      (APPOINTMENT_SLOTS as readonly string[]).includes(meta.appointment_slot)
    ) {
      setAppointmentSlot(meta.appointment_slot);
    }
    if (opts?.jumpToStep) setStep(opts.jumpToStep);

    const detailsSummary = [
      meta?.truck_no ? `Truck ${meta.truck_no.toUpperCase()}` : null,
      meta?.driver_name ? meta.driver_name : null,
      meta?.driver_mobile ? meta.driver_mobile : null,
      nextSeal ? `Seal ${nextSeal}` : null,
      meta?.appointment_slot ? `Slot ${meta.appointment_slot}` : null,
    ]
      .filter(Boolean)
      .join(' · ');

    setNoteMsg(
      `Loaded Surveyor Gate-Out for ${formatContainerNo(sv.container_no)}${sv.survey_number ? ` (${sv.survey_number})` : ''}${detailsSummary ? ` — ${detailsSummary}` : ''} · ${sv.photo_count}/8 photos synced.`
    );
    if (activeDepotId) {
      void queryClient.invalidateQueries({ queryKey: ['container-detail', activeDepotId] });
      void queryClient.invalidateQueries({ queryKey: ['gate-out-photo-counts', activeDepotId] });
    }
  }

  function handleLoadSurveyorGateOut(sv: PendingSurveyorGateOutRow) {
    applySurveyorGateOutDetails(sv, { jumpToStep: 3, force: true });
  }

  // If the Desk already has a container selected when its Surveyor Gate-Out survey loads/arrives,
  // auto-fill Check & Slot details once per survey_id without overwriting manual edits.
  useEffect(() => {
    if (!visitId || released) return;
    const sv = pendingGateOutByVisit.get(visitId);
    if (!sv || appliedSurveyIdRef.current === sv.survey_id) return;
    applySurveyorGateOutDetails(sv, { force: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visitId, pendingGateOutByVisit, released]);

  function handleNextTruck() {
    appliedSurveyIdRef.current = null;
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

      {/* Pending from Surveyor — Ready for Desk Verification & Gate-Out Release */}
      {pendingSurveyorGateOuts.length > 0 && !released && (
        <div className="rounded-xl border border-amber-300 bg-amber-50/70 p-3 dark:border-amber-700 dark:bg-amber-950/30">
          <div className="mb-2 flex items-center justify-between gap-2 text-xs font-semibold text-amber-950 dark:text-amber-200">
            <span>
              Pending from Surveyor — Ready for Verification &amp; Gate-Out Release ({pendingSurveyorGateOuts.length})
            </span>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {pendingSurveyorGateOuts.slice(0, 9).map((sv) => (
              <div
                key={sv.survey_id}
                className="flex min-w-0 items-center justify-between gap-2 rounded-lg border border-amber-300/80 bg-white p-2.5 text-xs dark:border-amber-800 dark:bg-slate-900"
              >
                <div className="min-w-0">
                  <div className="font-mono-code truncate font-bold text-[#0A1628] dark:text-white">
                    {formatContainerNo(sv.container_no)}
                    {sv.slot_code ? ` · ${sv.slot_code}${sv.tier ? `-${sv.tier}` : ''}` : ''}
                  </div>
                  <div className="truncate text-[11px] text-slate-600 dark:text-slate-300">
                    {sv.gate_out_meta?.release_order_no || 'Direct'} ·{' '}
                    {sv.gate_out_meta?.truck_no || 'No truck'} · {sv.photo_count}/8 photos
                    {sv.survey_number ? ` · ${sv.survey_number}` : ''}
                  </div>
                  {(sv.gate_out_meta?.driver_name ||
                    sv.gate_out_meta?.driver_mobile ||
                    sv.gate_out_meta?.seal_no ||
                    sv.gate_out_meta?.appointment_slot) && (
                    <div className="truncate text-[10px] text-slate-500">
                      {[
                        sv.gate_out_meta?.driver_name,
                        sv.gate_out_meta?.driver_mobile,
                        sv.gate_out_meta?.seal_no ? `Seal ${sv.gate_out_meta.seal_no}` : null,
                        sv.gate_out_meta?.appointment_slot,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </div>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => handleLoadSurveyorGateOut(sv)}
                    className="shrink-0 rounded-md bg-[#E88B2A] px-2.5 py-1.5 text-[11px] font-bold text-[#0A1628] hover:opacity-95"
                  >
                    Verify &amp; Release
                  </button>
                  <button
                    type="button"
                    disabled={cancellingId === sv.survey_id}
                    onClick={() => void handleDeletePendingGateOut(sv)}
                    title="Delete pending Gate-Out survey"
                    className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-red-200 bg-red-50 text-red-700 hover:bg-red-100 disabled:opacity-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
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

          <div className="flex items-center gap-3 rounded-lg bg-slate-50 p-3 text-xs dark:bg-slate-800">
            <QrCode className="h-9 w-9 shrink-0 text-[#0A1628] dark:text-white" />
            <div>
              <div className="font-semibold">
                Gate Pass {released.gatePassNo ?? 'Ready'} · EIR {released.eirNo ?? 'Issued'}
              </div>
              <div className="text-slate-500">
                Truck {released.truckNo} · Seal {released.sealNo} · Slot {released.appointmentSlot}
              </div>
            </div>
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
              label="Download Complete ZIP (All PDFs + Invoice + In/Out Photos)"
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

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-white px-4 py-3 text-xs dark:border-slate-700 dark:bg-slate-900">
                  <span className="text-slate-500">
                    Made a mistake on this Gate-Out? Reverse it to bring the container back into the yard.
                  </span>
                  <button
                    type="button"
                    disabled={cancellingId === released.visitId}
                    onClick={() => void handleUndoCompletedGateOut(released.visitId, released.containerNo)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 bg-red-50 px-3 py-1.5 font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    {cancellingId === released.visitId ? 'Cancelling…' : 'Cancel / Undo Gate-Out'}
                  </button>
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
                        onChange={(e) => handleSelectRoLine(e.target.value)}
                        className="h-11 w-full rounded-lg border border-slate-300 bg-white px-3 dark:border-slate-700 dark:bg-slate-800"
                      >
                        <option value="">Select Release Order line (optional)</option>
                        {openRoLines.map(({ ro, line }) => {
                          const expired = ro.valid_till < todayIst || ro.status === 'expired';
                          return (
                            <option key={line.id} value={line.id}>
                              {ro.number} · Booking {ro.booking_no || '—'} · {formatLineDisplayName(ro.line)} · {formatRoSizeTypeLabel(line.size_type)} Grade {line.grade} ({line.issued}/{line.qty} out){expired ? ' [EXPIRED]' : ''}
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
                          <span className="inline-flex flex-wrap items-center gap-2">
                            <Clock className="h-4 w-4" />
                            {isRoExpired
                              ? `Release blocked — ${roValidityLabel}`
                              : roValidityLabel}
                            {!isRoExpired && isEndingSoon(selectedRoEntry.ro.valid_till, todayIst, 3) && (
                              <span className="whitespace-nowrap rounded-md border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                                Ends {formatIstDdMmYyyy(selectedRoEntry.ro.valid_till)}
                              </span>
                            )}
                          </span>
                          <span className="font-mono-code text-[11px]">
                            {selectedRoEntry.ro.booking_no || selectedRoEntry.ro.number}
                          </span>
                        </div>
                        <div className="grid grid-cols-2 gap-3 rounded-lg bg-slate-50 p-3 sm:grid-cols-4 dark:bg-slate-800">
                          <div>
                            <span className="text-slate-500">Line:</span>{' '}
                            <strong>{formatLineDisplayName(selectedRoEntry.ro.line)}</strong>
                          </div>
                          <div>
                            <span className="text-slate-500">Type / Grade:</span>{' '}
                            <strong>{formatRoSizeTypeLabel(selectedRoEntry.line.size_type)} Grade {selectedRoEntry.line.grade}</strong>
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

              {/* STEP 2 — Pick Container (ALL Placed Containers · True FIFO) */}
              {step === 2 && (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-base font-semibold">
                      2. Pick Container (All Placed Containers · FIFO Oldest First)
                    </h2>
                    <span className="text-[11px] font-medium text-slate-500">
                      Showing {filteredPickList.length} of {pickList.length} placed containers
                    </span>
                  </div>

                  {/* Search + Filter Pills */}
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <div className="relative flex-1">
                      <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                      <input
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Search container no, slot (e.g. A-01), line, or status…"
                        className="h-9 w-full rounded-lg border border-slate-300 bg-white pl-8 pr-3 text-xs dark:border-slate-700 dark:bg-slate-800"
                      />
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => setStockFilter('all')}
                        className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold ${
                          stockFilter === 'all'
                            ? 'border-[#0A1628] bg-[#0A1628] text-white'
                            : 'border-slate-200 bg-white text-slate-600 hover:border-[#E88B2A] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                        }`}
                      >
                        All Placed ({filterCounts.all})
                      </button>
                      <button
                        type="button"
                        onClick={() => setStockFilter('ready')}
                        className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold ${
                          stockFilter === 'ready'
                            ? 'border-[#0A1628] bg-[#0A1628] text-white'
                            : 'border-slate-200 bg-white text-slate-600 hover:border-[#E88B2A] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                        }`}
                      >
                        Available / Allocated ({filterCounts.ready})
                      </button>
                      {selectedRoEntry && (
                        <button
                          type="button"
                          onClick={() => setStockFilter('ro')}
                          className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold ${
                            stockFilter === 'ro'
                              ? 'border-[#0A1628] bg-[#0A1628] text-white'
                              : 'border-slate-200 bg-white text-slate-600 hover:border-[#E88B2A] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                          }`}
                        >
                          Matches RO ({filterCounts.ro})
                        </button>
                      )}
                      {filterCounts.other > 0 && (
                        <button
                          type="button"
                          onClick={() => setStockFilter('other')}
                          className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold ${
                            stockFilter === 'other'
                              ? 'border-[#0A1628] bg-[#0A1628] text-white'
                              : 'border-slate-200 bg-white text-slate-600 hover:border-[#E88B2A] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                          }`}
                        >
                          Wash / M&amp;R / PTI / Hold ({filterCounts.other})
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="max-h-[420px] space-y-2 overflow-y-auto pr-1">
                    {filteredPickList.length === 0 ? (
                      <div className="rounded-lg border border-dashed border-slate-300 p-6 text-center text-slate-500">
                        {pickList.length === 0
                          ? 'No placed containers in yard right now.'
                          : 'No placed containers match your search or filter.'}
                      </div>
                    ) : (
                      filteredPickList.map((cand) => {
                        const c = cand.box;
                        const active = c.visit_id === visitId;
                        return (
                          <div
                            key={c.visit_id}
                            role="button"
                            tabIndex={0}
                            onClick={() => {
                              const sv = pendingGateOutByVisit.get(c.visit_id);
                              if (sv) applySurveyorGateOutDetails(sv, { force: true });
                              else setVisitId(c.visit_id);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                const sv = pendingGateOutByVisit.get(c.visit_id);
                                if (sv) applySurveyorGateOutDetails(sv, { force: true });
                                else setVisitId(c.visit_id);
                              }
                            }}
                            className={`flex cursor-pointer items-center justify-between gap-3 rounded-lg border p-3 ${
                              active
                                ? 'border-[#E88B2A] bg-amber-50/50 dark:bg-amber-950/25'
                                : 'border-slate-200 hover:border-slate-400 dark:border-slate-700'
                            }`}
                          >
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-mono-code text-sm font-bold">
                                  {formatContainerNo(c.container_no)}
                                </span>
                                <StatusChip status={c.status} />
                                <GradeChip grade={c.grade} />
                                {cand.compatible && selectedRoEntry && (
                                  <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800">
                                    Matches RO
                                  </span>
                                )}
                                {(outCounts[c.visit_id] ?? 0) > 0 && (
                                  <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-800">
                                    {outCounts[c.visit_id]}/8 Out photos
                                  </span>
                                )}
                                {pendingGateOutByVisit.has(c.visit_id) && (
                                  <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">
                                    Surveyor data ready
                                  </span>
                                )}
                              </div>
                              <div className="mt-1 text-slate-500">
                                {c.owner_name ?? '—'} · {c.size_ft ?? 20}&apos; · Gate-In{' '}
                                {formatIstDateTime(c.in_at).slice(0, 10)} ({c.dwell_days_ist}d dwell) ·{' '}
                                <span
                                  className={
                                    cand.isHold
                                      ? 'font-semibold text-red-600'
                                      : cand.tiersAbove === 0
                                        ? 'font-semibold text-emerald-700'
                                        : 'font-semibold text-amber-700'
                                  }
                                >
                                  {cand.pickStatus}
                                </span>
                              </div>
                            </div>
                            <div
                              className="flex shrink-0 items-center gap-1.5"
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
                        placeholder="e.g. XX-00-XX-0000"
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
                      Gate-Out Photos (8) →
                    </button>
                  </div>
                </>
              )}

              {/* STEP 4 — Click All 8 Gate-Out Photos */}
              {step === 4 && (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-base font-semibold">
                      4. Gate-Out Photos (8 Angles)
                    </h2>
                    <span className="text-[11px] text-slate-500">
                      Photos captured on the Surveyor app appear here automatically via live sync
                    </span>
                  </div>
                  <GateOutPhotoCaptureGrid
                    remotePhotos={realPhotos}
                    localOutPhotos={localOutPhotos}
                    syncing={syncingPhotos}
                    onStartGuided={startGuidedOutCapture}
                    onOpenCamera={(ang) => setCameraTarget(ang)}
                    onPickFile={(ang, file) => void handleStoreOutPhoto(ang, file, 'file')}
                    onSyncNow={() => void handleSyncOutPhotos()}
                  />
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

                  {/* Optional Custom Gate-Out Date & Time (IST) */}
                  <div className="rounded-xl border border-[#E2DBD0] bg-slate-50/80 p-3 dark:border-slate-700 dark:bg-slate-800/50">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <Clock className="h-3.5 w-3.5 text-[#E88B2A]" />
                        <span className="font-semibold text-[#0A1628] dark:text-slate-100">
                          Gate-Out Date &amp; Time (IST) — Optional
                        </span>
                      </div>
                      {customGateOutAt && (
                        <button
                          type="button"
                          onClick={() => setCustomGateOutAt('')}
                          className="text-[11px] font-semibold text-[#E88B2A] hover:underline"
                        >
                          Reset to current time
                        </button>
                      )}
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <input
                        type="datetime-local"
                        value={customGateOutAt}
                        onChange={(e) => setCustomGateOutAt(e.target.value)}
                        aria-label="Custom Gate-Out Date and Time (IST)"
                        className="font-mono-code h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                      />
                      <span className="text-[11px] text-slate-500">
                        {customGateOutAt
                          ? 'Selected IST time will be recorded as the Gate-Out timestamp (and storage cutoff).'
                          : 'Leave empty to use the current server time automatically.'}
                      </span>
                    </div>
                  </div>

                  {isRoExpired && (
                    <div className="rounded-lg border border-red-300 bg-red-50 p-3 font-semibold text-red-800">
                      Cannot release: Release Order has expired.
                    </div>
                  )}

                  <div className="flex flex-wrap justify-between gap-2 pt-2">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setStep(4)}
                        className="rounded-lg border border-slate-300 px-3 py-2 dark:border-slate-700"
                      >
                        ← Back to Photos
                      </button>
                      <button
                        type="button"
                        disabled={submitting || Boolean(cancellingId)}
                        onClick={() => {
                          if (activeOutSurveyId && selectedBox) {
                            void handleDeletePendingGateOut({
                              survey_id: activeOutSurveyId,
                              container_no: selectedBox.container_no,
                            });
                          } else {
                            const localCnt = Object.keys(localOutPhotos).length;
                            if (selectedBox || localCnt > 0) {
                              void logActivity(activeDepotId, {
                                surface: 'desk',
                                action: 'gate_out.draft_deleted',
                                severity: 'deleted',
                                containerNo: selectedBox?.container_no ?? null,
                                visitId: selectedBox?.visit_id ?? null,
                                photoCount: localCnt,
                                summary: `Discarded unsynced Gate-Out draft${selectedBox ? ` for ${formatContainerNo(selectedBox.container_no)}` : ''} (${localCnt} photo${localCnt === 1 ? '' : 's'})`,
                                detail: { stage: 'GATE_OUT', truck_no: truckNo || null },
                              });
                            }
                            setVisitId('');
                            setCustomGateOutAt('');
                            setStep(1);
                            setNoteMsg('Draft Gate-Out cleared.');
                          }
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-3 py-2 font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300"
                      >
                        <Trash2 className="h-3.5 w-3.5" /> Delete / Cancel
                      </button>
                    </div>
                    <button
                      type="button"
                      disabled={
                        !visitId ||
                        isRoExpired ||
                        submitting ||
                        selectedBox?.status === 'On hold' ||
                        (selectedCand !== null && selectedCand.tiersAbove > 0)
                      }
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

      <LiveCameraModal
        open={Boolean(cameraTarget)}
        angleLabel={cameraTarget ? `OUT · ${cameraTarget.label}` : ''}
        containerNo={selectedBox?.container_no ?? 'CONTAINER'}
        guidedStepLabel={
          guidedTotal > 0 ? `Photo ${guidedTotal - guidedQueue.length} of ${guidedTotal}` : undefined
        }
        onSkipAngle={guidedTotal > 0 ? advanceGuidedOut : undefined}
        onClose={() => {
          setCameraTarget(null);
          setGuidedQueue([]);
          setGuidedTotal(0);
        }}
        onCapturedBlob={async (blob, src) => {
          if (!cameraTarget) return;
          await handleStoreOutPhoto(cameraTarget, blob, src);
          if (guidedTotal > 0) advanceGuidedOut();
          else setCameraTarget(null);
        }}
      />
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
