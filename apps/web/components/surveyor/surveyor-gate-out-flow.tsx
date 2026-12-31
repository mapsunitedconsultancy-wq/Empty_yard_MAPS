'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Loader2,
  Search,
  Send,
  Trash2,
} from 'lucide-react';
import { waitForOutboxResult } from '@/components/billing/outbox-wait';
import { LiveCameraModal } from '@/components/gate/camera-photo-studio';
import {
  GateOutPhotoCaptureGrid,
  pickGateInAndOutPhotos,
  type LocalGateOutPhoto,
} from '@/components/gate/gate-out-photo-steps';
import { LocationChip } from '@/components/ui/location-chip';
import { GradeChip, StatusChip } from '@/components/ui/status-chip';
import {
  useContainerDetail,
  useDailyStock,
  useGateOutPhotoCounts,
  useReleaseOrders,
  useSlotStack,
} from '@/lib/data';
import { APPOINTMENT_SLOTS } from '@/lib/domain/appointments';
import { formatIstDateTime, isEndingSoon, istDateKey } from '@/lib/domain/dates';
import { encodeGateOutRemarks } from '@/lib/domain/gate-out-survey';
import { formatContainerNo, normalizeTruckNo } from '@/lib/domain/iso6346';
import {
  formatLineDisplayName,
  formatRoSizeTypeLabel,
  matchesRoLineType,
} from '@/lib/domain/lines';
import { FIXED_PHOTO_ANGLES } from '@/lib/domain/photo-angles';
import { formatIstDdMmYyyy } from '@/lib/domain/release-letter';
import {
  captureAndStorePhoto,
  drain,
  drainPhotoUploads,
  logActivity,
  releaseSurveyPhotos,
  syncSend,
  waitForSurveyPhotosSynced,
} from '@/lib/sync';

const STEP_LABELS = [
  '1. RO',
  '2. FIFO Box',
  '3. Check & Slot',
  '4. Out Photos',
  '5. Release',
] as const;

interface SurveyorGateOutFlowProps {
  depotId: string | null;
  gateName: string;
  laneName: string;
  displayName: string;
  onToast: (kind: 'ok' | 'err', msg: string) => void;
  onDoneHome: () => void;
}

interface DoneState {
  visitId: string;
  surveyId: string;
  surveyNumber: string | null;
  containerNo: string;
  orderRef: string;
  slotLabel: string;
  outPhotoCount: number;
  syncedPhotoCount: number;
  truckNo: string;
  sealNo: string;
  appointmentSlot: string;
}

