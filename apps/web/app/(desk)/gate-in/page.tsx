'use client';

import { Suspense, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  AlertTriangle,
  CheckCircle2,
  MapPin,
  Printer,
  Zap,
} from 'lucide-react';
import {
  CameraPhotoStudio,
  type CapturedGatePhoto,
} from '@/components/gate/camera-photo-studio';
import { useDepotSession } from '@/components/providers';
import { ErrorBanner, PageSkeleton } from '@/components/ui/enterprise-states';
import { GradeChip, StatusChip } from '@/components/ui/status-chip';
import {
  useGateMasters,
  useGateQueue,
  usePreAdvices,
  useSlotStack,
} from '@/lib/data';
import { formatContainerNo, normalizeTruckNo, validateIsoContainer } from '@/lib/domain/iso6346';
import { suggestNextSlotTier } from '@/lib/domain/yard';
import { captureAndStorePhoto, drain, drainPhotoUploads, getSyncDb, releaseSurveyPhotos, syncSend, type OutboxRow } from '@/lib/sync';

async function waitForOutboxResult(id: string, timeoutMs = 6_000): Promise<OutboxRow | null> {
  const deadline = Date.now() + timeoutMs;
  const db = getSyncDb();
  while (Date.now() < deadline) {
    const row = await db.outbox.get(id);
    if (row && (row.state === 'applied' || row.state === 'needs_attention' || row.state === 'rejected')) {
      return row;
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  return (await db.outbox.get(id)) ?? null;
}

const STEPS = [
  '1 Container & Truck',
  '2 Return Details',
  '3 Survey',
  '4 Photos',
  '5 Yard Location & Save',
] as const;

function GateInContent() {
  const searchParams = useSearchParams();
  const { activeDepotId, activeMembership, userEmail } = useDepotSession();
  const mastersQuery = useGateMasters(activeDepotId);
  const paQuery = usePreAdvices(activeDepotId);
  const queueQuery = useGateQueue(activeDepotId);
  const slotsQuery = useSlotStack(activeDepotId);

  const formRef = useRef<HTMLDivElement>(null);
  const [step, setStep] = useState(0);
  const [selectedPreAdviceId, setSelectedPreAdviceId] = useState<string | null>(
    searchParams.get('preadvice')
  );
  const [visitId, setVisitId] = useState<string>(searchParams.get('visit') ?? '');
  const [surveyId] = useState<string>(() => crypto.randomUUID());

  // Step 1
  const [containerNo, setContainerNo] = useState('');
  const [isoCode, setIsoCode] = useState('22G1');
  const [ownerPartyId, setOwnerPartyId] = useState('');
  const [truckNo, setTruckNo] = useState('');
  const [driverName, setDriverName] = useState('');
  const [driverMobile, setDriverMobile] = useState('');
  const [driverLicence, setDriverLicence] = useState('');
  const [transporterId, setTransporterId] = useState('');
  const [gate, setGate] = useState('Gate 1');
  const [lane, setLane] = useState('Lane 1');

  // Step 2
  const [inType, setInType] = useState('empty_return');
  const [fromPartyId, setFromPartyId] = useState('');

  // Step 3
  const [surveyMode, setSurveyMode] = useState<'full' | 'quick'>('full');
  const [grade, setGrade] = useState<'A' | 'B' | 'C' | 'D'>('B');
  const [cleanliness, setCleanliness] = useState('clean');
  const [sendTo, setSendTo] = useState<'stack' | 'wash' | 'estimate' | 'pti'>('stack');
  const [remarks, setRemarks] = useState('');
  const [sealNo, setSealNo] = useState('');

  // Step 4
  const [capturedPhotos, setCapturedPhotos] = useState<CapturedGatePhoto[]>([]);
  const [roofSkipReason, setRoofSkipReason] = useState('');
  const [photoErr, setPhotoErr] = useState<string | null>(null);
  const photoUrlsRef = useRef<string[]>([]);

  useEffect(() => {
    const urls = photoUrlsRef;
    return () => {
      for (const u of urls.current) {
        URL.revokeObjectURL(u);
      }
      urls.current = [];
    };
  }, []);

  // Step 5
  const [selectedSlotCode, setSelectedSlotCode] = useState('');
  const [selectedTier, setSelectedTier] = useState(1);
  const [paymentMode, setPaymentMode] = useState('');
  const [paymentRef, setPaymentRef] = useState('');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [completedVisitId, setCompletedVisitId] = useState<string | null>(null);
  const [completedGatePassNo, setCompletedGatePassNo] = useState<string | null>(null);
  const [completedEirNo, setCompletedEirNo] = useState<string | null>(null);

  const iso = validateIsoContainer(containerNo);
  const masters = mastersQuery.data;
  const lines = useMemo(
    () => (masters?.parties ?? []).filter((p) => p.kind === 'line'),
    [masters]
  );
  const transporters = useMemo(
    () => (masters?.parties ?? []).filter((p) => p.kind === 'transporter'),
    [masters]
  );
  const customers = useMemo(
    () => (masters?.parties ?? []).filter((p) => p.kind !== 'line' && p.kind !== 'transporter'),
    [masters]
  );
  const photoSlots = masters?.photoSlots ?? [];
  const pendingPreAdvices = useMemo(
    () => (paQuery.data ?? []).filter((p) => p.status === 'pending' && p.kind === 'return'),
    [paQuery.data]
  );

  // Auto-fill shipping line from ISO 4-letter owner code
  useEffect(() => {
    if (!iso.ownerCode || !masters?.ownerCodes) return;
    const hit = masters.ownerCodes.find((c) => c.owner_code === iso.ownerCode);
    if (hit && !ownerPartyId) {
      setOwnerPartyId(hit.party_id);
    }
  }, [iso.ownerCode, masters?.ownerCodes, ownerPartyId]);

  // Apply pre-advice from URL parameter once loaded
  useEffect(() => {
    const paId = searchParams.get('preadvice');
    if (!paId || !paQuery.data) return;
    const match = paQuery.data.find((p) => p.id === paId);
    if (match) {
      setSelectedPreAdviceId(match.id);
      setContainerNo(match.container_no);
      setTruckNo(match.truck_no ?? '');
      setDriverName(match.driver_name ?? '');
      setDriverMobile(match.driver_mobile ?? '');
      if (match.line_id) setOwnerPartyId(match.line_id);
      if (match.party_id) setFromPartyId(match.party_id);
    }
  }, [searchParams, paQuery.data]);

  const queueThreshold = Number(
    (activeMembership?.depot?.settings as { quick_survey_queue_threshold?: number } | undefined)
      ?.quick_survey_queue_threshold ?? 4
  );
  const queueCount = queueQuery.data?.length ?? 0;

  const selectedTypeObj = masters?.containerTypes.find((t) => t.iso_code === isoCode);
  const sizeFt = (selectedTypeObj?.size_ft ?? 20) as 20 | 40 | 45;

  const suggestedSlot = useMemo(() => {
    const raw = slotsQuery.data ?? [];
    return suggestNextSlotTier(
      raw.map((s) => ({
        slotCode: s.code,
        sizeFt: s.size_ft as 20 | 40 | 45,
        maxTiers: s.max_tiers,
        blockedReason: s.blocked_reason,
        occupiedTiers: s.tiers.map((t) => t.tier),
        reservedTiers: s.reserved_tiers.map((r) => r.tier),
      })),
      sizeFt
    );
  }, [slotsQuery.data, sizeFt]);

  useEffect(() => {
    if (!selectedSlotCode && suggestedSlot) {
      setSelectedSlotCode(suggestedSlot.slotCode);
      setSelectedTier(suggestedSlot.tier);
    }
  }, [selectedSlotCode, suggestedSlot]);

  function applyPreAdvice(pa: (typeof pendingPreAdvices)[number]) {
    setSelectedPreAdviceId(pa.id);
    setContainerNo(pa.container_no);
    setTruckNo(pa.truck_no ?? '');
    setDriverName(pa.driver_name ?? '');
    setDriverMobile(pa.driver_mobile ?? '');
    if (pa.line_id) setOwnerPartyId(pa.line_id);
    if (pa.party_id) setFromPartyId(pa.party_id);
  }

  // Gate keyboard flow: Enter -> next field, Ctrl+Enter -> next step (AGENTS.md rule 18)
  function handleKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      if (step < STEPS.length - 1) setStep((s) => s + 1);
      return;
    }
    if (e.key === 'Enter' && (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement)) {
      e.preventDefault();
      const focusable = Array.from(
        formRef.current?.querySelectorAll<HTMLElement>('input, select, textarea, button[data-next]') ?? []
      ).filter((el) => !el.hasAttribute('disabled'));
      const idx = focusable.indexOf(e.target);
      const next = focusable[idx + 1];
      next?.focus();
    }
  }

  async function handleCapturePhoto(input: {
    blob: Blob;
    slotCode: string;
    slotLabel: string;
    source: 'desk_webcam' | 'phone' | 'file';
    isExtraDamage?: boolean;
    note?: string;
  }) {
    if (!activeDepotId) return;
    setPhotoErr(null);
    try {
      const captured = await captureAndStorePhoto({
        file: input.blob,
        depotId: activeDepotId,
        deviceId: null,
        surveyId,
        visitId: visitId || null,
        slotCode: input.slotCode,
        slotLabel: input.slotLabel,
        containerNo: iso.normalized || containerNo || 'CONTAINER',
        gateLabel: `${gate} / ${lane}`,
        userName: userEmail ?? 'Desk Clerk',
        stage: 'GATE_IN',
        source: input.source,
        holdUntilSubmit: !visitId,
      });

      const db = getSyncDb();
      const stored = await db.uploads.get(captured.photoId);
      const url = URL.createObjectURL(stored?.blob ?? captured.thumb);
      photoUrlsRef.current.push(url);

      const newPhoto: CapturedGatePhoto = {
        photoId: captured.photoId,
        slotCode: input.slotCode,
        slotLabel: input.slotLabel,
        url,
        bytes: captured.bytes,
        sha256: captured.sha256,
        takenAt: stored?.taken_at ?? new Date().toISOString(),
        source: input.source,
        isExtraDamage: input.isExtraDamage,
        note: input.note,
      };

      if (input.isExtraDamage) {
        setCapturedPhotos((prev) => [...prev, newPhoto]);
      } else {
        setCapturedPhotos((prev) => {
          const old = prev.find((p) => !p.isExtraDamage && p.slotCode === input.slotCode);
          if (old) {
            URL.revokeObjectURL(old.url);
            photoUrlsRef.current = photoUrlsRef.current.filter((u) => u !== old.url);
            void db.uploads.get(old.photoId).then((r) => {
              if (r && r.state === 'saved') void db.uploads.delete(old.photoId);
            });
          }
          return [
            ...prev.filter((p) => p.isExtraDamage || p.slotCode !== input.slotCode),
            newPhoto,
          ];
        });
      }
      if (visitId) {
        void drainPhotoUploads();
      }
    } catch (err) {
      setPhotoErr(err instanceof Error ? err.message : 'Could not save photo.');
    }
  }

  async function handleDeletePhoto(photo: CapturedGatePhoto) {
    setPhotoErr(null);
    try {
      const db = getSyncDb();
      const existing = await db.uploads.get(photo.photoId);
      if (existing && (existing.state === 'saved' || existing.state === 'failed')) {
        await db.uploads.delete(photo.photoId);
      }
    } catch {
      // ignore local cleanup failure
    }
    URL.revokeObjectURL(photo.url);
    photoUrlsRef.current = photoUrlsRef.current.filter((u) => u !== photo.url);
    setCapturedPhotos((prev) => prev.filter((p) => p.photoId !== photo.photoId));
  }

  async function handleCompleteGateIn() {
    if (!activeDepotId) return;
    setStatusMsg(null);
    setCompletedGatePassNo(null);
    setCompletedEirNo(null);
    if (!iso.valid) {
      setStep(0);
      setStatusMsg(`Cannot save: ${iso.message}`);
      return;
    }

    let activeVisitId = visitId;
    let arrivalCmdId: string | undefined;

    if (!activeVisitId) {
      arrivalCmdId = await syncSend(
        'gate.truck_arrived',
        {
          container_no: iso.normalized,
          iso_code: isoCode,
          owner_party_id: ownerPartyId || null,
          in_type: inType,
          from_party_id: fromPartyId || null,
          truck_no: normalizeTruckNo(truckNo),
          driver_name: driverName.trim(),
          driver_mobile: driverMobile.trim() || null,
          driver_licence: driverLicence.trim() || null,
          transporter_id: transporterId || null,
          gate,
          lane,
          pre_advice_id: selectedPreAdviceId,
        },
        { depotId: activeDepotId }
      );

      // Wait briefly for the server-generated visit_id when online so reserve_slot & in_complete match Postgres.
      const arrivalRow = await waitForOutboxResult(arrivalCmdId, 6_000);
      if (arrivalRow?.state === 'needs_attention' || arrivalRow?.state === 'rejected') {
        setStatusMsg(arrivalRow.last_error ?? 'Truck arrival was rejected by the server.');
        return;
      }
      if (arrivalRow?.state === 'applied' && typeof arrivalRow.result?.visit_id === 'string') {
        activeVisitId = arrivalRow.result.visit_id;
        setVisitId(activeVisitId);
      }
    }

    const combinedRemarks = [
      remarks.trim(),
      roofSkipReason ? `[Roof skipped: ${roofSkipReason}]` : '',
    ]
      .filter(Boolean)
      .join(' ');

    const surveyCmdId = await syncSend(
      'survey.submit',
      {
        survey_id: surveyId,
        visit_id: activeVisitId || null,
        container_no: iso.normalized,
        kind: 'gate_in',
        mode: surveyMode,
        grade,
        cleanliness,
        send_to: sendTo,
        seal_no: sealNo.trim() || null,
        remarks: combinedRemarks,
      },
      {
        depotId: activeDepotId,
        dependsOn: arrivalCmdId ? [arrivalCmdId] : [],
      }
    );

    await releaseSurveyPhotos(surveyId, activeVisitId || null);

    if (!activeVisitId) {
      void drain();
      setStatusMsg(
        'Saved offline on this device — arrival and survey queued (auto-links on reconnect). Complete slot assignment once the arrival syncs.'
      );
      return;
    }

    const targetSlot = (slotsQuery.data ?? []).find((s) => s.code === selectedSlotCode);
    if (targetSlot) {
      const reserveCmdId = await syncSend(
        'yard.reserve_slot',
        {
          visit_id: activeVisitId,
          slot_id: targetSlot.slot_id,
          tier: selectedTier,
          gate,
        },
        { depotId: activeDepotId, dependsOn: [surveyCmdId] }
      );

      const completeCmdId = await syncSend(
        'gate.in_complete',
        {
          visit_id: activeVisitId,
          slot_id: targetSlot.slot_id,
          tier: selectedTier,
          party_id: fromPartyId || null,
          payment_mode: paymentMode || null,
          payment_ref: paymentRef.trim() || null,
        },
        { depotId: activeDepotId, dependsOn: [reserveCmdId] }
      );
      void drain();
      const completeRow = await waitForOutboxResult(completeCmdId, 6_000);
      if (completeRow?.state === 'needs_attention' || completeRow?.state === 'rejected') {
        setStatusMsg(completeRow.last_error ?? 'Gate In could not be completed by the server.');
        return;
      }
      if (completeRow?.state === 'applied') {
        if (typeof completeRow.result?.gate_pass_no === 'string') {
          setCompletedGatePassNo(completeRow.result.gate_pass_no);
        }
        if (typeof completeRow.result?.eir_no === 'string') {
          setCompletedEirNo(completeRow.result.eir_no);
        }
      }
      setCompletedVisitId(activeVisitId);
      setStatusMsg(
        'Gate In saved — Gate Pass and EIR issued separately. Printing is always optional.'
      );
      return;
    }

    void drain();
    setCompletedVisitId(activeVisitId);
    setStatusMsg(
      'Saved on this device — arrival, survey, slot reservation, and Gate In queued in order. Printing is always optional and separate.'
    );
  }

  if (mastersQuery.isLoading) return <PageSkeleton title="Gate In" />;
  if (mastersQuery.error) {
    return (
      <ErrorBanner
        message="Unable to load depot masters for Gate In."
        onRetry={() => void mastersQuery.refetch()}
      />
    );
  }

  const lineName = lines.find((l) => l.id === ownerPartyId)?.name ?? '—';
  const fromName = customers.find((c) => c.id === fromPartyId)?.name ?? '—';

  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-display text-2xl font-bold">Gate In (Empty Return)</h1>
        <p className="text-xs text-slate-500">
          Receive empty containers with ISO check digit, live survey, Quick Survey option &amp; slot assignment · Enter = next field, Ctrl+Enter = next step
        </p>
      </div>

      {/* Quick Survey Amber Banner when queue is long */}
      {queueCount >= queueThreshold && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-900">
          <div className="flex items-center gap-2">
            <Zap className="h-4 w-4 text-amber-600" />
            <span>
              <strong>Gate-In queue: {queueCount} waiting.</strong> Switch to Quick Survey to clear trucks faster (photos can be added within 24 h).
            </span>
          </div>
          <button
            type="button"
            onClick={() => setSurveyMode('quick')}
            className="rounded-lg bg-[#E88B2A] px-3 py-1.5 font-semibold text-[#0A1628]"
          >
            Use Quick Survey
          </button>
        </div>
      )}

      {/* Pre-Advised Strip */}
      {pendingPreAdvices.length > 0 && (
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
          <div className="mb-2 text-xs font-semibold text-slate-600">Pre-Advised Return Trucks at Gate</div>
          <div className="flex gap-2 overflow-x-auto pb-1">
            {pendingPreAdvices.slice(0, 6).map((pa) => (
              <div
                key={pa.id}
                className="flex min-w-[230px] shrink-0 items-center justify-between gap-2 rounded-lg border border-[#E2DBD0] bg-[#F9F7F3] px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
              >
                <div className="min-w-0">
                  <div className="font-mono-code font-bold">{pa.truck_no || '—'}</div>
                  <div className="font-mono-code truncate text-[11px] text-slate-500">
                    {formatContainerNo(pa.container_no)}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => applyPreAdvice(pa)}
                  className="shrink-0 rounded-md bg-[#0A1628] px-2.5 py-1 text-[11px] font-semibold text-white"
                >
                  Use
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Main Split: 5-Step Form + Summary Card */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="space-y-4 lg:col-span-8" ref={formRef} onKeyDown={handleKeyDown}>
          {/* Pill Stepper */}
          <div className="flex flex-wrap gap-1.5">
            {STEPS.map((label, idx) => (
              <button
                key={label}
                type="button"
                onClick={() => setStep(idx)}
                className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                  step === idx
                    ? 'border-[#0A1628] bg-[#0A1628] font-semibold text-white'
                    : 'border-[#E2DBD0] bg-white text-slate-600 hover:border-[#E88B2A] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                }`}
              >
                {label}
                {idx === 3 && capturedPhotos.length > 0 && (
                  <span className="ml-1.5 rounded-full bg-[#E88B2A] px-1.5 text-[10px] font-bold text-[#0A1628]">
                    {capturedPhotos.filter((p) => !p.isExtraDamage).length}
                  </span>
                )}
              </button>
            ))}
          </div>

          <div className="rounded-xl border border-[#E2DBD0] bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            {step === 0 && (
              <div className="space-y-4">
                <h2 className="text-sm font-semibold">1. Container &amp; Truck</h2>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600">
                      Container Number (ISO 6346)
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        value={containerNo}
                        onChange={(e) => setContainerNo(e.target.value.toUpperCase())}
                        placeholder="MSKU4834521"
                        className="font-mono-code h-11 flex-1 rounded-lg border border-[#E2DBD0] px-3 text-base font-semibold tracking-wider outline-none focus:border-[#0A1628] dark:border-slate-700 dark:bg-slate-800"
                      />
                      <span
                        className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border text-sm font-bold ${
                          containerNo.length < 10
                            ? 'border-slate-200 bg-slate-50 text-slate-400'
                            : iso.valid
                              ? 'border-emerald-300 bg-emerald-50 text-emerald-700'
                              : 'border-red-300 bg-red-50 text-red-700'
                        }`}
                      >
                        {iso.expectedDigit ?? '—'}
                      </span>
                    </div>
                    {containerNo.length > 0 && (
                      <p className={`mt-1 text-xs ${iso.valid ? 'text-emerald-700' : 'text-red-600'}`}>
                        {iso.message}
                      </p>
                    )}
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600">Size / Type (ISO)</label>
                    <select
                      value={isoCode}
                      onChange={(e) => setIsoCode(e.target.value)}
                      className="h-11 w-full rounded-lg border border-[#E2DBD0] bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-800"
                    >
                      {(masters?.containerTypes ?? []).map((t) => (
                        <option key={t.id} value={t.iso_code}>
                          {t.label} ({t.iso_code}){t.tare_kg ? ` — Tare ${t.tare_kg} kg` : ''}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600">Shipping Line / Lessor</label>
                    <select
                      value={ownerPartyId}
                      onChange={(e) => setOwnerPartyId(e.target.value)}
                      className="h-11 w-full rounded-lg border border-[#E2DBD0] bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-800"
                    >
                      <option value="">Select shipping line</option>
                      {lines.map((l) => (
                        <option key={l.id} value={l.id}>{l.name}</option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600">Truck Number</label>
                    <input
                      value={truckNo}
                      onChange={(e) => setTruckNo(e.target.value.toUpperCase())}
                      placeholder="GJ-12-AT-5432"
                      className="font-mono-code h-11 w-full rounded-lg border border-[#E2DBD0] px-3 text-xs outline-none focus:border-[#0A1628] dark:border-slate-700 dark:bg-slate-800"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600">Transporter</label>
                    <select
                      value={transporterId}
                      onChange={(e) => setTransporterId(e.target.value)}
                      className="h-11 w-full rounded-lg border border-[#E2DBD0] bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-800"
                    >
                      <option value="">Select transporter (optional)</option>
                      {transporters.map((t) => (
                        <option key={t.id} value={t.id}>{t.name}</option>
                      ))}
                    </select>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-600">Driver Name</label>
                      <input
                        value={driverName}
                        onChange={(e) => setDriverName(e.target.value)}
                        placeholder="Driver name"
                        className="h-11 w-full rounded-lg border border-[#E2DBD0] px-3 text-xs outline-none focus:border-[#0A1628] dark:border-slate-700 dark:bg-slate-800"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-600">Mobile</label>
                      <input
                        value={driverMobile}
                        onChange={(e) => setDriverMobile(e.target.value)}
                        placeholder="+91 ..."
                        className="h-11 w-full rounded-lg border border-[#E2DBD0] px-3 text-xs outline-none focus:border-[#0A1628] dark:border-slate-700 dark:bg-slate-800"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600">Driving Licence</label>
                    <input
                      value={driverLicence}
                      onChange={(e) => setDriverLicence(e.target.value)}
                      placeholder="GJ12-..."
                      className="font-mono-code h-11 w-full rounded-lg border border-[#E2DBD0] px-3 text-xs outline-none focus:border-[#0A1628] dark:border-slate-700 dark:bg-slate-800"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-600">Gate</label>
                      <input
                        value={gate}
                        onChange={(e) => setGate(e.target.value)}
                        className="h-11 w-full rounded-lg border border-[#E2DBD0] px-3 text-xs outline-none dark:border-slate-700 dark:bg-slate-800"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-600">Lane</label>
                      <input
                        value={lane}
                        onChange={(e) => setLane(e.target.value)}
                        className="h-11 w-full rounded-lg border border-[#E2DBD0] px-3 text-xs outline-none dark:border-slate-700 dark:bg-slate-800"
                      />
                    </div>
                  </div>
                </div>
              </div>
            )}

            {step === 1 && (
              <div className="space-y-4">
                <h2 className="text-sm font-semibold">2. Return Details</h2>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600">Arrival Type</label>
                    <select
                      value={inType}
                      onChange={(e) => setInType(e.target.value)}
                      className="h-11 w-full rounded-lg border border-[#E2DBD0] bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-800"
                    >
                      <option value="empty_return">Empty Return (Import)</option>
                      <option value="off_hire">Off-hire Return</option>
                      <option value="repo_in">Repositioning In</option>
                      <option value="cfs_return">CFS Empty Return</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600">Returned From (Party / Consignee)</label>
                    <select
                      value={fromPartyId}
                      onChange={(e) => setFromPartyId(e.target.value)}
                      className="h-11 w-full rounded-lg border border-[#E2DBD0] bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-800"
                    >
                      <option value="">Select party (optional)</option>
                      {customers.map((c) => (
                        <option key={c.id} value={c.id}>{c.name}</option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>
            )}

            {step === 2 && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold">3. Survey</h2>
                  <div className="inline-flex rounded-lg border border-[#E2DBD0] bg-slate-100 p-0.5 text-xs">
                    <button
                      type="button"
                      onClick={() => setSurveyMode('full')}
                      className={`rounded-md px-3 py-1 ${surveyMode === 'full' ? 'bg-white font-semibold shadow-xs' : 'text-slate-500'}`}
                    >
                      Full Survey
                    </button>
                    <button
                      type="button"
                      onClick={() => setSurveyMode('quick')}
                      className={`rounded-md px-3 py-1 ${surveyMode === 'quick' ? 'bg-amber-100 font-semibold text-amber-900 shadow-xs' : 'text-slate-500'}`}
                    >
                      Quick Survey (photos later)
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600">Grade</label>
                    <div className="grid grid-cols-4 gap-2">
                      {(['A', 'B', 'C', 'D'] as const).map((g) => (
                        <button
                          key={g}
                          type="button"
                          onClick={() => setGrade(g)}
                          className={`h-11 rounded-lg border text-sm font-bold ${
                            grade === g
                              ? 'border-[#0A1628] bg-[#0A1628] text-white'
                              : 'border-[#E2DBD0] bg-white hover:border-[#E88B2A]'
                          }`}
                        >
                          {g}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600">Cleanliness</label>
                    <select
                      value={cleanliness}
                      onChange={(e) => setCleanliness(e.target.value)}
                      className="h-11 w-full rounded-lg border border-[#E2DBD0] bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-800"
                    >
                      <option value="clean">Clean</option>
                      <option value="needs_sweep">Needs sweep</option>
                      <option value="needs_water_wash">Needs water wash</option>
                      <option value="needs_chemical_wash">Needs chemical wash</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600">Send To</label>
                    <select
                      value={sendTo}
                      onChange={(e) => setSendTo(e.target.value as 'stack' | 'wash' | 'estimate' | 'pti')}
                      className="h-11 w-full rounded-lg border border-[#E2DBD0] bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-800"
                    >
                      <option value="stack">Stack (Available)</option>
                      <option value="wash">Wash Bay</option>
                      <option value="estimate">M&amp;R Estimate</option>
                      <option value="pti">Reefer PTI</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600">Seal No (optional)</label>
                    <input
                      value={sealNo}
                      onChange={(e) => setSealNo(e.target.value)}
                      className="font-mono-code h-11 w-full rounded-lg border border-[#E2DBD0] px-3 text-xs outline-none dark:border-slate-700 dark:bg-slate-800"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-xs font-medium text-slate-600">Remarks</label>
                    <textarea
                      rows={2}
                      value={remarks}
                      onChange={(e) => setRemarks(e.target.value)}
                      placeholder="Survey observations..."
                      className="w-full rounded-lg border border-[#E2DBD0] p-2.5 text-xs outline-none focus:border-[#0A1628] dark:border-slate-700 dark:bg-slate-800"
                    />
                  </div>
                </div>
              </div>
            )}

            {step === 3 && (
              <CameraPhotoStudio
                containerNo={iso.normalized || containerNo || 'CONTAINER'}
                photoSlots={photoSlots}
                photos={capturedPhotos}
                roofSkipReason={roofSkipReason}
                onRoofSkipReasonChange={setRoofSkipReason}
                onCapturePhoto={handleCapturePhoto}
                onDeletePhoto={handleDeletePhoto}
                errorMsg={photoErr}
              />
            )}

            {step === 4 && (
              <div className="space-y-4">
                <h2 className="text-sm font-semibold">5. Yard Location &amp; Save</h2>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600">Target Slot</label>
                    <select
                      value={selectedSlotCode}
                      onChange={(e) => setSelectedSlotCode(e.target.value)}
                      className="font-mono-code h-11 w-full rounded-lg border border-[#E2DBD0] bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-800"
                    >
                      <option value="">Choose slot</option>
                      {(slotsQuery.data ?? [])
                        .filter((s) => s.free_to_pick && s.size_ft === sizeFt)
                        .slice(0, 60)
                        .map((s) => (
                          <option key={s.slot_id} value={s.code}>
                            {s.code} ({s.height}/{s.max_tiers} used)
                          </option>
                        ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600">Tier</label>
                    <input
                      type="number"
                      min={1}
                      max={5}
                      value={selectedTier}
                      onChange={(e) => setSelectedTier(Number(e.target.value) || 1)}
                      className="font-mono-code h-11 w-full rounded-lg border border-[#E2DBD0] px-3 text-xs dark:border-slate-700 dark:bg-slate-800"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600">Cash Payment (if applicable)</label>
                    <select
                      value={paymentMode}
                      onChange={(e) => setPaymentMode(e.target.value)}
                      className="h-11 w-full rounded-lg border border-[#E2DBD0] bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-800"
                    >
                      <option value="">Line / Monthly billing</option>
                      <option value="cash">Cash</option>
                      <option value="upi">UPI</option>
                      <option value="card">Card</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600">Payment Ref</label>
                    <input
                      value={paymentRef}
                      onChange={(e) => setPaymentRef(e.target.value)}
                      placeholder="Optional UTR / receipt ref"
                      className="font-mono-code h-11 w-full rounded-lg border border-[#E2DBD0] px-3 text-xs dark:border-slate-700 dark:bg-slate-800"
                    />
                  </div>
                </div>

                {surveyMode === 'quick' && capturedPhotos.length === 0 && (
                  <div className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-800">
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    Quick Survey active: 0 photos captured. Add remaining photos from the yard within 24 hours — Gate In is NOT blocked.
                  </div>
                )}

                {statusMsg && (
                  <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800">
                    <div className="flex items-center gap-2 font-semibold">
                      <CheckCircle2 className="h-4 w-4" />
                      {statusMsg}
                    </div>
                    {completedVisitId && (
                      <div className="mt-2 flex flex-wrap gap-2">
                        <Link
                          href={`/containers/${encodeURIComponent(iso.normalized)}`}
                          className="inline-flex items-center gap-1 rounded-md border border-emerald-400 bg-white px-2.5 py-1 font-semibold text-emerald-800"
                        >
                          Open Container
                        </Link>
                        {completedGatePassNo ? (
                          <a
                            href={`/api/docs/gatepass/${encodeURIComponent(completedGatePassNo)}`}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 rounded-md border border-[#E2DBD0] bg-white px-2.5 py-1 font-semibold text-[#0A1628] hover:border-[#E88B2A]"
                          >
                            <Printer className="h-3 w-3 text-[#E88B2A]" /> Gate Pass (Driver Copy)
                          </a>
                        ) : (
                          <Link
                            href="/documents"
                            className="inline-flex items-center gap-1 rounded-md border border-[#E2DBD0] bg-white px-2.5 py-1 font-semibold text-[#0A1628] hover:border-[#E88B2A]"
                          >
                            <Printer className="h-3 w-3 text-[#E88B2A]" /> Gate Pass (Documents)
                          </Link>
                        )}
                        {completedEirNo ? (
                          <a
                            href={`/api/docs/eir/${encodeURIComponent(completedEirNo)}`}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 rounded-md border border-[#E2DBD0] bg-white px-2.5 py-1 font-semibold text-[#0A1628] hover:border-[#E88B2A]"
                          >
                            <Printer className="h-3 w-3 text-teal-600" /> EIR (Yard Copy)
                          </a>
                        ) : (
                          <Link
                            href="/documents"
                            className="inline-flex items-center gap-1 rounded-md border border-[#E2DBD0] bg-white px-2.5 py-1 font-semibold text-[#0A1628] hover:border-[#E88B2A]"
                          >
                            <Printer className="h-3 w-3 text-teal-600" /> EIR (Documents)
                          </Link>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            <div className="mt-6 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-4 dark:border-slate-800">
              <button
                type="button"
                disabled={step === 0}
                onClick={() => setStep((s) => Math.max(0, s - 1))}
                className="rounded-lg border border-[#E2DBD0] bg-white px-4 py-2 text-xs font-medium disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800"
              >
                Back
              </button>
              <div className="flex flex-wrap items-center gap-2">
                {step === 3 && (
                  <button
                    type="button"
                    onClick={() => {
                      setSurveyMode('quick');
                      setStep(4);
                    }}
                    className="rounded-lg border border-amber-400 bg-amber-50 px-3.5 py-2 text-xs font-semibold text-amber-900 hover:bg-amber-100 dark:border-amber-700 dark:bg-amber-950/35 dark:text-amber-200"
                  >
                    Skip photos · add later
                  </button>
                )}
                {step < STEPS.length - 1 ? (
                  <button
                    type="button"
                    data-next="true"
                    onClick={() => setStep((s) => s + 1)}
                    className="rounded-lg bg-[#E88B2A] px-5 py-2 text-xs font-semibold text-[#0A1628] hover:opacity-95"
                  >
                    {step === 3 ? 'Yard Location & Save →' : 'Save & Continue →'}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void handleCompleteGateIn()}
                    className="rounded-lg bg-[#E88B2A] px-5 py-2 text-xs font-semibold text-[#0A1628] hover:opacity-95"
                  >
                    Complete Gate In
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Sticky Gate-In Summary */}
        <aside className="lg:col-span-4">
          <div className="sticky top-20 space-y-3 rounded-xl border border-[#E2DBD0] bg-white p-5 text-xs dark:border-slate-800 dark:bg-slate-900">
            <h2 className="border-b border-slate-100 pb-2 text-sm font-semibold dark:border-slate-800">
              Gate-In Summary
            </h2>
            <dl className="space-y-2.5">
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500">Container</dt>
                <dd className="font-mono-code font-bold">{containerNo ? formatContainerNo(containerNo) : '—'}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500">Line / Type</dt>
                <dd className="text-right font-medium">{lineName} · {selectedTypeObj?.label ?? isoCode}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500">Truck</dt>
                <dd className="font-mono-code font-medium">{truckNo || '—'}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500">Return From</dt>
                <dd className="truncate text-right font-medium">{fromName}</dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-slate-500">Survey Mode</dt>
                <dd><StatusChip status={surveyMode === 'quick' ? 'Pending' : 'Complete'} /></dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-slate-500">Grade</dt>
                <dd><GradeChip grade={grade} /></dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500">Photos</dt>
                <dd
                  className={
                    capturedPhotos.filter((p) => !p.isExtraDamage).length >= (photoSlots.length || 8)
                      ? 'font-semibold text-emerald-700'
                      : 'font-semibold text-amber-700'
                  }
                >
                  {capturedPhotos.filter((p) => !p.isExtraDamage).length}/{photoSlots.length || 8}{' '}
                  {surveyMode === 'quick' ? '(can add later)' : 'captured'}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-slate-500">Target Slot</dt>
                <dd className="font-mono-code inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-2 py-0.5 font-semibold dark:border-slate-700 dark:bg-slate-800">
                  <MapPin className="h-3 w-3 text-[#E88B2A]" />
                  {selectedSlotCode ? `${selectedSlotCode}-${selectedTier}` : '—'}
                </dd>
              </div>
            </dl>
          </div>
        </aside>
      </div>
    </div>
  );
}

export default function GateInPage() {
  return (
    <Suspense fallback={<PageSkeleton title="Gate In" />}>
      <GateInContent />
    </Suspense>
  );
}
