'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Archive,
  Check,
  CheckCircle2,
  ClipboardCheck,
  FileText,
  Loader2,
  Printer,
  Search,
  Send,
} from 'lucide-react';
import { waitForOutboxResult } from '@/components/billing/outbox-wait';
import { LiveCameraModal } from '@/components/gate/camera-photo-studio';
import {
  GateOutEightAngleCompare,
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
import { formatIstDateTime, istDateKey } from '@/lib/domain/dates';
import { formatContainerNo, normalizeTruckNo } from '@/lib/domain/iso6346';
import { FIXED_PHOTO_ANGLES } from '@/lib/domain/photo-angles';
import {
  captureAndStorePhoto,
  drain,
  drainPhotoUploads,
  syncSend,
  waitForSurveyPhotosSynced,
} from '@/lib/sync';

const STEP_LABELS = [
  '1. RO',
  '2. FIFO Box',
  '3. Checks',
  '4. 8 Photos',
  '5. Compare',
  '6. Release',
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
  mode: 'desk' | 'released';
  visitId: string;
  containerNo: string;
  slotLabel: string;
  outPhotoCount: number;
  syncedPhotoCount: number;
  gatePassNo: string | null;
  eirNo: string | null;
  statementNo: string | null;
  truckNo: string;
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
  const [truckNo, setTruckNo] = useState('');
  const [driverName, setDriverName] = useState('');
  const [driverMobile, setDriverMobile] = useState('');
  const [sealNo, setSealNo] = useState('');
  const [appointmentSlot, setAppointmentSlot] = useState<string>(APPOINTMENT_SLOTS[2]);

  // Unique survey/owner UUID per Gate-Out visit session so Gate-Out photos NEVER overwrite Gate-In photos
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
  const [lightbox, setLightbox] = useState<{ url: string; label: string } | null>(null);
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

  const stock = useMemo(() => stockQuery.data ?? [], [stockQuery.data]);
  const slots = useMemo(() => slotsQuery.data ?? [], [slotsQuery.data]);
  const outCounts = useMemo(() => outCountsQuery.data ?? {}, [outCountsQuery.data]);

  const pickList = useMemo(() => {
    const slotByCode = new Map(slots.map((s) => [s.code, s]));
    const reqSize = selectedRoEntry ? Number(selectedRoEntry.line.size_type) : null;
    const reqGrade = selectedRoEntry?.line.grade;

    return stock
      .filter((b) => Boolean(b.slot_code))
      .map((b) => {
        const slot = b.slot_code ? slotByCode.get(b.slot_code) : undefined;
        const tiersAbove =
          slot && b.tier !== null ? slot.tiers.filter((t) => t.tier > b.tier!).length : 0;
        const compatible =
          (!reqSize || b.size_ft === reqSize) &&
          (!reqGrade || reqGrade === 'ANY' || (b.grade ?? '') === reqGrade) &&
          (!selectedRoEntry || b.owner_party_id === selectedRoEntry.ro.line_id);
        return { box: b, tiersAbove, compatible, isHold: b.status === 'On hold' };
      })
      .sort((a, b) => {
        if (selectedRoEntry && a.compatible !== b.compatible) return a.compatible ? -1 : 1;
        return new Date(a.box.in_at).getTime() - new Date(b.box.in_at).getTime();
      });
  }, [stock, slots, selectedRoEntry]);

  const filteredPickList = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return pickList;
    return pickList.filter(
      (c) =>
        c.box.container_no.toLowerCase().includes(q) ||
        (c.box.slot_code ?? '').toLowerCase().includes(q) ||
        (c.box.owner_name ?? '').toLowerCase().includes(q)
    );
  }, [pickList, searchQuery]);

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
    const queue = missing.length > 0 ? missing : FIXED_PHOTO_ANGLES.map((a) => ({ code: a.code, label: a.label }));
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
        result = await waitForSurveyPhotosSynced(srvId, { timeoutMs: 25_000 });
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

  async function handleSendToDesk() {
    if (!depotId || !selectedBox || submitting) return;
    setErrorMsg(null);
    setSubmitting(true);
    try {
      setSubmitNote('Syncing Gate-Out photos to Desk…');
      const syncRes = await handleSyncPhotosNow();

      setSubmitNote('Saving truck & Gate-Out details…');
      if (truckNo.trim() || driverName.trim() || sealNo.trim()) {
        const updId = await syncSend(
          'gate.details_update',
          {
            visit_id: selectedBox.visit_id,
            truck_no: truckNo.trim() ? normalizeTruckNo(truckNo) : null,
            driver_name: driverName.trim() || null,
            driver_mobile: driverMobile.trim() || null,
            seal_no: sealNo.trim().toUpperCase() || null,
          },
          { depotId }
        );
        void drain();
        await waitForOutboxResult(updId, 8_000);
      }

      const pairs = pickGateInAndOutPhotos(remotePhotos, localOutPhotos);
      const outCount = pairs.filter((p) => Boolean(p.outUrl)).length;

      setDone({
        mode: 'desk',
        visitId: selectedBox.visit_id,
        containerNo: selectedBox.container_no,
        slotLabel: selectedBox.slot_code
          ? `${selectedBox.slot_code}-${selectedBox.tier ?? 1}`
          : 'Yard',
        outPhotoCount: outCount,
        syncedPhotoCount: Math.max(syncRes.uploaded, pairs.filter((p) => p.outRemoteSynced).length),
        gatePassNo: null,
        eirNo: null,
        statementNo: null,
        truckNo: normalizeTruckNo(truckNo) || '—',
      });
      onToast('ok', 'Gate-Out photos & details sent to Desk!');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to send Gate-Out to Desk.');
    } finally {
      setSubmitting(false);
      setSubmitNote(null);
    }
  }

  async function handleReleaseNow() {
    if (!depotId || !selectedBox || submitting) return;
    setErrorMsg(null);
    if (isRoExpired) {
      setErrorMsg('Cannot release: Release Order has expired.');
      return;
    }
    if (selectedBox.status === 'On hold') {
      setErrorMsg('Cannot release: Container is On hold.');
      return;
    }
    if (selectedCand && selectedCand.tiersAbove > 0) {
      setErrorMsg(
        `Cannot release: ${selectedCand.tiersAbove} box(es) sit above ${selectedBox.slot_code}-${selectedBox.tier}.`
      );
      return;
    }

    setSubmitting(true);
    try {
      setSubmitNote('Syncing Gate-Out photos to Desk…');
      const syncRes = await handleSyncPhotosNow();

      setSubmitNote('Completing Gate-Out release…');
      const outCmdId = await syncSend(
        'gate.out_complete',
        {
          visit_id: selectedBox.visit_id,
          release_order_line_id: roLineId || null,
          truck_no: normalizeTruckNo(truckNo),
          driver_name: driverName.trim(),
          driver_mobile: driverMobile.trim() || null,
          gate: `${gateName} (Out)`,
          lane: appointmentSlot,
        },
        { depotId }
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

      let statementNo: string | null = null;
      if (outRow?.state === 'applied') {
        const csCmdId = await syncSend(
          'docs.charges_statement',
          { visit_id: selectedBox.visit_id },
          { depotId, dependsOn: [outCmdId] }
        );
        void drain();
        const csRow = await waitForOutboxResult(csCmdId, 10_000);
        if (csRow?.state === 'applied' && typeof csRow.result?.number === 'string') {
          statementNo = csRow.result.number;
        }
      }

      const pairs = pickGateInAndOutPhotos(remotePhotos, localOutPhotos);
      setDone({
        mode: 'released',
        visitId: selectedBox.visit_id,
        containerNo: selectedBox.container_no,
        slotLabel: selectedBox.slot_code
          ? `${selectedBox.slot_code}-${selectedBox.tier ?? 1}`
          : 'Released',
        outPhotoCount: pairs.filter((p) => Boolean(p.outUrl)).length,
        syncedPhotoCount: Math.max(syncRes.uploaded, pairs.filter((p) => p.outRemoteSynced).length),
        gatePassNo: gpNo,
        eirNo,
        statementNo,
        truckNo: normalizeTruckNo(truckNo) || '—',
      });

      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['daily-stock', depotId] }),
        queryClient.invalidateQueries({ queryKey: ['slot-stack', depotId] }),
        queryClient.invalidateQueries({ queryKey: ['release-orders', depotId] }),
        queryClient.invalidateQueries({ queryKey: ['gate-out-photo-counts', depotId] }),
      ]);
    } finally {
      setSubmitting(false);
      setSubmitNote(null);
    }
  }

  function resetAll() {
    setStep(1);
    setRoLineId('');
    setVisitId('');
    setTruckNo('');
    setDriverName('');
    setDriverMobile('');
    setSealNo('');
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
              {done.mode === 'released'
                ? 'Container Released & Documents Ready'
                : 'Sent to Desk for Gate-Out Release'}
            </div>
            <div className="font-mono-code mt-0.5 text-[11px] text-slate-600">
              {formatContainerNo(done.containerNo)} · {done.slotLabel} · Truck {done.truckNo}
            </div>
            <div className="mt-1 text-[11px] text-emerald-700 font-semibold">
              Gate-Out photos synced to Desk: {done.syncedPhotoCount}/{done.outPhotoCount} captured
            </div>
          </div>
        </div>

        {done.mode === 'released' && (
          <div className="grid grid-cols-1 gap-2">
            {done.gatePassNo && (
              <a
                href={`/api/docs/gatepass/${encodeURIComponent(done.gatePassNo)}?download=1`}
                className="inline-flex h-11 items-center justify-center gap-1.5 rounded-xl bg-[#0A1628] px-3 text-xs font-semibold text-white"
              >
                <Printer className="h-4 w-4 text-[#E88B2A]" /> Gate Pass ({done.gatePassNo})
              </a>
            )}
            {done.eirNo && (
              <a
                href={`/api/docs/eir/${encodeURIComponent(done.eirNo)}?download=1`}
                className="inline-flex h-11 items-center justify-center gap-1.5 rounded-xl border border-slate-300 px-3 text-xs font-semibold text-[#0A1628]"
              >
                <FileText className="h-4 w-4" /> EIR ({done.eirNo})
              </a>
            )}
            <a
              href={`/api/docs/charges-statement/${encodeURIComponent(done.visitId)}?download=1`}
              className="inline-flex h-11 items-center justify-center gap-1.5 rounded-xl border border-slate-300 px-3 text-xs font-semibold text-[#0A1628]"
            >
              <ClipboardCheck className="h-4 w-4" /> Charges Statement{' '}
              {done.statementNo ? `(${done.statementNo})` : ''}
            </a>
            <a
              href={`/api/docs/container-bundle/${encodeURIComponent(done.visitId)}`}
              className="inline-flex h-11 items-center justify-center gap-1.5 rounded-xl bg-[#2C7A72] px-3 text-xs font-semibold text-white"
            >
              <Archive className="h-4 w-4" /> Complete ZIP (PDFs + Invoice + In/Out Photos)
            </a>
          </div>
        )}

        <div className="grid grid-cols-2 gap-2 pt-1">
          <button
            type="button"
            onClick={resetAll}
            className="h-11 rounded-xl border border-slate-300 font-semibold"
          >
            New Gate-Out
          </button>
          <button
            type="button"
            onClick={onDoneHome}
            className="h-11 rounded-xl bg-[#E88B2A] font-bold text-[#0A1628]"
          >
            Back Home
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3 text-xs">
      {/* Compact 6-Step Pill Bar */}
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
        {/* STEP 1 — Select Release Order */}
        {step === 1 && (
          <>
            <div className="text-sm font-bold">1. Select Release Order</div>
            <p className="text-[11px] text-slate-500">
              Choose an open Release Order line (optional for direct release).
            </p>
            <select
              value={roLineId}
              onChange={(e) => setRoLineId(e.target.value)}
              className="h-11 w-full rounded-xl border border-slate-300 bg-white px-2.5"
            >
              <option value="">Direct Release (no RO selected)</option>
              {openRoLines.map(({ ro, line }) => (
                <option key={line.id} value={line.id}>
                  {ro.number} · {ro.line?.short_name ?? ro.line?.name ?? 'Line'} · {line.size_type}′ ·{' '}
                  {line.grade} · {line.qty - line.issued} left
                </option>
              ))}
            </select>
            {isRoExpired && selectedRoEntry && (
              <div className="rounded-lg border border-red-200 bg-red-50 p-2 text-[11px] font-semibold text-red-700">
                Release Order expired on {selectedRoEntry.ro.valid_till}.
              </div>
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
            <div className="text-sm font-bold">2. Pick Container (FIFO)</div>
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search container no, slot, line…"
                className="h-10 w-full rounded-xl border border-slate-300 bg-white pr-3 pl-8"
              />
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
                        {outN > 0 && (
                          <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-800">
                            {outN}/8 Out photos
                          </span>
                        )}
                      </div>
                      <div className="mt-1 text-[10px] text-slate-500">
                        {c.owner_name ?? '—'} · In {formatIstDateTime(c.in_at).slice(0, 10)} ({c.dwell_days_ist}d) ·{' '}
                        {cand.tiersAbove > 0 ? `${cand.tiersAbove} above` : 'Top tier'}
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
                Next: Checks &amp; Slot →
              </button>
            </div>
          </>
        )}

        {/* STEP 3 — Check & Slot */}
        {step === 3 && selectedBox && (
          <>
            <div className="text-sm font-bold">3. Check &amp; Slot</div>
            <div className="rounded-xl border border-[#E2DBD0] bg-[#F9F7F3] p-2.5 text-[11px]">
              <div className="font-mono-code font-bold">
                {formatContainerNo(selectedBox.container_no)} ·{' '}
                {selectedBox.slot_code ? `${selectedBox.slot_code}-${selectedBox.tier ?? 1}` : 'Yard'}
              </div>
              <div className="text-slate-600">
                Grade {selectedBox.grade ?? '—'} · Status: {selectedBox.status} · Dwell{' '}
                {selectedBox.dwell_days_ist}d
              </div>
            </div>

            {selectedBox.status === 'On hold' && (
              <div className="rounded-lg border border-red-300 bg-red-50 p-2 text-[11px] font-semibold text-red-700">
                Container is On hold — photos can still be captured, clear hold before release.
              </div>
            )}
            {selectedCand && selectedCand.tiersAbove > 0 && (
              <div className="rounded-lg border border-amber-300 bg-amber-50 p-2 text-[11px] font-semibold text-amber-800">
                {selectedCand.tiersAbove} box(es) sit above this slot — shift required before release.
              </div>
            )}

            <div className="space-y-2">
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
                  placeholder="Seal No (optional)"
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
                Next: 8 Gate-Out Photos →
              </button>
            </div>
          </>
        )}

        {/* STEP 4 — Click all 8 Gate-Out Photos */}
        {step === 4 && selectedBox && (
          <>
            <div className="text-sm font-bold">4. Click Gate-Out Photos (8 Angles)</div>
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
                Next: 8-Angle Compare →
              </button>
            </div>
          </>
        )}

        {/* STEP 5 — 8-Angle Compare (Gate-In vs Gate-Out) */}
        {step === 5 && selectedBox && (
          <>
            <div className="text-sm font-bold">5. 8-Angle Compare (In vs Out)</div>
            <GateOutEightAngleCompare
              compact
              remotePhotos={remotePhotos}
              localOutPhotos={localOutPhotos}
              onLightbox={setLightbox}
            />
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setStep(4)}
                className="h-11 rounded-xl border border-slate-300 font-semibold"
              >
                ← Retake Photos
              </button>
              <button
                type="button"
                onClick={() => setStep(6)}
                className="h-11 rounded-xl bg-[#E88B2A] font-bold text-[#0A1628]"
              >
                Next: Release &amp; Invoice →
              </button>
            </div>
          </>
        )}

        {/* STEP 6 — Release & Invoicing / Send to Desk */}
        {step === 6 && selectedBox && (
          <>
            <div className="text-sm font-bold">6. Release &amp; Invoicing</div>
            <div className="space-y-1 rounded-xl border border-[#E2DBD0] bg-[#F9F7F3] p-3 text-[11px]">
              <div className="flex justify-between">
                <span className="text-slate-500">Container</span>
                <span className="font-mono-code font-bold">
                  {formatContainerNo(selectedBox.container_no)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Slot</span>
                <span className="font-mono-code font-semibold">
                  {selectedBox.slot_code ? `${selectedBox.slot_code}-${selectedBox.tier ?? 1}` : 'Yard'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Truck / Window</span>
                <span className="font-mono-code">
                  {truckNo || '—'} · {appointmentSlot}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Gate-Out Photos</span>
                <span className="font-semibold text-emerald-700">
                  {pickGateInAndOutPhotos(remotePhotos, localOutPhotos).filter((p) => Boolean(p.outUrl)).length} / 8 captured
                </span>
              </div>
            </div>

            {submitNote && (
              <div className="flex items-center gap-2 rounded-lg bg-amber-50 p-2.5 text-[11px] font-medium text-amber-900">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#E88B2A]" />
                {submitNote}
              </div>
            )}

            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleSendToDesk()}
              className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl border-2 border-[#0A1628] bg-white font-bold text-[#0A1628] disabled:opacity-50"
            >
              {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              Send Gate-Out &amp; Photos to Desk
            </button>

            <button
              type="button"
              disabled={
                submitting ||
                isRoExpired ||
                selectedBox.status === 'On hold' ||
                (selectedCand !== null && selectedCand.tiersAbove > 0)
              }
              onClick={() => void handleReleaseNow()}
              className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#E88B2A] font-bold text-[#0A1628] disabled:opacity-45"
            >
              {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
              Release &amp; Issue Gate Pass / Invoice
            </button>

            <button
              type="button"
              onClick={() => setStep(5)}
              className="h-10 w-full rounded-xl border border-slate-300 font-semibold"
            >
              ← Back to 8-Angle Compare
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

      {lightbox && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-3"
          onClick={() => setLightbox(null)}
        >
          <div className="max-h-[90vh] max-w-full overflow-hidden rounded-xl bg-slate-900 p-2" onClick={(e) => e.stopPropagation()}>
            <div className="mb-1.5 flex items-center justify-between px-1 text-[11px] font-semibold text-white">
              <span>{lightbox.label}</span>
              <button type="button" onClick={() => setLightbox(null)} className="rounded bg-white/15 px-2 py-0.5">
                Close ✕
              </button>
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={lightbox.url} alt={lightbox.label} className="max-h-[78vh] w-auto rounded object-contain" />
          </div>
        </div>
      )}
    </div>
  );
}