export function SurveyorGateOutFlow({
  depotId,
  gateName,
  laneName,
  displayName,
  onToast,
  onDoneHome,
}: SurveyorGateOutFlowProps) {
  const queryClient = useQueryClient();
  const roQuery = useReleaseOrders(depotId);
  const stockQuery = useDailyStock(depotId);
  const slotsQuery = useSlotStack(depotId);
  const outCountsQuery = useGateOutPhotoCounts(depotId);

  const [step, setStep] = useState(1);
  const [roLineId, setRoLineId] = useState('');
  const [visitId, setVisitId] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [stockFilter, setStockFilter] = useState<'all' | 'ready' | 'ro' | 'other'>('all');
  const [truckNo, setTruckNo] = useState('');
  const [driverName, setDriverName] = useState('');
  const [driverMobile, setDriverMobile] = useState('');
  const [sealNo, setSealNo] = useState('');
  const [appointmentSlot, setAppointmentSlot] = useState<string>(APPOINTMENT_SLOTS[2]);
  const [remarks, setRemarks] = useState('');

  // Unique survey UUID per Gate-Out visit session so Gate-Out photos NEVER overwrite Gate-In photos
  const [outSurveyMap, setOutSurveyMap] = useState<Record<string, string>>({});
  const [localPhotosByVisit, setLocalPhotosByVisit] = useState<
    Record<string, Record<string, LocalGateOutPhoto>>
  >({});
  const [cameraTarget, setCameraTarget] = useState<{ code: string; label: string } | null>(null);
  const [guidedQueue, setGuidedQueue] = useState<Array<{ code: string; label: string }>>([]);
  const [guidedTotal, setGuidedTotal] = useState(0);
  const [syncingPhotos, setSyncingPhotos] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitNote, setSubmitNote] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [done, setDone] = useState<DoneState | null>(null);

  const createdUrlsRef = useRef<string[]>([]);
  useEffect(() => {
    const urls = createdUrlsRef.current;
    return () => {
      for (const u of urls) URL.revokeObjectURL(u);
    };
  }, []);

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

  const todayIst = istDateKey(new Date());
  const isRoExpired = Boolean(
    selectedRoEntry &&
      (selectedRoEntry.ro.status === 'cancelled' ||
        selectedRoEntry.ro.status === 'expired' ||
        selectedRoEntry.ro.valid_till < todayIst)
  );

  const roValidityLabel = useMemo(() => {
    if (!selectedRoEntry) return 'No Release Order selected';
    const validFmt =
      formatIstDdMmYyyy(selectedRoEntry.ro.valid_till) || selectedRoEntry.ro.valid_till;
    if (isRoExpired) return `Expired (${validFmt})`;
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
    : null;

  const stock = useMemo(() => stockQuery.data ?? [], [stockQuery.data]);
  const slots = useMemo(() => slotsQuery.data ?? [], [slotsQuery.data]);
  const outCounts = useMemo(() => outCountsQuery.data ?? {}, [outCountsQuery.data]);

  // All placed containers in yard (True FIFO: oldest Gate-In first, strict RO type/reefer matching)
  const pickList = useMemo(() => {
    const slotByCode = new Map(slots.map((s) => [s.code, s]));
    const reqGrade = selectedRoEntry?.line.grade;

    return stock
      .filter((b) => Boolean(b.slot_code))
      .map((b) => {
        const slot = b.slot_code ? slotByCode.get(b.slot_code) : undefined;
        const tiersAbove =
          slot && b.tier !== null ? slot.tiers.filter((t) => t.tier > b.tier!).length : 0;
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
        formatLineDisplayName(b.owner_name).toUpperCase().includes(q) ||
        (b.status ?? '').toUpperCase().includes(q) ||
        (b.grade ?? '').toUpperCase().includes(q)
      );
    });
  }, [pickList, stockFilter, selectedRoEntry, searchQuery]);

  function handleSelectRoLine(nextLineId: string) {
    setRoLineId(nextLineId);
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
      onToast(
        'ok',
        `FIFO box selected: ${formatContainerNo(best.box.container_no)} (${best.box.slot_code ?? '—'}${best.box.tier ? `-${best.box.tier}` : ''})`
      );
    }
  }

  const selectedCand = pickList.find((c) => c.box.visit_id === visitId) ?? null;
  const selectedBox = selectedCand?.box ?? null;

  const containerDetailQuery = useContainerDetail(depotId, selectedBox?.container_no ?? '');
  const remotePhotos = useMemo(
    () => containerDetailQuery.data?.photos ?? [],
    [containerDetailQuery.data?.photos]
  );

  const localOutPhotos = useMemo(
    () => (visitId ? (localPhotosByVisit[visitId] ?? {}) : {}),
    [localPhotosByVisit, visitId]
  );

  const activeOutSurveyId = useMemo(() => {
    if (!visitId) return '';
    return outSurveyMap[visitId] ?? '';
  }, [visitId, outSurveyMap]);

  // Keep Gate-Out photo sync badges live while on Step 4 (mirrors Desk Gate-Out / Gate-In).
  const syncedOutCount = useMemo(
    () =>
      pickGateInAndOutPhotos(remotePhotos, localOutPhotos).filter((p) => p.outRemoteSynced).length,
    [remotePhotos, localOutPhotos]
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

  async function refreshPhotos(targetContainerNo?: string) {
    if (!depotId) return;
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['gate-out-photo-counts', depotId] }),
      targetContainerNo
        ? queryClient.invalidateQueries({ queryKey: ['container-detail', depotId] })
        : Promise.resolve(),
    ]);
  }

  async function handleStoreOutPhoto(
    angle: { code: string; label: string },
    blob: Blob,
    source: 'desk_webcam' | 'phone' | 'file'
  ) {
    if (!depotId || !selectedBox) return;
    const srvId = getOrCreateOutSurveyId(selectedBox.visit_id);
    try {
      const res = await captureAndStorePhoto({
        file: blob,
        depotId,
        deviceId: null,
        surveyId: srvId,
        visitId: selectedBox.visit_id,
        slotCode: angle.code,
        slotLabel: `OUT · ${angle.label}`,
        containerNo: selectedBox.container_no,
        gateLabel: `${gateName} / ${laneName} (OUT)`,
        userName: displayName,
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
      onToast('ok', `${angle.label} saved (${Math.round(res.bytes / 1024)} KB) — syncing to Desk`);
      void drainPhotoUploads().then(() => {
        void drain();
        setTimeout(() => void refreshPhotos(selectedBox.container_no), 1500);
      });
    } catch (err) {
      onToast('err', err instanceof Error ? err.message : 'Failed to capture Gate-Out photo.');
    }
  }

  function startGuidedCapture() {
    if (!selectedBox) return;
    const pairs = pickGateInAndOutPhotos(remotePhotos, localOutPhotos);
    const missing = pairs.filter((p) => !p.outUrl).map((p) => ({ code: p.code, label: p.label }));
    const queue =
      missing.length > 0
        ? missing
        : FIXED_PHOTO_ANGLES.map((a) => ({ code: a.code, label: a.label }));
    const first = queue[0];
    if (!first) return;
    setGuidedTotal(queue.length);
    setGuidedQueue(queue.slice(1));
    setCameraTarget(first);
  }

  function advanceGuided() {
    const next = guidedQueue[0];
    if (next) {
      setGuidedQueue((q) => q.slice(1));
      setCameraTarget(next);
    } else {
      setCameraTarget(null);
      setGuidedTotal(0);
    }
  }

  async function handleSyncPhotosNow(): Promise<{ uploaded: number; failed: number; total: number }> {
    if (!selectedBox) return { uploaded: 0, failed: 0, total: 0 };
    const srvId = activeOutSurveyId;
    setSyncingPhotos(true);
    try {
      let result = { uploaded: 0, failed: 0, total: 0 };
      if (srvId) {
        result = await waitForSurveyPhotosSynced(srvId, { timeoutMs: 30_000 });
      } else {
        await drainPhotoUploads();
        await drain();
      }
      await refreshPhotos(selectedBox.container_no);
      if (result.failed > 0) {
        onToast('err', `${result.failed} photo(s) queued offline — will retry automatically.`);
      } else if (result.total > 0) {
        onToast('ok', `All ${result.uploaded}/${result.total} Gate-Out photos synced to Desk!`);
      }
      return result;
    } finally {
      setSyncingPhotos(false);
    }
  }

  const checks = [
    {
      label: selectedRoEntry
        ? `Order validity (${roValidityLabel})`
        : 'Release Order (Direct release / optional)',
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
        ? `Container grade matches RO (${selectedRoEntry.line.grade})`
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
      label: `Truck & 30-min gate window (${truckNo || 'optional'} · ${appointmentSlot})`,
      ok: Boolean(truckNo.trim() && appointmentSlot),
    },
  ];

  // Exact same submit & sync sequence as Gate-In "Submit to Desk":
  // 1. Release any held photos for this Gate-Out surveyId
  // 2. Submit survey.submit (kind: 'gate_out') with structured gate_out_meta and await outbox outcome
  // 3. Flush & wait for ALL captured Gate-Out photos + photo.attach to sync to Desk
  // 4. Refresh queries & show Submitted-to-Desk summary (Desk alone issues Gate-Out / GP / EIR / Invoice)
  async function handleSubmitToDesk() {
    if (!depotId || !selectedBox || submitting) return;
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const srvId = getOrCreateOutSurveyId(selectedBox.visit_id);
      const localCount = Object.keys(localOutPhotos).length;
      const pairsBefore = pickGateInAndOutPhotos(remotePhotos, localOutPhotos);
      const capturedTotal = pairsBefore.filter((p) => Boolean(p.outUrl)).length;

      setSubmitNote('Saving Gate-Out survey…');
      await releaseSurveyPhotos(srvId, selectedBox.visit_id);

      const cleanTruck = truckNo.trim() ? normalizeTruckNo(truckNo) : null;
      const cleanSeal = sealNo.trim() ? sealNo.trim().toUpperCase() : null;
      const cleanDriver = driverName.trim() || null;
      const cleanMobile = driverMobile.trim() || null;
      const surveyGrade =
        selectedBox.grade === 'A' ||
        selectedBox.grade === 'B' ||
        selectedBox.grade === 'C' ||
        selectedBox.grade === 'D'
          ? selectedBox.grade
          : 'B';

      const gateOutMeta = {
        release_order_line_id: roLineId || null,
        release_order_no: selectedRoEntry?.ro.number ?? null,
        truck_no: cleanTruck,
        driver_name: cleanDriver,
        driver_mobile: cleanMobile,
        seal_no: cleanSeal,
        appointment_slot: appointmentSlot,
      };

      const surveyCmdId = await syncSend(
        'survey.submit',
        {
          survey_id: srvId,
          visit_id: selectedBox.visit_id,
          container_no: selectedBox.container_no,
          kind: 'gate_out',
          mode: capturedTotal > 0 ? 'full' : 'quick',
          grade: surveyGrade,
          cleanliness: selectedBox.cleanliness || 'clean',
          seal_no: cleanSeal,
          signed_name: displayName,
          remarks: encodeGateOutRemarks(remarks, gateOutMeta),
          gate_out_meta: gateOutMeta,
        },
        { depotId }
      );

      void drain();
      const surveyRow = await waitForOutboxResult(surveyCmdId, 15_000);
      if (surveyRow?.state === 'needs_attention' || surveyRow?.state === 'rejected') {
        setErrorMsg(surveyRow.last_error ?? 'Gate-Out survey submission was rejected.');
        return;
      }
      const serverSurveyNo =
        typeof surveyRow?.result?.survey_number === 'string'
          ? surveyRow.result.survey_number
          : null;

      let syncRes = { uploaded: 0, failed: 0, total: localCount };
      if (localCount > 0) {
        setSubmitNote(`Syncing ${localCount} Gate-Out photo(s) to Desk…`);
        syncRes = await waitForSurveyPhotosSynced(srvId, { timeoutMs: 30_000 });
        if (syncRes.uploaded < localCount) {
          onToast(
            'err',
            `${syncRes.uploaded}/${localCount} photos synced — ${localCount - syncRes.uploaded} still retrying.`
          );
        }
      }

      void drain();
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['pending-surveyor-gateout', depotId] }),
        queryClient.invalidateQueries({ queryKey: ['gate-out-photo-counts', depotId] }),
        queryClient.invalidateQueries({ queryKey: ['container-detail', depotId] }),
        queryClient.invalidateQueries({ queryKey: ['surveys-list', depotId] }),
        queryClient.invalidateQueries({ queryKey: ['my-surveyor-history', depotId] }),
      ]);

      const remoteSyncedCount = pairsBefore.filter((p) => p.outRemoteSynced).length;
      const syncedTotal = Math.max(syncRes.uploaded, remoteSyncedCount);

      setDone({
        visitId: selectedBox.visit_id,
        surveyId: srvId,
        surveyNumber: serverSurveyNo,
        containerNo: selectedBox.container_no,
        orderRef: selectedRoEntry?.ro.number ?? 'Direct Release',
        slotLabel: selectedBox.slot_code
          ? `${selectedBox.slot_code}-${selectedBox.tier ?? 1}`
          : 'Yard',
        outPhotoCount: capturedTotal,
        syncedPhotoCount: Math.min(capturedTotal, syncedTotal),
        truckNo: cleanTruck || '—',
        sealNo: cleanSeal || '—',
        appointmentSlot,
      });

      onToast(
        'ok',
        `Submitted ${formatContainerNo(selectedBox.container_no)} to Desk for Gate-Out release!`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to submit Gate-Out to Desk.');
    } finally {
      setSubmitting(false);
      setSubmitNote(null);
    }
  }

  function resetAll() {
    if (done?.visitId) {
      setOutSurveyMap((prev) => {
        const next = { ...prev };
        delete next[done.visitId];
        return next;
      });
    }
    setStep(1);
    setRoLineId('');
    setVisitId('');
    setSearchQuery('');
    setStockFilter('all');
    setTruckNo('');
    setDriverName('');
    setDriverMobile('');
    setSealNo('');
    setRemarks('');
    setErrorMsg(null);
    setDone(null);
  }

  if (done) {
    return (
      <div className="space-y-3 rounded-2xl border border-emerald-300 bg-white p-4 text-xs">
        <div className="flex items-start gap-2.5">
          <CheckCircle2 className="mt-0.5 h-6 w-6 shrink-0 text-emerald-600" />
          <div>
            <div className="text-sm font-bold text-[#0A1628]">
              Submitted to Desk for Gate-Out Release
            </div>
            <div className="font-mono-code mt-0.5 text-[11px] text-slate-600">
              {formatContainerNo(done.containerNo)} · {done.slotLabel}
              {done.surveyNumber ? ` · ${done.surveyNumber}` : ''}
            </div>
            <div className="mt-1 text-[11px] font-semibold text-emerald-700">
              Gate-Out photos synced to Desk: {done.syncedPhotoCount}/{done.outPhotoCount} captured
            </div>
          </div>
        </div>

        <div className="space-y-1 rounded-xl border border-[#E2DBD0] bg-[#F9F7F3] p-3 text-[11px]">
          <div className="flex justify-between gap-2">
            <span className="text-slate-500">Release Order</span>
            <span className="font-mono-code font-semibold">{done.orderRef}</span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-slate-500">Truck / Window</span>
            <span className="font-mono-code">
              {done.truckNo} · {done.appointmentSlot}
            </span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-slate-500">Export Seal</span>
            <span className="font-mono-code">{done.sealNo}</span>
          </div>
        </div>

        <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-[11px] text-amber-900">
          Ready in <strong>Gate-Out Desk → Pending from Surveyor</strong>. The Desk team will review
          all details and photos, then issue the Gate Pass, EIR-Out, and Charges Invoice.
        </div>

        <div className="grid grid-cols-2 gap-2 pt-1">
          <button
            type="button"
            disabled={cancelling}
            onClick={resetAll}
            className="h-11 rounded-xl border border-slate-300 font-semibold disabled:opacity-50"
          >
            New Gate-Out
          </button>
          <button
            type="button"
            disabled={cancelling}
            onClick={onDoneHome}
            className="h-11 rounded-xl bg-[#E88B2A] font-bold text-[#0A1628] disabled:opacity-50"
          >
            Back Home
          </button>
        </div>

        <button
          type="button"
          disabled={cancelling}
          onClick={async () => {
            if (!depotId || !done.surveyId) return;
            const ok = window.confirm(
              `Delete this submitted Gate-Out survey for ${formatContainerNo(done.containerNo)}? It will be removed from the Desk queue.`
            );
            if (!ok) return;
            setCancelling(true);
            try {
              const cmdId = await syncSend(
                'survey.cancel',
                { survey_id: done.surveyId, reason: 'Deleted by surveyor after submit' },
                { depotId }
              );
              void drain();
              const res = await waitForOutboxResult(cmdId, 12_000);
              if (res?.state === 'rejected' || res?.state === 'needs_attention') {
                onToast('err', res.last_error ?? 'Could not delete survey.');
                return;
              }
              void logActivity(depotId, {
                surface: 'surveyor',
                action: 'gate_out_survey.deleted_after_submit',
                severity: 'deleted',
                containerNo: done.containerNo,
                visitId: done.visitId,
                surveyId: done.surveyId,
                photoCount: done.outPhotoCount,
                summary: `Surveyor deleted submitted Gate-Out survey for ${formatContainerNo(done.containerNo)} (${done.outPhotoCount} photos)`,
                detail: { reason: 'Deleted by surveyor after submit' },
              });
              await Promise.all([
                queryClient.invalidateQueries({ queryKey: ['pending-surveyor-gateout', depotId] }),
                queryClient.invalidateQueries({ queryKey: ['surveys-list', depotId] }),
                queryClient.invalidateQueries({ queryKey: ['my-surveyor-history', depotId] }),
              ]);
              onToast('ok', 'Submitted Gate-Out survey deleted.');
              resetAll();
            } finally {
              setCancelling(false);
            }
          }}
          className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-xl border border-red-300 bg-red-50 text-xs font-semibold text-red-700 disabled:opacity-50"
        >
          <Trash2 className="h-3.5 w-3.5" />
          {cancelling ? 'Deleting…' : 'Delete / Undo This Survey'}
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-3 text-xs">
      {/* Compact 5-Step Pill Bar */}
      <div className="flex gap-1 overflow-x-auto pb-1">
        {STEP_LABELS.map((lbl, idx) => (
          <button
            key={lbl}
            type="button"
            onClick={() => {
              if (idx + 1 > 2 && !selectedBox) return;
              setStep(idx + 1);
            }}
            className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1.5 text-[10px] font-bold whitespace-nowrap ${
              step === idx + 1
                ? 'bg-[#0A1628] text-white'
                : idx + 1 < step
                  ? 'bg-emerald-100 text-emerald-800'
                  : 'border border-[#E2DBD0] bg-white text-slate-500'
            }`}
          >
            {idx + 1 < step && <Check className="h-3 w-3" />}
            {lbl}
          </button>
        ))}
      </div>

      {errorMsg && (
        <div className="flex items-start gap-2 rounded-xl border border-red-300 bg-red-50 p-3 text-[11px] font-medium text-red-800">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      <div className="space-y-3 rounded-2xl border border-[#E2DBD0] bg-white p-3.5">
        {/* STEP 1 — Release Order */}
        {step === 1 && (
          <>
            <div className="text-sm font-bold">1. Select Release Order</div>
            <p className="text-[11px] text-slate-500">
              Choose an open Release Order line (optional for direct release).
            </p>
            <select
              value={roLineId}
              onChange={(e) => handleSelectRoLine(e.target.value)}
              className="h-11 w-full rounded-xl border border-slate-300 bg-white px-2.5"
            >
              <option value="">Direct Release (no RO selected)</option>
              {openRoLines.map(({ ro, line }) => {
                const expired = ro.valid_till < todayIst || ro.status === 'expired';
                return (
                  <option key={line.id} value={line.id}>
                    {ro.number} · {formatLineDisplayName(ro.line)} ·{' '}
                    {formatRoSizeTypeLabel(line.size_type)} Grade {line.grade} (
                    {line.qty - line.issued} left){expired ? ' [EXPIRED]' : ''}
                  </option>
                );
              })}
            </select>

            {selectedRoEntry && (
              <>
                <div
                  className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border p-2.5 text-[11px] font-semibold ${
                    isRoExpired
                      ? 'border-red-300 bg-red-50 text-red-800'
                      : 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  }`}
                >
                  <span className="inline-flex flex-wrap items-center gap-1.5">
                    <Clock className="h-3.5 w-3.5" />
                    {isRoExpired ? `Expired — ${roValidityLabel}` : roValidityLabel}
                    {!isRoExpired && isEndingSoon(selectedRoEntry.ro.valid_till, todayIst, 3) && (
                      <span className="rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[10px] text-amber-800">
                        Ends {formatIstDdMmYyyy(selectedRoEntry.ro.valid_till)}
                      </span>
                    )}
                  </span>
                  <span className="font-mono-code">
                    {selectedRoEntry.ro.booking_no || selectedRoEntry.ro.number}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2 rounded-xl bg-[#F9F7F3] p-2.5 text-[11px]">
                  <div>
                    <span className="text-slate-500">Line:</span>{' '}
                    <strong>{formatLineDisplayName(selectedRoEntry.ro.line)}</strong>
                  </div>
                  <div>
                    <span className="text-slate-500">Type / Grade:</span>{' '}
                    <strong>
                      {formatRoSizeTypeLabel(selectedRoEntry.line.size_type)}{' '}
                      {selectedRoEntry.line.grade}
                    </strong>
                  </div>
                  <div>
                    <span className="text-slate-500">Balance:</span>{' '}
                    <strong className="font-mono-code">{balanceLeft}</strong>
                  </div>
                  <div className="truncate">
                    <span className="text-slate-500">Exporter:</span>{' '}
                    <strong>
                      {selectedRoEntry.ro.exporter?.short_name ??
                        selectedRoEntry.ro.exporter?.name ??
                        '—'}
                    </strong>
                  </div>
                </div>
              </>
            )}

            <button
              type="button"
              onClick={() => setStep(2)}
              className="h-12 w-full rounded-xl bg-[#E88B2A] font-bold text-[#0A1628]"
            >
              Next: Pick Container (FIFO) →
            </button>
          </>
        )}

        {/* STEP 2 — Pick Container FIFO */}
        {step === 2 && (
          <>
            <div className="flex items-center justify-between gap-2">
              <div className="text-sm font-bold">2. Pick Container (FIFO)</div>
              <span className="text-[10px] font-medium text-slate-500">
                {filteredPickList.length}/{pickList.length} placed
              </span>
            </div>

            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search container no, slot, line, status…"
                className="h-10 w-full rounded-xl border border-slate-300 bg-white pr-3 pl-8"
              />
            </div>

            <div className="flex flex-wrap gap-1">
              <button
                type="button"
                onClick={() => setStockFilter('all')}
                className={`rounded-lg border px-2 py-1 text-[10px] font-semibold ${
                  stockFilter === 'all'
                    ? 'border-[#0A1628] bg-[#0A1628] text-white'
                    : 'border-slate-200 bg-white text-slate-600'
                }`}
              >
                All ({filterCounts.all})
              </button>
              <button
                type="button"
                onClick={() => setStockFilter('ready')}
                className={`rounded-lg border px-2 py-1 text-[10px] font-semibold ${
                  stockFilter === 'ready'
                    ? 'border-[#0A1628] bg-[#0A1628] text-white'
                    : 'border-slate-200 bg-white text-slate-600'
                }`}
              >
                Ready ({filterCounts.ready})
              </button>
              {selectedRoEntry && (
                <button
                  type="button"
                  onClick={() => setStockFilter('ro')}
                  className={`rounded-lg border px-2 py-1 text-[10px] font-semibold ${
                    stockFilter === 'ro'
                      ? 'border-[#0A1628] bg-[#0A1628] text-white'
                      : 'border-slate-200 bg-white text-slate-600'
                  }`}
                >
                  Matches RO ({filterCounts.ro})
                </button>
              )}
              {filterCounts.other > 0 && (
                <button
                  type="button"
                  onClick={() => setStockFilter('other')}
                  className={`rounded-lg border px-2 py-1 text-[10px] font-semibold ${
                    stockFilter === 'other'
                      ? 'border-[#0A1628] bg-[#0A1628] text-white'
                      : 'border-slate-200 bg-white text-slate-600'
                  }`}
                >
                  Other ({filterCounts.other})
                </button>
              )}
            </div>

            <div className="max-h-72 space-y-2 overflow-y-auto pr-0.5">
              {filteredPickList.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-300 p-4 text-center text-slate-400">
                  No placed containers found.
                </div>
              ) : (
                filteredPickList.map((cand) => {
                  const c = cand.box;
                  const active = c.visit_id === visitId;
                  const outN = outCounts[c.visit_id] ?? 0;
                  return (
                    <button
                      key={c.visit_id}
                      type="button"
                      onClick={() => setVisitId(c.visit_id)}
                      className={`w-full rounded-xl border p-2.5 text-left ${
                        active ? 'border-[#E88B2A] bg-amber-50/60' : 'border-slate-200 bg-white'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1">
                        <span className="font-mono-code text-sm font-bold">
                          {formatContainerNo(c.container_no)}
                        </span>
                        <LocationChip slotCode={c.slot_code} tier={c.tier} />
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-1">
                        <GradeChip grade={c.grade} />
                        <StatusChip status={c.status} />
                        {cand.compatible && selectedRoEntry && (
                          <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800">
                            Matches RO
                          </span>
                        )}
                        {outN > 0 && (
                          <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-800">
                            {outN}/8 Out photos
                          </span>
                        )}
                      </div>
                      <div className="mt-1 text-[10px] text-slate-500">
                        {formatLineDisplayName(c.owner_name)} · {c.size_ft ?? 20}&apos; · In{' '}
                        {formatIstDateTime(c.in_at).slice(0, 10)} ({c.dwell_days_ist}d) ·{' '}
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
                    </button>
                  );
                })
              )}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setStep(1)}
                className="h-11 rounded-xl border border-slate-300 font-semibold"
              >
                ← Back
              </button>
              <button
                type="button"
                disabled={!selectedBox}
                onClick={() => setStep(3)}
                className="h-11 rounded-xl bg-[#E88B2A] font-bold text-[#0A1628] disabled:opacity-45"
              >
                Next: Check &amp; Slot →
              </button>
            </div>
          </>
        )}

        {/* STEP 3 — Check & Slot */}
        {step === 3 && selectedBox && (
          <>
            <div className="flex items-center justify-between gap-2">
              <div className="text-sm font-bold">3. Check &amp; Slot</div>
              <button
                type="button"
                onClick={() => setStep(2)}
                className="rounded-lg border border-slate-300 px-2 py-1 text-[10px] font-semibold"
              >
                Change box
              </button>
            </div>

            <div className="rounded-xl border border-[#E2DBD0] bg-[#F9F7F3] p-2.5 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono-code font-bold">
                  {formatContainerNo(selectedBox.container_no)}
                </span>
                <LocationChip slotCode={selectedBox.slot_code} tier={selectedBox.tier} />
              </div>
              <div className="mt-0.5 text-slate-600">
                {formatLineDisplayName(selectedBox.owner_name)} · Grade {selectedBox.grade ?? '—'}{' '}
                · {selectedBox.status} · Dwell {selectedBox.dwell_days_ist}d
              </div>
            </div>

            <div className="space-y-1.5">
              {checks.map((ck) => (
                <div
                  key={ck.label}
                  className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 px-2.5 py-2 text-[11px]"
                >
                  <span>{ck.label}</span>
                  {ck.ok ? (
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                  ) : (
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                  )}
                </div>
              ))}
            </div>

            <div className="space-y-2 pt-1">
              <input
                value={truckNo}
                onChange={(e) => setTruckNo(e.target.value.toUpperCase())}
                placeholder="Truck No (e.g. GJ12AT5432)"
                className="font-mono-code h-11 w-full rounded-xl border border-slate-300 px-3"
              />
              <input
                value={driverName}
                onChange={(e) => setDriverName(e.target.value)}
                placeholder="Driver Name"
                className="h-11 w-full rounded-xl border border-slate-300 px-3"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  value={driverMobile}
                  onChange={(e) => setDriverMobile(e.target.value)}
                  placeholder="Driver Mobile"
                  className="font-mono-code h-11 w-full rounded-xl border border-slate-300 px-3"
                />
                <input
                  value={sealNo}
                  onChange={(e) => setSealNo(e.target.value.toUpperCase())}
                  placeholder="Export Seal No"
                  className="font-mono-code h-11 w-full rounded-xl border border-slate-300 px-3"
                />
              </div>
              <select
                value={appointmentSlot}
                onChange={(e) => setAppointmentSlot(e.target.value)}
                className="font-mono-code h-11 w-full rounded-xl border border-slate-300 bg-white px-3"
              >
                {APPOINTMENT_SLOTS.map((sl) => (
                  <option key={sl} value={sl}>
                    Gate Window: {sl}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setStep(2)}
                className="h-11 rounded-xl border border-slate-300 font-semibold"
              >
                ← Back
              </button>
              <button
                type="button"
                onClick={() => setStep(4)}
                className="h-11 rounded-xl bg-[#E88B2A] font-bold text-[#0A1628]"
              >
                Next: Out Photos →
              </button>
            </div>
          </>
        )}

        {/* STEP 4 — Gate-Out Photos (8 Angles) */}
        {step === 4 && selectedBox && (
          <>
            <div className="text-sm font-bold">4. Gate-Out Photos (8 Angles)</div>
            <GateOutPhotoCaptureGrid
              compact
              remotePhotos={remotePhotos}
              localOutPhotos={localOutPhotos}
              syncing={syncingPhotos}
              onStartGuided={startGuidedCapture}
              onOpenCamera={(ang) => setCameraTarget(ang)}
              onPickFile={(ang, file) => void handleStoreOutPhoto(ang, file, 'file')}
              onSyncNow={() => void handleSyncPhotosNow()}
            />
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setStep(3)}
                className="h-11 rounded-xl border border-slate-300 font-semibold"
              >
                ← Back
              </button>
              <button
                type="button"
                onClick={() => setStep(5)}
                className="h-11 rounded-xl bg-[#E88B2A] font-bold text-[#0A1628]"
              >
                Next: Release →
              </button>
            </div>
          </>
        )}

        {/* STEP 5 — Release (Submit to Desk ONLY) */}
        {step === 5 && selectedBox && (
          <>
            <div className="text-sm font-bold">5. Release — Submit to Desk</div>

            <div className="rounded-xl border border-amber-200 bg-amber-50 p-2.5 text-[11px] text-amber-900">
              Only the <strong>Desk</strong> can issue Gate-Out, Gate Pass, EIR-Out, and Invoice.
              Submitting sends this full survey and all captured Gate-Out photos to the Desk queue.
            </div>

            <div className="space-y-1.5 rounded-xl border border-[#E2DBD0] bg-[#F9F7F3] p-3 text-[11px]">
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Release Order</span>
                <span className="font-mono-code font-semibold">
                  {selectedRoEntry?.ro.number ?? 'Direct Release'}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Container</span>
                <span className="font-mono-code font-bold">
                  {formatContainerNo(selectedBox.container_no)}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Slot</span>
                <span className="font-mono-code font-semibold">
                  {selectedBox.slot_code ? `${selectedBox.slot_code}-${selectedBox.tier ?? 1}` : 'Yard'}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Truck / Window</span>
                <span className="font-mono-code">
                  {truckNo || '—'} · {appointmentSlot}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Driver</span>
                <span>
                  {driverName || '—'}
                  {driverMobile ? ` · ${driverMobile}` : ''}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Export Seal</span>
                <span className="font-mono-code">{sealNo || '—'}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Gate-Out Photos</span>
                <span className="font-semibold text-emerald-700">
                  {
                    pickGateInAndOutPhotos(remotePhotos, localOutPhotos).filter((p) =>
                      Boolean(p.outUrl)
                    ).length
                  }{' '}
                  / 8 captured
                </span>
              </div>
            </div>

            <textarea
              rows={2}
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              placeholder="Optional surveyor remarks for Desk…"
              className="w-full rounded-xl border border-slate-300 p-2.5 text-xs"
            />

            {submitNote && (
              <div className="flex items-center gap-2 rounded-lg bg-amber-50 p-2.5 text-[11px] font-medium text-amber-900">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#E88B2A]" />
                {submitNote}
              </div>
            )}

            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleSubmitToDesk()}
              className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#E88B2A] font-bold text-[#0A1628] disabled:opacity-50"
            >
              {submitting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Send className="h-4 w-4" />
              )}
              {submitting ? submitNote || 'Submitting to Desk…' : 'Submit to Desk'}
            </button>

            <button
              type="button"
              disabled={submitting}
              onClick={() => setStep(4)}
              className="h-10 w-full rounded-xl border border-slate-300 font-semibold disabled:opacity-50"
            >
              ← Back to Gate-Out Photos
            </button>
          </>
        )}
      </div>

      {/* Guided / Single-Angle Rear Camera Modal */}
      <LiveCameraModal
        open={Boolean(cameraTarget)}
        angleLabel={cameraTarget ? `OUT · ${cameraTarget.label}` : ''}
        containerNo={selectedBox?.container_no ?? 'CONTAINER'}
        guidedStepLabel={
          guidedTotal > 0 ? `Photo ${guidedTotal - guidedQueue.length} of ${guidedTotal}` : undefined
        }
        onSkipAngle={guidedTotal > 0 ? advanceGuided : undefined}
        onClose={() => {
          setCameraTarget(null);
          setGuidedQueue([]);
          setGuidedTotal(0);
        }}
        onCapturedBlob={async (blob, src) => {
          if (!cameraTarget) return;
          await handleStoreOutPhoto(cameraTarget, blob, src === 'file' ? 'file' : 'phone');
          if (guidedTotal > 0) advanceGuided();
          else setCameraTarget(null);
        }}
      />
    </div>
  );
}
