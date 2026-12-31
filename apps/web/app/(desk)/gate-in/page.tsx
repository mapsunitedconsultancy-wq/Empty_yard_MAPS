'use client';

import { Suspense, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Download,
  FileText,
  Loader2,
  MapPin,
  Printer,
  Trash2,
} from 'lucide-react';
import {
  CameraPhotoStudio,
  type CapturedGatePhoto,
} from '@/components/gate/camera-photo-studio';
import {
  ContainerDiagram,
  type ContainerFace,
  type DiagramDamagePoint,
} from '@/components/gate/container-diagram';
import {
  type SelectedYardSlot,
} from '@/components/gate/mini-yard-slot-picker';
import { YardBlockPicker } from '@/components/gate/yard-block-picker';
import { useDepotSession } from '@/components/providers';
import { ErrorBanner, PageSkeleton } from '@/components/ui/enterprise-states';
import { LocationChip } from '@/components/ui/location-chip';
import { GradeChip } from '@/components/ui/status-chip';
import { ZipDownloadButton } from '@/components/ui/zip-download-button';
import { useQueryClient } from '@tanstack/react-query';
import {
  useGateMasters,
  useGateQueue,
  usePendingSurveyorVisits,
  usePreAdvices,
  useVisitGateInPrefill,
  useYardMapData,
} from '@/lib/data';
import { formatIstDateTime, istDateTimeLocalToIso } from '@/lib/domain/dates';
import { formatContainerNo, normalizeTruckNo, validateIsoContainer } from '@/lib/domain/iso6346';
import { computeLineGstPaise, formatInrFromPaise } from '@/lib/domain/money';
import { normalizePhotoAngle } from '@/lib/domain/photo-angles';
import { suggestBestSlots } from '@/lib/domain/yard';
import { getSupabaseBrowserClient, isSupabaseConfigured } from '@/lib/supabase/client';
import {
  captureAndStorePhoto,
  drain,
  drainPhotoUploads,
  getSyncDb,
  logActivity,
  releaseSurveyPhotos,
  syncSend,
  type OutboxRow,
} from '@/lib/sync';

const IICL_DAMAGE_CODES = [
  { code: 'BR', label: 'BR — Broken' },
  { code: 'BT', label: 'BT — Bent' },
  { code: 'CU', label: 'CU — Cut' },
  { code: 'DT', label: 'DT — Dent' },
  { code: 'HO', label: 'HO — Hole' },
  { code: 'MS', label: 'MS — Missing' },
  { code: 'RO', label: 'RO — Rotten' },
  { code: 'CR', label: 'CR — Cracked' },
  { code: 'DY', label: 'DY — Dirty' },
  { code: 'OL', label: 'OL — Oil stain' },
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

interface CompletedGateInInfo {
  visitId: string;
  containerNo: string;
  slotCode: string | null;
  tier: number | null;
  gatePassNo: string | null;
  eirNo: string | null;
  receiptNo: string | null;
  timestampIso: string;
  surveyMode: 'full' | 'quick';
  photoCount: number;
  totalPhotos: number;
  pendingSync: boolean;
  completeCmdId: string;
  lineName: string;
  loloTotalPaise: number | null;
  loloLabel: string | null;
}

function GateInContent() {
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const { activeDepotId, activeMembership, userEmail } = useDepotSession();
  const mastersQuery = useGateMasters(activeDepotId);
  const paQuery = usePreAdvices(activeDepotId);
  const queueQuery = useGateQueue(activeDepotId);
  const pendingSurveyorQuery = usePendingSurveyorVisits(activeDepotId);
  const yardMapQuery = useYardMapData(activeDepotId);

  const formRef = useRef<HTMLDivElement>(null);
  const [step, setStep] = useState<number>(1);
  const [step1Done, setStep1Done] = useState(false);
  const [step3Done, setStep3Done] = useState(false);

  const [selectedPreAdviceId, setSelectedPreAdviceId] = useState<string | null>(
    searchParams.get('preadvice')
  );
  const [visitId, setVisitId] = useState<string>(searchParams.get('visit') ?? '');
  const [surveyId, setSurveyId] = useState<string>(() => crypto.randomUUID());
  const [prefillVisitId, setPrefillVisitId] = useState<string | null>(searchParams.get('visit'));
  const [loadedSurveyId, setLoadedSurveyId] = useState<string | null>(null);
  const [loadedSurveyNo, setLoadedSurveyNo] = useState<string | null>(null);
  const [remotePhotoCount, setRemotePhotoCount] = useState<number>(0);
  const [surveyEdited, setSurveyEdited] = useState<boolean>(false);
  const lastAppliedPrefillRef = useRef<string | null>(null);
  const prefillQuery = useVisitGateInPrefill(prefillVisitId);

  // Step 1 — Container & Truck
  const [containerNo, setContainerNo] = useState('');
  const [isoCode, setIsoCode] = useState('22G1');
  const [ownerPartyId, setOwnerPartyId] = useState('');
  const [truckNo, setTruckNo] = useState('');
  const [transporterId, setTransporterId] = useState('');
  const [driverName, setDriverName] = useState('');
  const [driverMobile, setDriverMobile] = useState('');
  const [driverLicence, setDriverLicence] = useState('');
  const [gate, setGate] = useState('Gate 1');
  const [lane, setLane] = useState('SL-1');

  // Backend return defaults (Step 2 Empty Return Details removed from Desk UI)
  const [inType, setInType] = useState('empty_return');
  const [fromPartyId, setFromPartyId] = useState('');
  const [adviceNo, setAdviceNo] = useState('');

  // Step 2 — Survey & Condition (IICL Diagram Optional)
  const [surveyMode, setSurveyMode] = useState<'full' | 'quick'>('full');
  const [grade, setGrade] = useState<'A' | 'B' | 'C' | 'D'>('B');
  const [cleanliness, setCleanliness] = useState('needs_sweep');
  const [sendTo, setSendTo] = useState<'stack' | 'wash' | 'estimate' | 'pti'>('stack');
  const [sealNo, setSealNo] = useState('');
  const [remarks, setRemarks] = useState('');
  const [damages, setDamages] = useState<DiagramDamagePoint[]>([]);
  const [damageFormOpen, setDamageFormOpen] = useState(false);
  const [newDmgCode, setNewDmgCode] = useState('DT');
  const [newDmgComponent, setNewDmgComponent] = useState('');
  const [newDmgSizeCm, setNewDmgSizeCm] = useState('');
  const [newDmgRemark, setNewDmgRemark] = useState('');

  // Step 4 — Photos
  const [capturedPhotos, setCapturedPhotos] = useState<CapturedGatePhoto[]>([]);
  const [photosSkippedLater, setPhotosSkippedLater] = useState(false);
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

  // Step 5 — Yard Location & LOLO (Zero Unplaced: always assigns a real slot)
  const [selectedSlot, setSelectedSlot] = useState<SelectedYardSlot | null>(null);
  const [lightboxUrl, setLightboxUrl] = useState<{ url: string; label: string } | null>(null);
  const [paymentMode, setPaymentMode] = useState<'line' | 'cash' | 'upi' | 'card'>('line');
  const [paymentRef, setPaymentRef] = useState('');
  const [customGateInAt, setCustomGateInAt] = useState('');
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  // Saving & Completion state
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [completed, setCompleted] = useState<CompletedGateInInfo | null>(null);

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
  const photoSlots = useMemo(() => masters?.photoSlots ?? [], [masters?.photoSlots]);
  const totalPhotoSlots = photoSlots.length || 8;
  const pendingPreAdvices = useMemo(
    () =>
      (paQuery.data ?? []).filter(
        (p) => p.status === 'pending' && p.kind === 'return' && Boolean(p.container_no)
      ),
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
      if (match.container_no) setContainerNo(match.container_no);
      if (match.iso_code) setIsoCode(match.iso_code);
      setTruckNo(match.truck_no ?? '');
      setDriverName(match.driver_name ?? '');
      setDriverMobile(match.driver_mobile ?? '');
      if (match.return_ref) setAdviceNo(match.return_ref);
      if (match.line_id) setOwnerPartyId(match.line_id);
      if (match.party_id) setFromPartyId(match.party_id);
      setStep1Done(true);
      setStep(2);
    }
  }, [searchParams, paQuery.data]);

  const queueThreshold = Number(
    (activeMembership?.depot?.settings as { quick_survey_queue_threshold?: number } | undefined)
      ?.quick_survey_queue_threshold ?? 4
  );
  const queueCount = queueQuery.data?.length ?? 0;
  const isQueueBusy = queueCount >= queueThreshold;

  const selectedTypeObj = masters?.containerTypes.find((t) => t.iso_code === isoCode);
  const sizeFt = (selectedTypeObj?.size_ft ?? 20) as 20 | 40 | 45;
  const lineShortOrName = useMemo(() => {
    const l = lines.find((x) => x.id === ownerPartyId);
    return l?.short_name ?? l?.name ?? null;
  }, [lines, ownerPartyId]);

  const mapBlocks = useMemo(() => yardMapQuery.data?.blocks ?? [], [yardMapQuery.data?.blocks]);
  const mapSlots = useMemo(() => yardMapQuery.data?.slots ?? [], [yardMapQuery.data?.slots]);

  // Smart free-slot suggestion (Realtime, never suggests occupied/blocked/wrong-size slots)
  const smartSuggestion = useMemo(
    () =>
      suggestBestSlots(mapSlots, {
        sizeFt,
        lineName: lineShortOrName,
        grade,
        sendTo,
        visitId: visitId || null,
      }),
    [mapSlots, sizeFt, lineShortOrName, grade, sendTo, visitId]
  );

  // Auto-snap to primary suggestion when entering or when current slot is empty/wrong size
  useEffect(() => {
    const best = smartSuggestion.primary;
    if (!best) return;
    const currentRow = selectedSlot
      ? mapSlots.find((s) => s.slot_id === selectedSlot.slotId || s.code === selectedSlot.slotCode)
      : null;
    const sizeMatches =
      currentRow &&
      (sizeFt === currentRow.size_ft || (sizeFt === 45 && currentRow.size_ft === 40));
    if (!selectedSlot || !currentRow || !sizeMatches) {
      setSelectedSlot({
        slotId: best.slotId,
        slotCode: best.slotCode,
        blockCode: best.blockCode,
        bay: best.bay,
        row: best.row,
        tier: best.tier,
      });
    }
  }, [smartSuggestion.primary, selectedSlot, mapSlots, sizeFt]);

  // Live LOLO Handling Charge lookup from real Postgres tariff_rates
  const loloPreview = useMemo(() => {
    const rates = masters?.loloRates ?? [];
    if (rates.length === 0) return null;
    const sizeKey = String(sizeFt);
    const matchingLine =
      rates.find((r) => r.size_type === isoCode && r.tariff_party_id === ownerPartyId) ??
      rates.find((r) => r.size_type === sizeKey && r.tariff_party_id === ownerPartyId) ??
      rates.find((r) => r.size_type === isoCode && !r.tariff_party_id) ??
      rates.find((r) => r.size_type === sizeKey && !r.tariff_party_id) ??
      rates.find((r) => r.size_type === 'ALL' || r.size_type === '*') ??
      rates[0];
    if (!matchingLine) return null;

    const gst = computeLineGstPaise(
      BigInt(matchingLine.rate_paise),
      matchingLine.gst_pct,
      true
    );
    return {
      tariffName: matchingLine.tariff_name,
      sac: matchingLine.sac,
      gstPct: matchingLine.gst_pct,
      billTo: matchingLine.bill_to,
      basePaise: BigInt(matchingLine.rate_paise),
      gstPaise: gst.gstPaise,
      totalPaise: gst.totalPaise,
    };
  }, [masters?.loloRates, sizeFt, isoCode, ownerPartyId]);

  // Prefill ALL 5 steps when loading a surveyor-submitted "Place later" visit
  useEffect(() => {
    const p = prefillQuery.data;
    if (!p || lastAppliedPrefillRef.current === p.visit_id) return;
    lastAppliedPrefillRef.current = p.visit_id;

    setVisitId(p.visit_id);
    setContainerNo(p.container_no);
    if (p.iso_code) setIsoCode(p.iso_code);
    if (p.owner_party_id) setOwnerPartyId(p.owner_party_id);
    if (p.in_type) setInType(p.in_type);
    if (p.from_party_id) setFromPartyId(p.from_party_id);
    setTruckNo(p.truck_no ?? '');
    if (p.transporter_id) setTransporterId(p.transporter_id);
    setDriverName(p.driver_name ?? '');
    setDriverMobile(p.driver_mobile ?? '');
    setDriverLicence(p.driver_licence ?? '');
    if (p.gate) setGate(p.gate);
    if (p.lane) setLane(p.lane);
    setRemotePhotoCount(p.photo_count);

    if (p.survey) {
      setLoadedSurveyId(p.survey.id);
      setLoadedSurveyNo(p.survey.number);
      setSurveyId(p.survey.id);
      setSurveyMode(p.survey.mode);
      setGrade(p.survey.grade);
      setCleanliness(p.survey.cleanliness);
      setSendTo(p.survey.send_to);
      setSealNo(p.survey.seal_no ?? '');
      setRemarks(p.survey.remarks || '');
      setSurveyEdited(false);
    }

    const faceMap: Record<string, ContainerFace> = {
      roof: 'Roof',
      front: 'Front',
      left: 'Left',
      rear: 'Rear',
      right: 'Right',
      floor: 'Floor',
    };
    setDamages(
      p.damages.map((d, idx) => ({
        id: d.id,
        number: idx + 1,
        side: faceMap[d.face.toLowerCase()] ?? 'Left',
        x: d.x ?? 50,
        y: d.y ?? 50,
        damageCode: d.damage_code,
        component: '',
        sizeCm: d.size_cm !== null ? String(d.size_cm) : '',
        remark: d.remark,
      }))
    );

    // Populate surveyor-captured photos directly into CameraPhotoStudio & Step 5 preview
    if (p.photos.length > 0) {
      setCapturedPhotos(
        p.photos.map((ph) => {
          const norm = normalizePhotoAngle(ph.slotCode);
          const matchedSpec =
            photoSlots.find((s) => normalizePhotoAngle(s.code) === norm) ??
            photoSlots.find((s) => s.code.toUpperCase() === ph.slotCode.toUpperCase());
          return {
            photoId: ph.photoId,
            slotCode: matchedSpec?.code ?? norm,
            slotLabel: matchedSpec?.label ?? ph.slotCode,
            url: ph.signedUrl,
            bytes: ph.bytes,
            sha256: ph.sha256,
            takenAt: ph.takenAt,
            source: ph.source,
          };
        })
      );
    }

    setStep1Done(true);
    setStep3Done(Boolean(p.survey));
    setPhotosSkippedLater(p.photo_count < totalPhotoSlots);
    setStep(4);
    setInfoMsg(
      `Loaded surveyor Gate-In for ${formatContainerNo(p.container_no)}${p.survey?.number ? ` (${p.survey.number})` : ''} — ${p.photo_count} photo(s) uploaded. Review photos/details, pick a yard block, and issue Gate Pass.`
    );
  }, [prefillQuery.data, totalPhotoSlots, photoSlots]);

  // Continuously merge newly synced surveyor photos into capturedPhotos without clobbering form edits.
  useEffect(() => {
    const p = prefillQuery.data;
    if (!p || p.visit_id !== visitId) return;
    setRemotePhotoCount(p.photo_count);
    setPhotosSkippedLater(p.photo_count < totalPhotoSlots);
    if (p.photos.length === 0) return;

    setCapturedPhotos((prev) => {
      const existingIds = new Set(prev.map((item) => item.photoId));
      const incoming = p.photos
        .filter((ph) => !existingIds.has(ph.photoId))
        .map((ph) => {
          const norm = normalizePhotoAngle(ph.slotCode);
          const matchedSpec =
            photoSlots.find((s) => normalizePhotoAngle(s.code) === norm) ??
            photoSlots.find((s) => s.code.toUpperCase() === ph.slotCode.toUpperCase());
          return {
            photoId: ph.photoId,
            slotCode: matchedSpec?.code ?? norm,
            slotLabel: matchedSpec?.label ?? ph.slotCode,
            url: ph.signedUrl,
            bytes: ph.bytes,
            sha256: ph.sha256,
            takenAt: ph.takenAt,
            source: ph.source,
          } satisfies CapturedGatePhoto;
        });
      if (incoming.length === 0) return prev;
      return [...prev, ...incoming];
    });
  }, [prefillQuery.data, visitId, photoSlots, totalPhotoSlots]);

  const pendingSurveyorVisits = pendingSurveyorQuery.data ?? [];

  // Photo count tracking (combines remote surveyor-uploaded photos + local captured photos)
  const capturedStandardCount = useMemo(() => {
    const std = capturedPhotos.filter((p) => !p.isExtraDamage);
    const localCount =
      photoSlots.length === 0
        ? std.length
        : photoSlots.filter((spec) => {
            if (std.some((p) => p.slotCode === spec.code)) return true;
            const isRoof =
              spec.code.toLowerCase().includes('roof') || spec.label.toLowerCase().includes('roof');
            if (isRoof && roofSkipReason) return true;
            return false;
          }).length;
    return Math.max(remotePhotoCount, localCount);
  }, [capturedPhotos, photoSlots, roofSkipReason, remotePhotoCount]);

  const allPhotosDone = capturedStandardCount >= totalPhotoSlots;
  const selectedSlotObj = selectedSlot
    ? mapSlots.find((s) => s.slot_id === selectedSlot.slotId || s.code === selectedSlot.slotCode) ?? null
    : null;
  const canSaveGateIn = iso.valid && Boolean(truckNo.trim()) && Boolean(selectedSlotObj);
  const canSubmitToDesk = iso.valid && Boolean(truckNo.trim());

  // Poll outbox + DB when Gate-In completion is still syncing so Gate Pass/EIR download links unlock automatically
  useEffect(() => {
    if (!completed || !completed.pendingSync) return;
    let active = true;
    const poll = window.setInterval(async () => {
      try {
        const db = getSyncDb();
        const row = await db.outbox.get(completed.completeCmdId);
        if (row?.state === 'applied' && active) {
          setCompleted((prev) =>
            prev
              ? {
                  ...prev,
                  gatePassNo:
                    typeof row.result?.gate_pass_no === 'string'
                      ? row.result.gate_pass_no
                      : prev.gatePassNo,
                  eirNo:
                    typeof row.result?.eir_no === 'string' ? row.result.eir_no : prev.eirNo,
                  receiptNo:
                    typeof row.result?.receipt_no === 'string'
                      ? row.result.receipt_no
                      : prev.receiptNo,
                  pendingSync: false,
                }
              : prev
          );
          return;
        }
        if ((row?.state === 'needs_attention' || row?.state === 'rejected') && active) {
          setErrorMsg(row.last_error ?? 'Gate In could not be completed by the server.');
          setCompleted((prev) => (prev ? { ...prev, pendingSync: false } : prev));
          return;
        }
        if (isSupabaseConfigured()) {
          const supabase = getSupabaseBrowserClient();
          const { data } = await supabase
            .from('gate_transactions')
            .select('gate_pass_no, eir_no')
            .eq('visit_id', completed.visitId)
            .eq('direction', 'in')
            .order('occurred_at', { ascending: false })
            .limit(1)
            .maybeSingle();
          if (data?.gate_pass_no && active) {
            setCompleted((prev) =>
              prev
                ? {
                    ...prev,
                    gatePassNo: data.gate_pass_no as string,
                    eirNo: (data.eir_no as string | null) ?? prev.eirNo,
                    pendingSync: false,
                  }
                : prev
            );
          }
        }
      } catch {
        // retry on next tick
      }
    }, 2_000);
    return () => {
      active = false;
      window.clearInterval(poll);
    };
  }, [completed]);

  function applyPreAdvice(pa: (typeof pendingPreAdvices)[number]) {
    setSelectedPreAdviceId(pa.id);
    if (pa.container_no) setContainerNo(pa.container_no);
    if (pa.iso_code) setIsoCode(pa.iso_code);
    setTruckNo(pa.truck_no ?? '');
    setDriverName(pa.driver_name ?? '');
    setDriverMobile(pa.driver_mobile ?? '');
    if (pa.return_ref) setAdviceNo(pa.return_ref);
    if (pa.line_id) setOwnerPartyId(pa.line_id);
    if (pa.party_id) setFromPartyId(pa.party_id);
    setStep1Done(true);
    setStep(2);
    setInfoMsg(
      `Pre-advice loaded for ${pa.truck_no || pa.container_no || 'truck'} — jumped to Survey.`
    );
  }

  function handleAddDamagePoint(side: ContainerFace, x: number, y: number) {
    const codeObj = IICL_DAMAGE_CODES.find((c) => c.code === newDmgCode) ?? IICL_DAMAGE_CODES[3];
    const nextPt: DiagramDamagePoint = {
      id: `dmg-${Date.now()}-${damages.length + 1}`,
      number: damages.length + 1,
      side,
      x,
      y,
      damageCode: newDmgCode,
      component: newDmgComponent.trim() || 'Panel',
      sizeCm: newDmgSizeCm.trim(),
      remark: `${codeObj.label.split('—')[1]?.trim() ?? newDmgCode} · ${newDmgComponent.trim() || 'Panel'} ${newDmgRemark.trim()}`.trim(),
    };
    setDamages((prev) => [...prev, nextPt]);
    setDamageFormOpen(true);
    if (loadedSurveyId) setSurveyEdited(true);
    if (grade === 'A') setGrade('B');
  }

  // Gate keyboard flow: Enter -> next field, Ctrl+Enter -> next step (AGENTS.md rule 18)
  function handleKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const targetEl = e.target as HTMLElement;
    const tag = targetEl?.tagName;

    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      if (step === 1 && iso.valid) {
        setStep1Done(true);
        setStep(2);
      } else if (step === 2) {
        setStep3Done(true);
        setStep(surveyMode === 'quick' ? 4 : 3);
      } else if (step === 3) {
        setStep(4);
      } else if (step === 4 && canSaveGateIn && !saving) {
        void handleCompleteGateIn();
      }
      return;
    }

    if (e.key === 'Enter' && !e.shiftKey && tag !== 'TEXTAREA' && tag !== 'BUTTON') {
      e.preventDefault();
      const focusable = Array.from(
        formRef.current?.querySelectorAll<HTMLElement>(
          'input:not([type="hidden"]), select'
        ) ?? []
      ).filter((el) => el.offsetParent !== null && !el.hasAttribute('disabled'));
      const idx = focusable.indexOf(targetEl);
      if (idx >= 0 && idx < focusable.length - 1) {
        focusable[idx + 1]?.focus();
        return;
      }
      if (step === 1 && iso.valid) {
        setStep1Done(true);
        setStep(2);
      } else if (step === 2) {
        setStep3Done(true);
        setStep(surveyMode === 'quick' ? 4 : 3);
      } else if (step === 3) {
        setStep(4);
      }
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
      setPhotosSkippedLater(false);
      void drainPhotoUploads();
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
    if (photo.url.startsWith('blob:')) {
      URL.revokeObjectURL(photo.url);
    }
    photoUrlsRef.current = photoUrlsRef.current.filter((u) => u !== photo.url);
    setCapturedPhotos((prev) => prev.filter((p) => p.photoId !== photo.photoId));
    void logActivity(activeDepotId, {
      surface: 'desk',
      action: 'photo.deleted',
      severity: 'deleted',
      containerNo: iso.normalized || containerNo || null,
      visitId: visitId || null,
      surveyId: loadedSurveyId || surveyId || null,
      photoCount: 1,
      summary: `Removed ${photo.slotLabel || photo.slotCode} photo from Gate-In draft${containerNo ? ` (${formatContainerNo(containerNo)})` : ''}`,
      detail: { slot_code: photo.slotCode, stage: 'GATE_IN' },
    });
  }

  async function handleCompleteGateIn(sendToDeskOnly = false) {
    if (!activeDepotId || saving) return;
    setErrorMsg(null);
    setInfoMsg(null);

    if (!iso.valid) {
      setStep(1);
      setErrorMsg(`Cannot save: ${iso.message}`);
      return;
    }
    if (!truckNo.trim()) {
      setStep(1);
      setErrorMsg('Truck number is required before completing Gate In.');
      return;
    }

    setSaving(true);
    try {
      let activeVisitId = visitId;
      let arrivalCmdId: string | undefined;

      // 1) Truck arrival command
      const customOccurredAtIso = istDateTimeLocalToIso(customGateInAt);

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
            ...(customOccurredAtIso ? { custom_occurred_at: customOccurredAtIso } : {}),
          },
          { depotId: activeDepotId }
        );

        void drain();
        const arrivalRow = await waitForOutboxResult(arrivalCmdId, 15_000);
        if (arrivalRow?.state === 'needs_attention' || arrivalRow?.state === 'rejected') {
          setErrorMsg(arrivalRow.last_error ?? 'Truck arrival was rejected by the server.');
          return;
        }
        if (arrivalRow?.state === 'applied' && typeof arrivalRow.result?.visit_id === 'string') {
          activeVisitId = arrivalRow.result.visit_id;
          setVisitId(activeVisitId);
        }
      }

      // 2) Survey submission — skip re-submitting if we loaded an untouched surveyor survey
      //    so the original survey number, surveyor identity, and linked photos stay preserved!
      let dependsOnForComplete: string | undefined;

      if (!loadedSurveyId || surveyEdited) {
        const combinedRemarks = [
          remarks.trim(),
          adviceNo.trim() ? `[Advice: ${adviceNo.trim()}]` : '',
          roofSkipReason ? `[Roof skipped: ${roofSkipReason}]` : '',
        ]
          .filter(Boolean)
          .join(' ');

        const activeSurveyId = loadedSurveyId && surveyEdited ? crypto.randomUUID() : surveyId;
        const surveyCmdId = await syncSend(
          'survey.submit',
          {
            survey_id: activeSurveyId,
            visit_id: activeVisitId || null,
            container_no: iso.normalized,
            kind: 'gate_in',
            mode: surveyMode,
            grade,
            cleanliness,
            send_to: sendTo,
            seal_no: sealNo.trim() || null,
            remarks: combinedRemarks,
            damages: damages.map((d) => ({
              face: d.side.toLowerCase(),
              x: d.x,
              y: d.y,
              damage_code: d.damageCode,
              size_cm: d.sizeCm ? Number(d.sizeCm) || null : null,
              remark: d.remark,
            })),
          },
          {
            depotId: activeDepotId,
            dependsOn: arrivalCmdId ? [arrivalCmdId] : [],
          }
        );

        await releaseSurveyPhotos(activeSurveyId, activeVisitId || null);
        dependsOnForComplete = surveyCmdId;
      }

      if (!activeVisitId) {
        void drain();
        setInfoMsg(
          'Saved offline on this device — arrival and survey are queued. Reconnect to complete Gate In and issue the Gate Pass.'
        );
        return;
      }

      if (sendToDeskOnly) {
        void drain();
        void queryClient.invalidateQueries({ queryKey: ['pending-surveyor-visits', activeDepotId] });
        void queryClient.invalidateQueries({ queryKey: ['gate-queue', activeDepotId] });
        void queryClient.invalidateQueries({ queryKey: ['pre-advices', activeDepotId] });
        void queryClient.invalidateQueries({ queryKey: ['surveys-list', activeDepotId] });
        setCompleted({
          visitId: activeVisitId,
          containerNo: iso.normalized,
          slotCode: null,
          tier: null,
          gatePassNo: null,
          eirNo: null,
          receiptNo: null,
          timestampIso: new Date().toISOString(),
          surveyMode,
          photoCount: capturedStandardCount,
          totalPhotos: totalPhotoSlots,
          pendingSync: false,
          completeCmdId: '',
          lineName: lines.find((l) => l.id === ownerPartyId)?.name ?? '—',
          loloTotalPaise: null,
          loloLabel: null,
        });
        setInfoMsg(
          `Submitted ${formatContainerNo(iso.normalized)} to Desk for Review. Ready in Gate-In Desk → "Pending from Surveyor".`
        );
        return;
      }

      // 3) Strict block/slot assignment (never unplaced when completing Gate-In)
      if (!selectedSlotObj || !selectedSlot) {
        setStep(4);
        setErrorMsg('Please select an available yard block before issuing the Gate Pass.');
        return;
      }

      // 4) Complete Gate In — CRITICAL: omit payment_mode completely for monthly/line billing
      //    because Postgres checks `if v_p ? 'payment_mode'`, which is TRUE for JSON `null`!
      const completePayload: Record<string, unknown> = {
        visit_id: activeVisitId,
        slot_id: selectedSlotObj.slot_id,
        tier: selectedSlot.tier,
        party_id: fromPartyId || null,
        ...(customOccurredAtIso ? { custom_occurred_at: customOccurredAtIso } : {}),
      };
      if (paymentMode !== 'line') {
        completePayload.payment_mode = paymentMode;
        if (paymentRef.trim()) {
          completePayload.payment_ref = paymentRef.trim();
        }
        if (loloPreview) {
          completePayload.payment_amount_paise = Number(loloPreview.totalPaise);
        }
      }

      const completeCmdId = await syncSend('gate.in_complete', completePayload, {
        depotId: activeDepotId,
        dependsOn: dependsOnForComplete ? [dependsOnForComplete] : [],
      });

      void drain();
      const completeRow = await waitForOutboxResult(completeCmdId, 15_000);
      if (completeRow?.state === 'needs_attention' || completeRow?.state === 'rejected') {
        setErrorMsg(completeRow.last_error ?? 'Gate In could not be completed by the server.');
        return;
      }

      const gpNo =
        completeRow?.state === 'applied' && typeof completeRow.result?.gate_pass_no === 'string'
          ? completeRow.result.gate_pass_no
          : null;
      const eirNo =
        completeRow?.state === 'applied' && typeof completeRow.result?.eir_no === 'string'
          ? completeRow.result.eir_no
          : null;
      const receiptNo =
        completeRow?.state === 'applied' && typeof completeRow.result?.receipt_no === 'string'
          ? completeRow.result.receipt_no
          : null;

      void queryClient.invalidateQueries({ queryKey: ['pending-surveyor-visits', activeDepotId] });
      void queryClient.invalidateQueries({ queryKey: ['gate-queue', activeDepotId] });
      void queryClient.invalidateQueries({ queryKey: ['pre-advices', activeDepotId] });
      void queryClient.invalidateQueries({ queryKey: ['yard-map-bundle', activeDepotId] });
      void queryClient.invalidateQueries({ queryKey: ['slot-stack', activeDepotId] });
      void queryClient.invalidateQueries({ queryKey: ['daily-stock', activeDepotId] });

      setCompleted({
        visitId: activeVisitId,
        containerNo: iso.normalized,
        slotCode: selectedSlotObj.code,
        tier: selectedSlot.tier,
        gatePassNo: gpNo,
        eirNo,
        receiptNo,
        timestampIso: new Date().toISOString(),
        surveyMode,
        photoCount: capturedStandardCount,
        totalPhotos: totalPhotoSlots,
        pendingSync: !gpNo,
        completeCmdId,
        lineName: lines.find((l) => l.id === ownerPartyId)?.name ?? '—',
        loloTotalPaise: loloPreview ? Number(loloPreview.totalPaise) : null,
        loloLabel: loloPreview?.tariffName ?? null,
      });
    } finally {
      setSaving(false);
    }
  }

  function handleNextTruck() {
    setCompleted(null);
    setVisitId('');
    setPrefillVisitId(null);
    setLoadedSurveyId(null);
    setLoadedSurveyNo(null);
    setRemotePhotoCount(0);
    setSurveyEdited(false);
    lastAppliedPrefillRef.current = null;
    setSurveyId(crypto.randomUUID());
    setSelectedPreAdviceId(null);
    setStep(1);
    setStep1Done(false);
    setStep3Done(false);
    setContainerNo('');
    setTruckNo('');
    setDriverName('');
    setDriverMobile('');
    setDriverLicence('');
    setAdviceNo('');
    setSealNo('');
    setRemarks('');
    setDamages([]);
    setDamageFormOpen(false);
    setCapturedPhotos([]);
    setPhotosSkippedLater(false);
    setRoofSkipReason('');
    setSurveyMode('full');
    setSelectedSlot(null);
    setPaymentMode('line');
    setPaymentRef('');
    setCustomGateInAt('');
    setErrorMsg(null);
    setInfoMsg(null);
  }

  async function handleDeleteGateInEntry(target: {
    visitId?: string | null;
    surveyId?: string | null;
    containerNo?: string | null;
  }) {
    if (!activeDepotId || cancellingId) return;
    const label = target.containerNo ? formatContainerNo(target.containerNo) : 'this Gate-In entry';
    const ok = window.confirm(
      `Delete / Cancel ${label}? This cancels the entry and removes it from active queues (audit trail is kept).`
    );
    if (!ok) return;
    const key = target.visitId ?? target.surveyId ?? 'current';
    setCancellingId(key);
    setErrorMsg(null);
    try {
      if (target.visitId) {
        const cmdId = await syncSend(
          'gate.cancel',
          { visit_id: target.visitId, reason: 'Deleted from Gate-In Desk' },
          { depotId: activeDepotId }
        );
        void drain();
        const row = await waitForOutboxResult(cmdId, 12_000);
        if (row?.state === 'rejected' || row?.state === 'needs_attention') {
          setErrorMsg(row.last_error ?? 'Could not cancel Gate-In entry.');
          return;
        }
      } else if (target.surveyId) {
        const cmdId = await syncSend(
          'survey.cancel',
          { survey_id: target.surveyId, reason: 'Deleted from Gate-In Desk' },
          { depotId: activeDepotId }
        );
        void drain();
        const row = await waitForOutboxResult(cmdId, 12_000);
        if (row?.state === 'rejected' || row?.state === 'needs_attention') {
          setErrorMsg(row.last_error ?? 'Could not delete survey.');
          return;
        }
      }
      void logActivity(activeDepotId, {
        surface: 'desk',
        action: target.visitId ? 'gate_in.deleted' : 'gate_in.draft_deleted',
        severity: 'deleted',
        containerNo: target.containerNo ?? null,
        visitId: target.visitId ?? null,
        surveyId: target.surveyId ?? null,
        photoCount: capturedPhotos.length || remotePhotoCount,
        summary: `Deleted Gate-In entry for ${label}${capturedPhotos.length || remotePhotoCount ? ` (${capturedPhotos.length || remotePhotoCount} photos)` : ''}`,
        detail: { reason: 'Deleted from Gate-In Desk' },
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['pending-surveyor-visits', activeDepotId] }),
        queryClient.invalidateQueries({ queryKey: ['surveys-list', activeDepotId] }),
        queryClient.invalidateQueries({ queryKey: ['gate-queue', activeDepotId] }),
        queryClient.invalidateQueries({ queryKey: ['daily-stock', activeDepotId] }),
        queryClient.invalidateQueries({ queryKey: ['yard-map-bundle', activeDepotId] }),
      ]);
      if (target.visitId === visitId || !target.visitId) {
        handleNextTruck();
      }
      setInfoMsg(`Deleted / Cancelled ${label}.`);
    } finally {
      setCancellingId(null);
    }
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

  const stepItems = [
    { n: 1, label: 'Container', done: step1Done && iso.valid },
    { n: 2, label: surveyMode === 'quick' ? 'Quick Survey' : 'Survey', done: step3Done },
    { n: 3, label: photosSkippedLater ? 'Photos (pending)' : 'Photos', done: allPhotosDone },
    { n: 4, label: 'Block & Save', done: Boolean(completed) },
  ];

  return (
    <div className="space-y-4">
      {/* Header matching AI Studio */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold">Gate In (Empty Return)</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Receive empty containers from importers, CFS, ports, or lessors with live survey &amp; smart slot allocation · Enter = next field, Ctrl+Enter = next step
          </p>
        </div>
        <div
          className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold ${
            isQueueBusy
              ? 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200'
              : 'border-[#E2DBD0] bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
          }`}
        >
          <Clock className="h-3.5 w-3.5 text-[#E88B2A]" />
          <span className="font-mono-code">Queue: {queueCount} trucks</span>
        </div>
      </div>

      {/* Queue Busy Amber Banner */}
      {isQueueBusy && !completed && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs dark:border-amber-700 dark:bg-amber-950/35">
          <div className="flex items-center gap-2 font-medium text-amber-900 dark:text-amber-200">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
            <span>
              <strong>Gate-In queue busy ({queueCount} waiting)</strong> — Quick Survey lets you admit trucks now and capture the {totalPhotoSlots} gate-in photos inside the yard within 24h.
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              const next = surveyMode === 'quick' ? 'full' : 'quick';
              setSurveyMode(next);
              setPhotosSkippedLater(next === 'quick');
              if (next === 'quick') setStep(2);
            }}
            className="shrink-0 rounded-lg bg-[#E88B2A] px-3 py-1.5 font-semibold text-[#0A1628]"
          >
            {surveyMode === 'quick' ? 'Quick Survey ON ✓' : 'Use Quick Survey'}
          </button>
        </div>
      )}

      {/* Pending from Surveyor ("Place later") — Ready for Desk Verification & Gate Pass */}
      {pendingSurveyorVisits.length > 0 && !completed && (
        <div className="rounded-xl border border-amber-300 bg-amber-50/70 p-3 dark:border-amber-700 dark:bg-amber-950/30">
          <div className="mb-2 flex items-center justify-between gap-2 text-xs font-semibold text-amber-950 dark:text-amber-200">
            <span>
              Pending from Surveyor — Ready for Verification &amp; Gate Pass ({pendingSurveyorVisits.length})
            </span>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {pendingSurveyorVisits.slice(0, 9).map((sv) => (
              <div
                key={sv.visit_id}
                className="flex min-w-0 items-center justify-between gap-2 rounded-lg border border-amber-300/80 bg-white p-2.5 text-xs dark:border-amber-800 dark:bg-slate-900"
              >
                <div className="min-w-0">
                  <div className="font-mono-code truncate font-bold text-[#0A1628] dark:text-white">
                    {formatContainerNo(sv.container_no)}
                  </div>
                  <div className="truncate text-[11px] text-slate-500">
                    {sv.truck_no || '—'} · Grade {sv.grade || '—'} · {sv.photo_count}/8 photos
                    {sv.survey_number ? ` · ${sv.survey_number}` : ''}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      lastAppliedPrefillRef.current = null;
                      setPrefillVisitId(sv.visit_id);
                    }}
                    className="shrink-0 rounded-md bg-[#E88B2A] px-2.5 py-1.5 text-[11px] font-bold text-[#0A1628] hover:opacity-95"
                  >
                    Verify &amp; Issue GP
                  </button>
                  <button
                    type="button"
                    disabled={cancellingId === sv.visit_id}
                    onClick={() =>
                      void handleDeleteGateInEntry({
                        visitId: sv.visit_id,
                        containerNo: sv.container_no,
                      })
                    }
                    title="Delete / Cancel this pending Gate-In entry"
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

      {/* Pre-Advised Return Trucks Bar */}
      {pendingPreAdvices.length > 0 && !completed && (
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
          <div className="mb-2 text-xs font-semibold">Pre-Advised Return Trucks at Gate</div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {pendingPreAdvices.slice(0, 6).map((pa) => (
              <div
                key={pa.id}
                className="flex min-w-0 items-center justify-between gap-2 rounded-lg border border-[#E2DBD0] bg-[#F9F7F3] p-2.5 text-xs dark:border-slate-700 dark:bg-slate-800/60"
              >
                <div className="min-w-0">
                  <div className="font-mono-code truncate font-bold">{pa.truck_no || '—'}</div>
                  <div className="font-mono-code truncate text-[11px] text-slate-500">
                    {pa.container_no ? formatContainerNo(pa.container_no) : 'Assign at gate'}
                    {pa.slot_window ? ` · ${pa.slot_window}` : ''}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => applyPreAdvice(pa)}
                  className="shrink-0 rounded bg-[#0A1628] px-2.5 py-1 text-[11px] font-semibold text-white hover:opacity-90"
                >
                  Use
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Global Alerts */}
      {errorMsg && (
        <div className="flex items-start gap-2 rounded-xl border border-red-300 bg-red-50 p-3 text-xs text-red-800 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
          <span>{errorMsg}</span>
        </div>
      )}
      {infoMsg && !completed && (
        <div className="flex items-start gap-2 rounded-xl border border-sky-200 bg-sky-50 p-3 text-xs text-sky-900 dark:border-sky-800 dark:bg-sky-950/40 dark:text-sky-200">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-sky-600" />
          <span>{infoMsg}</span>
        </div>
      )}

      {/* Dedicated AI Studio Gate-In Complete Screen */}
      {completed ? (
        <div className="space-y-4 rounded-xl border border-emerald-300 bg-white p-6 dark:border-emerald-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-center gap-3 text-emerald-700 dark:text-emerald-400">
              <CheckCircle2 className="h-9 w-9 shrink-0" />
              <div>
                <h2 className="font-display text-xl font-bold">
                  {!completed.gatePassNo && !completed.pendingSync
                    ? 'Submitted to Desk for Review'
                    : `Gate-In Complete · ${completed.eirNo ?? (completed.pendingSync ? 'Issuing EIR…' : 'Saved')}`}
                </h2>
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  {completed.pendingSync ? (
                    <span className="inline-flex items-center gap-1.5">
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-[#E88B2A]" />
                      Syncing with server to issue your Gate Pass and EIR numbers…
                    </span>
                  ) : !completed.gatePassNo ? (
                    <>
                      Arrival, survey &amp; photos saved for{' '}
                      <strong className="font-mono-code">{formatContainerNo(completed.containerNo)}</strong>. Open{' '}
                      <strong>Gate-In Desk → Pending from Surveyor</strong> to verify and issue Gate Pass &amp; EIR.
                    </>
                  ) : (
                    <>
                      Gate Pass <strong className="font-mono-code">{completed.gatePassNo}</strong> &amp; EIR{' '}
                      <strong className="font-mono-code">{completed.eirNo}</strong> issued separately · Work order queued for handler · CODECO gate-in queued for {completed.lineName}
                    </>
                  )}
                </p>
              </div>
            </div>
            <LocationChip
              slotCode={completed.slotCode}
              tier={completed.tier}
              size="lg"
            />
          </div>

          {/* Summary Pills */}
          <div className="grid grid-cols-2 gap-3 rounded-xl border border-slate-100 bg-[#F9F7F3] p-4 text-xs sm:grid-cols-4 dark:border-slate-800 dark:bg-slate-800/60">
            <div>
              <div className="text-slate-500">Container</div>
              <div className="font-mono-code mt-0.5 font-bold">{formatContainerNo(completed.containerNo)}</div>
            </div>
            <div>
              <div className="text-slate-500">Gate Pass (Driver)</div>
              <div className="font-mono-code mt-0.5 font-bold text-[#B5630F] dark:text-[#E88B2A]">
                {completed.gatePassNo ?? (completed.pendingSync ? 'Issuing…' : 'Sent to Desk')}
              </div>
            </div>
            <div>
              <div className="text-slate-500">Photos</div>
              <div className="font-mono-code mt-0.5 font-bold">
                {completed.photoCount}/{completed.totalPhotos} ({completed.surveyMode === 'quick' ? 'Quick' : 'Full'})
              </div>
            </div>
            <div>
              <div className="text-slate-500">Completed (IST)</div>
              <div className="font-mono-code mt-0.5 font-semibold">
                {formatIstDateTime(completed.timestampIso)}
              </div>
            </div>
          </div>

          {completed.loloTotalPaise !== null && (
            <div className="rounded-lg border border-[#E88B2A]/35 bg-amber-50/50 px-3.5 py-2 text-xs text-[#0A1628] dark:bg-amber-950/25 dark:text-amber-100">
              <strong>LOLO Handling:</strong> {completed.loloLabel ?? 'Lift-off'} ·{' '}
              <span className="font-mono-code font-bold">{formatInrFromPaise(completed.loloTotalPaise)}</span>
              {completed.receiptNo ? ` · Receipt: ${completed.receiptNo}` : ' · Monthly Line Bill'}
            </div>
          )}

          {/* Gate Pass, EIR & ZIP Download Buttons */}
          <div className="flex flex-wrap items-center gap-2 pt-2">
            {completed.gatePassNo ? (
              <>
                <a
                  href={`/api/docs/gatepass/${encodeURIComponent(completed.gatePassNo)}?download=1`}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#E88B2A] px-4 py-2 text-xs font-bold text-[#0A1628] shadow-xs transition hover:opacity-95"
                >
                  <Download className="h-3.5 w-3.5" /> Download Gate Pass (PDF)
                </a>
                <a
                  href={`/api/docs/gatepass/${encodeURIComponent(completed.gatePassNo)}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#E88B2A] bg-white px-3.5 py-2 text-xs font-semibold text-[#0A1628] hover:bg-amber-50 dark:bg-slate-900 dark:text-white"
                >
                  <FileText className="h-3.5 w-3.5 text-[#E88B2A]" /> Print Gate Pass (driver)
                </a>
              </>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-lg bg-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-500">
                <Loader2 className="h-3.5 w-3.5 animate-spin" /> Waiting for Gate Pass…
              </span>
            )}

            {completed.eirNo && (
              <>
                <a
                  href={`/api/docs/eir/${encodeURIComponent(completed.eirNo)}?download=1`}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#0A1628] px-3.5 py-2 text-xs font-semibold text-white hover:opacity-95"
                >
                  <Download className="h-3.5 w-3.5" /> Download EIR (PDF)
                </a>
                <a
                  href={`/api/docs/eir/${encodeURIComponent(completed.eirNo)}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-[#0A1628] hover:border-[#E88B2A] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                >
                  <Printer className="h-3.5 w-3.5" /> Print EIR (yard copy)
                </a>
              </>
            )}

            <ZipDownloadButton
              url={`/api/docs/container-bundle/${encodeURIComponent(completed.visitId)}`}
              fallbackFilename={`${completed.containerNo}_reports_and_photos.zip`}
              label="Download All ZIP (3 PDFs + Photos)"
              onError={(msg) => setErrorMsg(msg)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-[#0A1628] hover:border-[#E88B2A] disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            />

            {completed.slotCode && (
              <Link
                href={`/map?locate=${encodeURIComponent(completed.slotCode)}`}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold hover:border-[#E88B2A] dark:border-slate-700 dark:bg-slate-800"
              >
                <MapPin className="h-3.5 w-3.5 text-[#E88B2A]" /> Show on map
              </Link>
            )}

            <Link
              href={`/containers/${encodeURIComponent(completed.containerNo)}`}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold hover:border-[#E88B2A] dark:border-slate-700 dark:bg-slate-800"
            >
              Open Container
            </Link>

            <button
              type="button"
              onClick={handleNextTruck}
              className="ml-auto rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900"
            >
              Next Truck
            </button>
          </div>
        </div>
      ) : (
        /* Main 4-Step Form + Sticky Summary Card */
        <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-8" ref={formRef} onKeyDown={handleKeyDown}>
            {/* Single-line 4-step pill stepper */}
            <div className="flex flex-nowrap gap-1.5 overflow-x-auto rounded-xl border border-[#E2DBD0] bg-white p-2 dark:border-slate-800 dark:bg-slate-900">
              {stepItems.map((s) => (
                <button
                  key={s.n}
                  type="button"
                  onClick={() => setStep(s.n)}
                  title={`${s.n} ${s.label} (Ctrl+Enter to advance)`}
                  className={`flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                    step === s.n
                      ? 'bg-[#0A1628] text-white ring-2 ring-[#E88B2A]/60'
                      : s.done
                        ? 'border border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300'
                        : 'border border-[#E2DBD0] text-slate-600 hover:bg-slate-100 dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-800'
                  }`}
                >
                  <span className="flex h-4 w-4 items-center justify-center rounded-full bg-black/15 text-[11px] font-bold">
                    {s.done ? <Check className="h-3 w-3" /> : s.n}
                  </span>
                  <span>{s.label}</span>
                </button>
              ))}
            </div>

            {/* Active Step Card */}
            <div className="rounded-xl border border-[#E2DBD0] bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
              {/* STEP 1 — Container & Truck */}
              {step === 1 && (
                <div className="space-y-4 text-xs">
                  <h2 className="text-base font-semibold">1. Container &amp; Truck</h2>
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-slate-500">Container Number (ISO 6346)</label>
                      <div className="flex items-center gap-2">
                        <input
                          value={containerNo}
                          onChange={(e) => setContainerNo(e.target.value.toUpperCase())}
                          maxLength={11}
                          placeholder="e.g. ABCD1234567"
                          className="font-mono-code h-11 w-full rounded-lg border border-slate-300 bg-transparent px-3 text-base font-bold tracking-wider outline-none focus:border-[#0A1628] dark:border-slate-700"
                        />
                        <span
                          className={`font-mono-code flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border text-base font-bold ${
                            containerNo.length < 10
                              ? 'border-slate-200 bg-slate-50 text-slate-400'
                              : iso.valid
                                ? 'border-emerald-300 bg-emerald-50 text-emerald-700'
                                : 'border-red-300 bg-red-50 text-red-700'
                          }`}
                        >
                          {iso.expectedDigit ?? '?'}
                        </span>
                      </div>
                      {containerNo.length > 0 && (
                        <div className={`mt-1 text-[11px] font-medium ${iso.valid ? 'text-emerald-600' : 'text-red-600'}`}>
                          {iso.message}
                        </div>
                      )}
                    </div>

                    <div>
                      <label className="mb-1 block text-slate-500">Size / Type (ISO Code)</label>
                      <select
                        value={isoCode}
                        onChange={(e) => {
                          setIsoCode(e.target.value);
                          setSelectedSlot(null);
                        }}
                        className="h-11 w-full rounded-lg border border-slate-300 bg-white px-3 dark:border-slate-700 dark:bg-slate-800"
                      >
                        {(masters?.containerTypes ?? []).map((t) => (
                          <option key={t.id} value={t.iso_code}>
                            {t.label} ({t.iso_code}){t.tare_kg ? ` — Tare ${t.tare_kg} kg` : ''}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="mb-1 block text-slate-500">Shipping Line / Lessor</label>
                      <select
                        value={ownerPartyId}
                        onChange={(e) => setOwnerPartyId(e.target.value)}
                        className="h-11 w-full rounded-lg border border-slate-300 bg-white px-3 dark:border-slate-700 dark:bg-slate-800"
                      >
                        <option value="">Select shipping line</option>
                        {lines.map((l) => (
                          <option key={l.id} value={l.id}>
                            {l.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="mb-1 block text-slate-500">Truck Number *</label>
                      <input
                        value={truckNo}
                        onChange={(e) => setTruckNo(e.target.value.toUpperCase())}
                        placeholder="e.g. XX-00-XX-0000"
                        className="font-mono-code h-11 w-full rounded-lg border border-slate-300 bg-transparent px-3 outline-none focus:border-[#0A1628] dark:border-slate-700"
                      />
                    </div>

                    <div>
                      <label className="mb-1 block text-slate-500">Transporter</label>
                      <select
                        value={transporterId}
                        onChange={(e) => setTransporterId(e.target.value)}
                        className="h-11 w-full rounded-lg border border-slate-300 bg-white px-3 dark:border-slate-700 dark:bg-slate-800"
                      >
                        <option value="">Select transporter (optional)</option>
                        {transporters.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="mb-1 block text-slate-500">Driver Name &amp; Mobile</label>
                      <div className="grid grid-cols-2 gap-2">
                        <input
                          value={driverName}
                          onChange={(e) => setDriverName(e.target.value)}
                          placeholder="Driver name"
                          className="h-11 rounded-lg border border-slate-300 bg-transparent px-2.5 outline-none dark:border-slate-700"
                        />
                        <input
                          value={driverMobile}
                          onChange={(e) => setDriverMobile(e.target.value)}
                          placeholder="+91 ..."
                          className="font-mono-code h-11 rounded-lg border border-slate-300 bg-transparent px-2.5 outline-none dark:border-slate-700"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="mb-1 block text-slate-500">Driving Licence</label>
                      <input
                        value={driverLicence}
                        onChange={(e) => setDriverLicence(e.target.value)}
                        placeholder="Driving licence number"
                        className="font-mono-code h-11 w-full rounded-lg border border-slate-300 bg-transparent px-3 outline-none dark:border-slate-700"
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="mb-1 block text-slate-500">Gate</label>
                        <input
                          value={gate}
                          onChange={(e) => setGate(e.target.value)}
                          className="h-11 w-full rounded-lg border border-slate-300 bg-transparent px-3 outline-none dark:border-slate-700"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-slate-500">Lane</label>
                        <input
                          value={lane}
                          onChange={(e) => setLane(e.target.value)}
                          className="h-11 w-full rounded-lg border border-slate-300 bg-transparent px-3 outline-none dark:border-slate-700"
                        />
                      </div>
                    </div>
                  </div>

                  <div className="flex justify-end pt-2">
                    <button
                      type="button"
                      disabled={!iso.valid}
                      onClick={() => {
                        setStep1Done(true);
                        setStep(2);
                      }}
                      className="rounded-lg bg-[#E88B2A] px-4 py-2 font-semibold text-[#0A1628] disabled:opacity-50"
                    >
                      Save &amp; Continue →
                    </button>
                  </div>
                </div>
              )}

              {/* STEP 2 — Survey & Condition (IICL Diagram Optional) */}
              {step === 2 && (
                <div
                  className="space-y-4 text-xs"
                  onChangeCapture={() => {
                    if (loadedSurveyId) setSurveyEdited(true);
                  }}
                >
                  {loadedSurveyNo && !surveyEdited && (
                    <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-[11px] text-emerald-800">
                      Prefilled from surveyor report <strong className="font-mono-code">{loadedSurveyNo}</strong> ({remotePhotoCount}/{totalPhotoSlots} photos attached). Editing any field below creates an updated revision.
                    </div>
                  )}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-base font-semibold">
                      2. Survey &amp; Condition (IICL Diagram Optional)
                    </h2>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setDamages([]);
                          setDamageFormOpen(false);
                          setRemarks('Sound, no damage found');
                          if (loadedSurveyId) setSurveyEdited(true);
                          setStep3Done(true);
                          setStep(surveyMode === 'quick' ? 4 : 3);
                        }}
                        className="rounded-lg bg-emerald-600 px-3 py-1.5 font-semibold text-white hover:bg-emerald-700"
                      >
                        No damage — skip
                      </button>
                      <button
                        type="button"
                        onClick={() => setDamageFormOpen((v) => !v)}
                        className="rounded-lg border border-[#E88B2A] px-3 py-1.5 font-semibold text-[#B5630F] dark:text-[#E88B2A]"
                      >
                        {damageFormOpen ? 'Hide diagram' : '+ Add damage'}
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-slate-500">Condition Grade</label>
                      <select
                        value={grade}
                        onChange={(e) => setGrade(e.target.value as 'A' | 'B' | 'C' | 'D')}
                        className="h-11 w-full rounded-lg border border-slate-300 bg-white px-3 dark:border-slate-700 dark:bg-slate-800"
                      >
                        <option value="A">Grade A — Food grade / clean</option>
                        <option value="B">Grade B — General cargo</option>
                        <option value="C">Grade C — Damaged / needs repair</option>
                        <option value="D">Grade D — Heavy damage / hold</option>
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-slate-500">Cleanliness</label>
                      <select
                        value={cleanliness}
                        onChange={(e) => setCleanliness(e.target.value)}
                        className="h-11 w-full rounded-lg border border-slate-300 bg-white px-3 dark:border-slate-700 dark:bg-slate-800"
                      >
                        <option value="clean">Clean</option>
                        <option value="needs_sweep">Needs sweep</option>
                        <option value="needs_water_wash">Needs water wash</option>
                        <option value="needs_chemical_wash">Needs chemical wash</option>
                        <option value="odour">Odour</option>
                        <option value="old_labels">Old labels to remove</option>
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-slate-500">Send To</label>
                      <select
                        value={sendTo}
                        onChange={(e) =>
                          setSendTo(e.target.value as 'stack' | 'wash' | 'estimate' | 'pti')
                        }
                        className="h-11 w-full rounded-lg border border-slate-300 bg-white px-3 dark:border-slate-700 dark:bg-slate-800"
                      >
                        <option value="stack">Stack (Available)</option>
                        <option value="wash">Wash Bay</option>
                        <option value="estimate">M&amp;R Estimate</option>
                        <option value="pti">Reefer PTI</option>
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-slate-500">Seal No (optional)</label>
                      <input
                        value={sealNo}
                        onChange={(e) => setSealNo(e.target.value)}
                        className="font-mono-code h-11 w-full rounded-lg border border-slate-300 bg-transparent px-3 outline-none dark:border-slate-700"
                      />
                    </div>
                  </div>

                  {/* Interactive 6-side Container Diagram */}
                  {damageFormOpen && (
                    <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-700 dark:bg-slate-800/60">
                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                        <select
                          value={newDmgCode}
                          onChange={(e) => setNewDmgCode(e.target.value)}
                          className="rounded border border-slate-300 bg-white px-2 py-1.5 dark:border-slate-600 dark:bg-slate-900"
                        >
                          {IICL_DAMAGE_CODES.map((d) => (
                            <option key={d.code} value={d.code}>
                              {d.label}
                            </option>
                          ))}
                        </select>
                        <input
                          value={newDmgComponent}
                          onChange={(e) => setNewDmgComponent(e.target.value)}
                          placeholder="Component"
                          className="rounded border border-slate-300 bg-white px-2 py-1.5 dark:border-slate-600 dark:bg-slate-900"
                        />
                        <input
                          value={newDmgSizeCm}
                          onChange={(e) => setNewDmgSizeCm(e.target.value)}
                          placeholder="Size (cm)"
                          className="rounded border border-slate-300 bg-white px-2 py-1.5 dark:border-slate-600 dark:bg-slate-900"
                        />
                        <input
                          value={newDmgRemark}
                          onChange={(e) => setNewDmgRemark(e.target.value)}
                          placeholder="Repair note"
                          className="rounded border border-slate-300 bg-white px-2 py-1.5 dark:border-slate-600 dark:bg-slate-900"
                        />
                      </div>
                      <ContainerDiagram
                        damages={damages}
                        interactive
                        onAddPoint={handleAddDamagePoint}
                      />
                    </div>
                  )}

                  {damages.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="font-semibold">Recorded Damages ({damages.length})</div>
                      {damages.map((d) => (
                        <div
                          key={d.id}
                          className="flex items-center justify-between rounded-lg border border-slate-200 p-2.5 dark:border-slate-700"
                        >
                          <div>
                            <span className="font-semibold">
                              #{d.number} {d.side}
                            </span>{' '}
                            · {d.damageCode} · {d.component} {d.sizeCm ? `· ${d.sizeCm} cm` : ''}
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setDamages((prev) => prev.filter((x) => x.id !== d.id));
                              if (loadedSurveyId) setSurveyEdited(true);
                            }}
                            className="rounded p-1 text-red-600 hover:bg-red-50"
                            aria-label="Remove damage point"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  <div>
                    <label className="mb-1 block text-slate-500">Inspection Remarks</label>
                    <textarea
                      rows={2}
                      value={remarks}
                      onChange={(e) => setRemarks(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-transparent px-3 py-2 outline-none dark:border-slate-700"
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => setStep(1)}
                      className="rounded-lg border border-slate-300 px-3 py-2 dark:border-slate-700"
                    >
                      ← Back
                    </button>
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50/70 px-2.5 py-1.5 font-medium text-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
                        <input
                          type="checkbox"
                          checked={surveyMode === 'quick'}
                          onChange={(e) => {
                            const quick = e.target.checked;
                            setSurveyMode(quick ? 'quick' : 'full');
                            if (quick) setPhotosSkippedLater(true);
                          }}
                          className="accent-[#E88B2A]"
                        />
                        Quick survey (add photos later)
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          setStep3Done(true);
                          setStep(surveyMode === 'quick' ? 4 : 3);
                        }}
                        className="rounded-lg bg-[#E88B2A] px-4 py-2 font-semibold text-[#0A1628]"
                      >
                        {surveyMode === 'quick' ? 'Skip to Block & Save →' : 'Confirm Survey →'}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* STEP 3 — Photos */}
              {step === 3 && (
                <div className="space-y-4">
                  {remotePhotoCount > 0 && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-900">
                      <span>
                        <strong>{remotePhotoCount} of {totalPhotoSlots} photo(s)</strong> already uploaded from surveyor phone for this visit.
                      </span>
                      {loadedSurveyId && (
                        <a
                          href={`/api/docs/survey/${encodeURIComponent(loadedSurveyId)}`}
                          target="_blank"
                          rel="noreferrer"
                          className="rounded border border-emerald-400 bg-white px-2.5 py-1 font-semibold text-emerald-800 hover:bg-emerald-100"
                        >
                          Preview Surveyor Photos PDF
                        </a>
                      )}
                    </div>
                  )}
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
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 text-xs">
                    <button
                      type="button"
                      onClick={() => setStep(2)}
                      className="rounded-lg border border-slate-300 px-3 py-2 dark:border-slate-700"
                    >
                      ← Back
                    </button>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setPhotosSkippedLater(true);
                          setSurveyMode('quick');
                          setStep(4);
                        }}
                        className="rounded-lg border border-amber-400 bg-amber-50 px-3.5 py-2 font-semibold text-amber-900 dark:bg-amber-950/35 dark:text-amber-200"
                      >
                        Skip photos · add later
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setPhotosSkippedLater(false);
                          setStep(4);
                        }}
                        className="rounded-lg bg-[#E88B2A] px-4 py-2 font-semibold text-[#0A1628]"
                      >
                        Yard Block &amp; Save →
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* STEP 4 — Yard Block Assignment & LOLO */}
              {step === 4 && (
                <div className="space-y-4 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-base font-semibold">
                      4. Yard Block Assignment &amp; LOLO
                    </h2>
                    <span className="font-mono-code inline-flex items-center gap-1.5 rounded-lg border border-[#E2DBD0] bg-[#FAF8F4] px-2.5 py-1 text-xs font-bold text-[#0A1628] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100">
                      <MapPin className="h-3.5 w-3.5 text-[#E88B2A]" />
                      {selectedSlot ? `Block ${selectedSlot.blockCode}` : 'No block selected'}
                    </span>
                  </div>

                  {/* Surveyor Captured Photos Preview (if any) */}
                  {capturedPhotos.length > 0 && (
                    <div className="rounded-xl border border-[#E2DBD0] bg-[#F9F7F3] p-3.5 dark:border-slate-700 dark:bg-slate-800/60">
                      <div className="mb-2 flex items-center justify-between">
                        <span className="font-semibold text-[#0A1628] dark:text-slate-100">
                          Surveyor &amp; Gate Photos ({capturedPhotos.length}/{totalPhotoSlots})
                        </span>
                        <button
                          type="button"
                          onClick={() => setStep(3)}
                          className="text-[11px] font-semibold text-[#E88B2A] hover:underline"
                        >
                          Open Photo Studio →
                        </button>
                      </div>
                      <div className="grid grid-cols-4 gap-2 sm:grid-cols-8">
                        {capturedPhotos.map((ph) => (
                          <button
                            key={ph.photoId}
                            type="button"
                            onClick={() =>
                              setLightboxUrl({ url: ph.url, label: ph.slotLabel || ph.slotCode })
                            }
                            className="group relative aspect-square overflow-hidden rounded-lg border border-[#E2DBD0] bg-slate-100 dark:border-slate-700 dark:bg-slate-900"
                            title={`View ${ph.slotLabel || ph.slotCode}`}
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={ph.url}
                              alt={ph.slotLabel || ph.slotCode}
                              className="h-full w-full object-cover transition-transform group-hover:scale-105"
                            />
                            <span className="absolute inset-x-0 bottom-0 truncate bg-black/65 px-1 py-0.5 text-[9px] font-semibold text-white">
                              {ph.slotCode}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Block-Only Yard Picker (no bay/row/tier arrangement picker) */}
                  <YardBlockPicker
                    blocks={mapBlocks}
                    slots={mapSlots}
                    sizeFt={sizeFt}
                    lineName={lineShortOrName}
                    grade={grade}
                    sendTo={sendTo}
                    visitId={visitId || null}
                    containerNo={containerNo ? formatContainerNo(containerNo) : undefined}
                    value={selectedSlot}
                    onChange={setSelectedSlot}
                  />

                  {/* Live LOLO Handling Charge Card (from real tariff_rates) */}
                  <div className="space-y-2.5 rounded-xl border border-[#E88B2A]/50 bg-amber-50/60 p-3.5 dark:bg-amber-950/25">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-sm font-semibold text-[#0A1628] dark:text-white">
                          LOLO Handling — Lift-off ({sizeFt} ft)
                        </div>
                        <div className="text-[11px] text-slate-600 dark:text-slate-300">
                          {loloPreview
                            ? `Tariff: ${loloPreview.tariffName} · SAC ${loloPreview.sac} · Bill to: ${loloPreview.billTo}`
                            : 'Resolved automatically from depot tariff rates on save'}
                        </div>
                      </div>
                      {loloPreview && (
                        <div className="font-mono-code text-right">
                          <div className="text-sm font-bold tabular-nums text-[#0A1628] dark:text-[#E88B2A]">
                            {loloPreview.basePaise === 0n
                              ? '₹0.00 (Included)'
                              : formatInrFromPaise(loloPreview.totalPaise)}
                          </div>
                          {loloPreview.basePaise > 0n && (
                            <div className="text-[11px] tabular-nums text-slate-500">
                              Base {formatInrFromPaise(loloPreview.basePaise)} + {loloPreview.gstPct}% GST ({formatInrFromPaise(loloPreview.gstPaise)})
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="grid grid-cols-1 gap-2.5 border-t border-[#E88B2A]/20 pt-2 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-[11px] text-slate-500">
                          Settlement / Payment Mode
                        </label>
                        <select
                          value={paymentMode}
                          onChange={(e) =>
                            setPaymentMode(e.target.value as 'line' | 'cash' | 'upi' | 'card')
                          }
                          className="h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                        >
                          <option value="line">Monthly Line Bill</option>
                          <option value="upi">Gate UPI Receipt</option>
                          <option value="cash">Gate Cash Receipt</option>
                          <option value="card">Gate Card Receipt</option>
                        </select>
                      </div>
                      {paymentMode !== 'line' && (
                        <div>
                          <label className="mb-1 block text-[11px] text-slate-500">
                            Receipt / UTR Ref (optional)
                          </label>
                          <input
                            value={paymentRef}
                            onChange={(e) => setPaymentRef(e.target.value.toUpperCase())}
                            placeholder="UPI / cash receipt ref"
                            className="font-mono-code h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 dark:border-slate-700 dark:bg-slate-900"
                          />
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Optional Custom Gate-In Date & Time (IST) */}
                  <div className="rounded-xl border border-[#E2DBD0] bg-slate-50/80 p-3 dark:border-slate-700 dark:bg-slate-800/50">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <Clock className="h-3.5 w-3.5 text-[#E88B2A]" />
                        <span className="font-semibold text-[#0A1628] dark:text-slate-100">
                          Gate-In Date &amp; Time (IST) — Optional
                        </span>
                      </div>
                      {customGateInAt && (
                        <button
                          type="button"
                          onClick={() => setCustomGateInAt('')}
                          className="text-[11px] font-semibold text-[#E88B2A] hover:underline"
                        >
                          Reset to current time
                        </button>
                      )}
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <input
                        type="datetime-local"
                        value={customGateInAt}
                        onChange={(e) => setCustomGateInAt(e.target.value)}
                        aria-label="Custom Gate-In Date and Time (IST)"
                        className="font-mono-code h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                      />
                      <span className="text-[11px] text-slate-500">
                        {customGateInAt
                          ? 'Selected IST time will be recorded as the Gate-In timestamp.'
                          : 'Leave empty to use the current server time automatically.'}
                      </span>
                    </div>
                  </div>

                  {!canSaveGateIn && (
                    <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 font-medium text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
                      {!iso.valid ? iso.message : ''}
                      {!truckNo.trim() ? ' Truck number is required in Step 1.' : ''}
                      {iso.valid && truckNo.trim() && !selectedSlot
                        ? ' Select an available yard block above before issuing Gate Pass.'
                        : ''}
                    </div>
                  )}

                  {canSaveGateIn && capturedStandardCount < totalPhotoSlots && (
                    <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-2.5 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
                      {capturedStandardCount} of {totalPhotoSlots} photos captured — pending photos never block Gate In and can be added inside the yard within 24 hours.
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setStep(surveyMode === 'quick' ? 2 : 3)}
                        className="rounded-lg border border-slate-300 px-3 py-2 dark:border-slate-700"
                      >
                        ← Back
                      </button>
                      <button
                        type="button"
                        disabled={saving || Boolean(cancellingId)}
                        onClick={() => {
                          if (visitId || loadedSurveyId) {
                            void handleDeleteGateInEntry({
                              visitId: visitId || null,
                              surveyId: loadedSurveyId || null,
                              containerNo: iso.normalized || containerNo || null,
                            });
                          } else {
                            if (containerNo.trim() || capturedPhotos.length > 0) {
                              void logActivity(activeDepotId, {
                                surface: 'desk',
                                action: 'gate_in.draft_deleted',
                                severity: 'deleted',
                                containerNo: iso.normalized || containerNo || null,
                                photoCount: capturedPhotos.length,
                                summary: `Discarded unsynced Gate-In draft${containerNo ? ` for ${formatContainerNo(containerNo)}` : ''} (${capturedPhotos.length} photo${capturedPhotos.length === 1 ? '' : 's'})`,
                                detail: { stage: 'GATE_IN', truck_no: truckNo || null },
                              });
                            }
                            handleNextTruck();
                            setInfoMsg('Draft Gate-In cleared.');
                          }
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-3 py-2 font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300"
                      >
                        <Trash2 className="h-3.5 w-3.5" /> Delete Entry
                      </button>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={!canSubmitToDesk || saving}
                        onClick={() => void handleCompleteGateIn(true)}
                        title="Save arrival, survey & photos and send to Desk for review before issuing Gate Pass"
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[#0A1628]/40 bg-white px-4 py-2.5 font-semibold text-[#0A1628] hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
                      >
                        Submit to Desk for Review
                      </button>
                      <button
                        type="button"
                        disabled={!canSaveGateIn || saving}
                        onClick={() => void handleCompleteGateIn(false)}
                        title="Save Gate-In record, log LOLO fee, and issue Gate Pass & EIR (Ctrl+Enter)"
                        className="inline-flex items-center gap-2 rounded-lg bg-[#E88B2A] px-5 py-2.5 font-semibold text-[#0A1628] hover:bg-[#d67d20] disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                        {saving ? 'Saving & Issuing Gate Pass…' : 'Save Gate-In & Issue Gate Pass'}
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Sticky Right Gate-In Summary (exact AI Studio layout) */}
          <aside className="sticky top-20 space-y-3 rounded-xl border border-[#E2DBD0] bg-white p-4 text-xs lg:col-span-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="border-b border-slate-100 pb-2 text-sm font-semibold dark:border-slate-800">
              Gate-In Summary
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">Container</span>
              <span className="font-mono-code font-bold">
                {containerNo ? formatContainerNo(containerNo) : '—'}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">Line / Type</span>
              <span className="text-right">
                {lineName} · {selectedTypeObj?.label ?? isoCode}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">Truck</span>
              <span className="font-mono-code">{truckNo || '—'}</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500">Grade</span>
              <GradeChip grade={grade} />
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">Cleanliness</span>
              <span className="capitalize">{cleanliness.replace(/_/g, ' ')}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">Photos</span>
              <span
                className={`font-mono-code font-semibold ${
                  allPhotosDone ? 'text-emerald-600' : 'text-amber-700 dark:text-amber-400'
                }`}
              >
                {capturedStandardCount}/{totalPhotoSlots}{' '}
                {allPhotosDone ? 'done' : surveyMode === 'quick' ? '(add later)' : 'captured'}
              </span>
            </div>
            <div className="flex items-center justify-between border-t border-slate-100 pt-2 dark:border-slate-800">
              <span className="text-slate-500">Target Block</span>
              <span className="font-mono-code font-bold text-[#0A1628] dark:text-slate-100">
                {selectedSlot ? `Block ${selectedSlot.blockCode}` : '—'}
              </span>
            </div>
            <div className="space-y-1 border-t border-slate-100 pt-2 dark:border-slate-800">
              <div className="flex items-center justify-between">
                <span className="text-slate-500">Lift-off LOLO</span>
                <span className="font-mono-code font-bold tabular-nums text-[#0A1628] dark:text-[#E88B2A]">
                  {loloPreview
                    ? loloPreview.basePaise === 0n
                      ? '₹0.00 (Included)'
                      : formatInrFromPaise(loloPreview.totalPaise)
                    : 'Auto at save'}
                </span>
              </div>
              {loloPreview && loloPreview.basePaise > 0n && (
                <div className="text-[11px] leading-snug text-slate-600 dark:text-slate-300">
                  {paymentMode === 'line'
                    ? `Base ${formatInrFromPaise(loloPreview.basePaise)} + GST ${formatInrFromPaise(loloPreview.gstPaise)} · Billed to ${loloPreview.billTo}`
                    : `Collect now ${formatInrFromPaise(loloPreview.totalPaise)} · ${paymentMode.toUpperCase()}`}
                </div>
              )}
            </div>
          </aside>
        </div>
      )}

      {lightboxUrl && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
          onClick={() => setLightboxUrl(null)}
        >
          <div
            className="relative max-h-[90vh] max-w-3xl overflow-hidden rounded-xl bg-slate-900 p-2 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-2 flex items-center justify-between px-2 text-xs font-semibold text-white">
              <span>{lightboxUrl.label}</span>
              <button
                type="button"
                onClick={() => setLightboxUrl(null)}
                className="rounded bg-white/15 px-2 py-1 hover:bg-white/25"
              >
                Close ✕
              </button>
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={lightboxUrl.url}
              alt={lightboxUrl.label}
              className="max-h-[80vh] w-auto rounded-lg object-contain"
            />
          </div>
        </div>
      )}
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
