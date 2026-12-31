'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  Camera,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Delete,
  Download,
  Droplets,
  FileText,
  Home,
  KeyRound,
  LayoutDashboard,
  Loader2,
  LogOut,
  Map as MapIcon,
  MapPin,
  Menu,
  RefreshCw,
  RotateCw,
  ScrollText,
  Search,
  ThermometerSnowflake,
  Trash2,
  Upload,
  UploadCloud,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import {
  AngleOutlineGuide,
  LiveCameraModal,
  ROOF_SKIP_REASONS,
  type GatePhotoSlotSpec,
} from '@/components/gate/camera-photo-studio';
import {
  type SelectedYardSlot,
} from '@/components/gate/mini-yard-slot-picker';
import { YardBlockPicker } from '@/components/gate/yard-block-picker';
import { SurveyorGateOutFlow } from '@/components/surveyor/surveyor-gate-out-flow';
import { useDepotSession, useSyncStatus } from '@/components/providers';
import { SyncStatusPill } from '@/components/sync-status-pill';
import { StatusChip } from '@/components/ui/status-chip';
import { ZipDownloadButton } from '@/components/ui/zip-download-button';
import {
  useDailyStock,
  useGateMasters,
  useGateQueue,
  useMySurveyorHistory,
  usePendingPhotos,
  usePreAdvices,
  useYardMapData,
} from '@/lib/data';
import { formatIstDateTime, istDateKey } from '@/lib/domain/dates';
import { getNextExtraPhotoSlot, isExtraPhotoSlot, MAX_EXTRA_PHOTOS } from '@/lib/domain/photo-angles';
import { formatContainerNo, normalizeTruckNo, validateIsoContainer } from '@/lib/domain/iso6346';
import { suggestBestSlots } from '@/lib/domain/yard';
import { isSurveyorOnlyRole } from '@/lib/domain/roles';
import { SURVEYOR_I18N, type SurveyorLocale } from '@/lib/i18n/surveyor';
import { getSupabaseBrowserClient, isSupabaseConfigured } from '@/lib/supabase/client';
import {
  captureAndStorePhoto,
  drain,
  drainPhotoUploads,
  getSyncDb,
  logActivity,
  releaseSurveyPhotos,
  syncSend,
  waitForSurveyPhotosSynced,
  type OutboxRow,
} from '@/lib/sync';

type PhoneScreen =
  | 'pin'
  | 'home'
  | 'gate-in'
  | 'quick-survey'
  | 'gate-out'
  | 'reinspect'
  | 'pti'
  | 'mark-loc'
  | 'pending-photos'
  | 'add-photos-later'
  | 'my-surveys'
  | 'done';

const DIGITS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];
const PIN_SESSION_KEY = 'eyp_surveyor_pin_ok';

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

interface CapturedThumb {
  photoId: string;
  slotCode: string;
  slotLabel: string;
  url: string;
  bytes: number;
}

interface SubmittedSummary {
  surveyId: string;
  surveyNumber: string | null;
  containerNo: string;
  grade: string;
  condition: string;
  slotLabel: string;
  photoStatus: 'Complete' | 'Pending';
  surveyType: 'full' | 'quick' | 'gate_out' | 'reinspection';
  visitId: string | null;
  timestampIso: string;
  syncedLabel: string;
  sentToDesk?: boolean;
  gatePassNo?: string | null;
  eirNo?: string | null;
  pendingDocs?: boolean;
  completeCmdId?: string | null;
}

export default function SurveyorPwaPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { activeDepotId, activeMembership, userId, userEmail, signOut } = useDepotSession();
  const surveyorOnly = isSurveyorOnlyRole(activeMembership?.role);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [isDesktopFrame, setIsDesktopFrame] = useState(false);

  // Only show the PC phone-mockup + QR card on real desktop browsers (>=1024px, non-mobile/non-touch).
  // Mobile browsers (portrait, landscape/horizontal, or "Desktop site" mode) always render full-screen.
  useEffect(() => {
    const check = () => {
      const ua = navigator.userAgent || '';
      const isMobileUa =
        /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Mobile/i.test(ua);
      const isTouchOnly = window.matchMedia('(hover: none) and (pointer: coarse)').matches;
      setIsDesktopFrame(!isMobileUa && !isTouchOnly && window.innerWidth >= 1024);
    };
    check();
    window.addEventListener('resize', check);
    window.addEventListener('orientationchange', check);
    return () => {
      window.removeEventListener('resize', check);
      window.removeEventListener('orientationchange', check);
    };
  }, []);
  const syncStatus = useSyncStatus();
  const configured = isSupabaseConfigured();

  const mastersQuery = useGateMasters(activeDepotId);
  const queueQuery = useGateQueue(activeDepotId);
  const paQuery = usePreAdvices(activeDepotId);
  const pendingQuery = usePendingPhotos(activeDepotId);
  const myHistoryQuery = useMySurveyorHistory(activeDepotId, userId);
  const mapQuery = useYardMapData(activeDepotId);
  const stockQuery = useDailyStock(activeDepotId);

  const [locale, setLocale] = useState<SurveyorLocale>('en');
  const t = SURVEYOR_I18N[locale];

  // 6-digit passkey state
  const [operatorName, setOperatorName] = useState<string>('');
  const [hasPinConfigured, setHasPinConfigured] = useState<boolean | null>(null);
  const [pinInput, setPinInput] = useState('');
  const [pinBusy, setPinBusy] = useState(false);
  const [pinMsg, setPinMsg] = useState<string | null>(null);
  const [screen, setScreen] = useState<PhoneScreen>('home');

  // Check signed-in surveyor's 6-digit passkey status on mount
  useEffect(() => {
    if (!configured) return;
    let active = true;
    const supabase = getSupabaseBrowserClient();
    void (async () => {
      try {
        const { data, error } = await supabase.rpc('get_my_pin_status');
        if (!active || error || !data) return;
        const res = data as { has_pin?: boolean; full_name?: string | null };
        if (res.full_name) setOperatorName(res.full_name);
        setHasPinConfigured(Boolean(res.has_pin));
        const unlocked =
          typeof window !== 'undefined' && sessionStorage.getItem(PIN_SESSION_KEY) === '1';
        if (res.has_pin && !unlocked) {
          setScreen('pin');
        }
      } catch {
        // Migration not applied yet — stay usable without blocking
      }
    })();
    return () => {
      active = false;
    };
  }, [configured]);

  const displayName = operatorName || userEmail?.split('@')[0] || 'Surveyor';

  // Scannable QR code on desktop launch panel
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [mobileUrl, setMobileUrl] = useState('');

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const url = `${window.location.origin}/surveyor`;
    setMobileUrl(url);
    // Skip generating the desktop launch QR code on phone viewports.
    if (window.innerWidth < 1024) return;
    let active = true;
    void import('qrcode')
      .then((mod) =>
        mod.default.toDataURL(url, {
          width: 148,
          margin: 1,
          color: { dark: '#0A1628', light: '#FFFFFF' },
        })
      )
      .then((d) => {
        if (active) setQrDataUrl(d);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  // Object URL cleanup
  const createdUrlsRef = useRef<string[]>([]);
  useEffect(() => {
    const refs = createdUrlsRef;
    return () => {
      for (const u of refs.current) URL.revokeObjectURL(u);
      refs.current = [];
    };
  }, []);

  // Live data collections
  const photoSlots = useMemo<GatePhotoSlotSpec[]>(
    () => mastersQuery.data?.photoSlots ?? [],
    [mastersQuery.data?.photoSlots]
  );
  const containerTypes = useMemo(
    () => mastersQuery.data?.containerTypes ?? [],
    [mastersQuery.data?.containerTypes]
  );
  const lines = useMemo(
    () => (mastersQuery.data?.parties ?? []).filter((p) => p.kind === 'line'),
    [mastersQuery.data?.parties]
  );
  const queue = useMemo(() => queueQuery.data ?? [], [queueQuery.data]);
  const pendingPreAdvices = useMemo(
    () =>
      (paQuery.data ?? []).filter(
        (p) => p.status === 'pending' && p.kind === 'return' && Boolean(p.container_no)
      ),
    [paQuery.data]
  );
  const pendingPhotos = useMemo(() => pendingQuery.data ?? [], [pendingQuery.data]);
  const myHistory = useMemo(() => myHistoryQuery.data ?? [], [myHistoryQuery.data]);
  const [historyFilter, setHistoryFilter] = useState<'all' | 'in' | 'out'>('all');
  const filteredHistory = useMemo(
    () =>
      historyFilter === 'all'
        ? myHistory
        : myHistory.filter((h) => h.direction === historyFilter),
    [myHistory, historyFilter]
  );
  const myInCount = useMemo(
    () => myHistory.filter((h) => h.direction === 'in').length,
    [myHistory]
  );
  const myOutCount = useMemo(
    () => myHistory.filter((h) => h.direction === 'out').length,
    [myHistory]
  );
  const blocks = useMemo(() => mapQuery.data?.blocks ?? [], [mapQuery.data?.blocks]);
  const slots = useMemo(() => mapQuery.data?.slots ?? [], [mapQuery.data?.slots]);
  const stockRows = useMemo(() => stockQuery.data ?? [], [stockQuery.data]);

  const queueThreshold = Number(
    (activeMembership?.depot?.settings as { quick_survey_queue_threshold?: number } | undefined)
      ?.quick_survey_queue_threshold ?? 4
  );

  const todayKey = istDateKey(new Date());
  const doneTodayCount = useMemo(
    () => myHistory.filter((s) => istDateKey(s.occurred_at) === todayKey).length,
    [myHistory, todayKey]
  );

  // Full Gate-In wizard state (5 steps)
  const [giStep, setGiStep] = useState(1);
  const [surveyId, setSurveyId] = useState<string>(() => crypto.randomUUID());
  const [visitId, setVisitId] = useState<string | null>(null);
  const [preAdviceId, setPreAdviceId] = useState<string | null>(null);
  const [containerNo, setContainerNo] = useState('');
  const [isoCode, setIsoCode] = useState('22G1');
  const [ownerPartyId, setOwnerPartyId] = useState('');
  const [truckNo, setTruckNo] = useState('');
  const [driverName, setDriverName] = useState('');
  const [driverMobile, setDriverMobile] = useState('');
  const [gateName, setGateName] = useState('Gate 1');
  const [laneName, setLaneName] = useState('SL-1');

  // Step 3: 8-angle photos + Capture All guided modal
  const [activePhotoIdx, setActivePhotoIdx] = useState(0);
  const [capturedPhotos, setCapturedPhotos] = useState<Record<string, CapturedThumb>>({});
  const [roofSkipReason, setRoofSkipReason] = useState('');
  const [cameraTarget, setCameraTarget] = useState<{
    slotCode: string;
    slotLabel: string;
    stage: 'GATE_IN' | 'ADDED_LATER';
    targetVisitId?: string | null;
    targetContainerNo?: string;
    isStackPhoto?: boolean;
  } | null>(null);
  const [guidedQueue, setGuidedQueue] = useState<GatePhotoSlotSpec[]>([]);
  const [guidedTotal, setGuidedTotal] = useState(0);

  // Step 4: Condition & Grade
  const [grade, setGrade] = useState<'A' | 'B' | 'C' | 'D'>('B');
  const [cleanliness, setCleanliness] = useState('clean');
  const [sendTo, setSendTo] = useState<'stack' | 'wash' | 'estimate' | 'pti'>('stack');
  const [remarks, setRemarks] = useState('');

  // Step 5: Realtime Yard Map & Smart Slot Picker (same as Desk Gate-In)
  const [selectedSlot, setSelectedSlot] = useState<SelectedYardSlot | null>(null);

  // Quick Survey state
  const [qsCondition, setQsCondition] = useState<'Sound' | 'Damaged'>('Sound');
  const [qsSeal, setQsSeal] = useState('');

  // Gate-Out / Re-inspection / PTI state
  const [selectedStockVisitId, setSelectedStockVisitId] = useState('');
  const [ptiSetPoint, setPtiSetPoint] = useState('-18');
  const [ptiSupply, setPtiSupply] = useState('-18.0');
  const [ptiReturn, setPtiReturn] = useState('-16.8');
  const [ptiAlarms, setPtiAlarms] = useState('');

  // Mark Container Location (Screenshot 5)
  const [markContainerNo, setMarkContainerNo] = useState('');
  const [markBlockCode, setMarkBlockCode] = useState('');
  const [markBay, setMarkBay] = useState(1);
  const [markRow, setMarkRow] = useState(1);
  const [markTier, setMarkTier] = useState(1);
  const [markStackThumb, setMarkStackThumb] = useState<string | null>(null);

  // Add photos later
  const [addLaterVisitId, setAddLaterVisitId] = useState<string | null>(null);
  const [addLaterContainerNo, setAddLaterContainerNo] = useState('');
  const [addLaterMap, setAddLaterMap] = useState<Record<string, CapturedThumb>>({});

  // Status / busy / Done summary
  const [submitting, setSubmitting] = useState(false);
  const [submitStage, setSubmitStage] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [doneSummary, setDoneSummary] = useState<SubmittedSummary | null>(null);

  // Auto-poll outbox & DB while Gate Pass / EIR are still syncing on mobile
  useEffect(() => {
    if (!doneSummary || !doneSummary.pendingDocs || doneSummary.sentToDesk) return;
    let active = true;
    const poll = window.setInterval(async () => {
      try {
        if (doneSummary.completeCmdId) {
          const db = getSyncDb();
          const row = await db.outbox.get(doneSummary.completeCmdId);
          if (row?.state === 'applied' && active) {
            setDoneSummary((prev) =>
              prev
                ? {
                    ...prev,
                    gatePassNo:
                      typeof row.result?.gate_pass_no === 'string'
                        ? row.result.gate_pass_no
                        : prev.gatePassNo,
                    eirNo:
                      typeof row.result?.eir_no === 'string' ? row.result.eir_no : prev.eirNo,
                    pendingDocs: false,
                  }
                : prev
            );
            return;
          }
        }
        if (doneSummary.visitId && isSupabaseConfigured()) {
          const supabase = getSupabaseBrowserClient();
          const { data } = await supabase
            .from('gate_transactions')
            .select('gate_pass_no, eir_no')
            .eq('visit_id', doneSummary.visitId)
            .eq('direction', 'in')
            .order('occurred_at', { ascending: false })
            .limit(1)
            .maybeSingle();
          if (data?.gate_pass_no && active) {
            setDoneSummary((prev) =>
              prev
                ? {
                    ...prev,
                    gatePassNo: data.gate_pass_no as string,
                    eirNo: (data.eir_no as string | null) ?? prev.eirNo,
                    pendingDocs: false,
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
  }, [doneSummary]);

  const iso = validateIsoContainer(containerNo);
  const selectedTypeObj = containerTypes.find((c) => c.iso_code === isoCode);
  const sizeFt = (selectedTypeObj?.size_ft ?? 20) as 20 | 40 | 45;

  // Auto-fill shipping line from ISO 4-letter owner prefix
  useEffect(() => {
    if (!iso.ownerCode || !mastersQuery.data?.ownerCodes) return;
    const hit = mastersQuery.data.ownerCodes.find((c) => c.owner_code === iso.ownerCode);
    if (hit && !ownerPartyId) setOwnerPartyId(hit.party_id);
  }, [iso.ownerCode, mastersQuery.data?.ownerCodes, ownerPartyId]);

  // Seed default Block picker for Mark Location from live yard blocks
  useEffect(() => {
    const first = blocks[0];
    if (!first) return;
    if (!markBlockCode) setMarkBlockCode(first.code);
  }, [blocks, markBlockCode]);

  const activeMarkBlock = useMemo(
    () => blocks.find((b) => b.code === markBlockCode) ?? blocks[0] ?? null,
    [blocks, markBlockCode]
  );

  const formattedMarkCode = activeMarkBlock
    ? `${activeMarkBlock.code}-${String(markBay).padStart(2, '0')}-${String(markRow).padStart(2, '0')}-${markTier}`
    : '';

  const lineShortOrName = useMemo(() => {
    const l = lines.find((x) => x.id === ownerPartyId);
    return l?.short_name ?? l?.name ?? null;
  }, [lines, ownerPartyId]);

  const smartSuggestion = useMemo(
    () =>
      suggestBestSlots(slots, {
        sizeFt,
        lineName: lineShortOrName,
        grade,
        sendTo,
        visitId,
      }),
    [slots, sizeFt, lineShortOrName, grade, sendTo, visitId]
  );

  // Auto-snap to primary suggestion when entering or when current slot is empty/wrong size
  useEffect(() => {
    const best = smartSuggestion.primary;
    if (!best) return;
    const currentRow = selectedSlot
      ? slots.find((s) => s.slot_id === selectedSlot.slotId || s.code === selectedSlot.slotCode)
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
  }, [smartSuggestion.primary, selectedSlot, slots, sizeFt]);

  const showToast = (kind: 'ok' | 'err', text: string) => {
    setToastMsg({ kind, text });
    window.setTimeout(() => {
      setToastMsg((prev) => (prev?.text === text ? null : prev));
    }, 4500);
  };

  const resetGateInForm = (opts?: {
    visitId?: string | null;
    preAdviceId?: string | null;
    containerNo?: string;
    truckNo?: string;
    driverName?: string;
    driverMobile?: string;
    lineId?: string | null;
    quick?: boolean;
  }) => {
    const prevPhotoCnt = Object.keys(capturedPhotos).length;
    if (!doneSummary && (containerNo.trim() || prevPhotoCnt > 0)) {
      void logActivity(activeDepotId, {
        surface: 'surveyor',
        action: 'gate_in.draft_deleted',
        severity: 'deleted',
        containerNo: containerNo.trim() || null,
        visitId: visitId ?? null,
        surveyId,
        photoCount: prevPhotoCnt,
        summary: `Surveyor discarded unsynced Gate-In draft${containerNo.trim() ? ` for ${formatContainerNo(containerNo.trim())}` : ''} (${prevPhotoCnt} photo${prevPhotoCnt === 1 ? '' : 's'})`,
        detail: { stage: 'GATE_IN', truck_no: truckNo || null },
      });
    }
    setSurveyId(crypto.randomUUID());
    setVisitId(opts?.visitId ?? null);
    setPreAdviceId(opts?.preAdviceId ?? null);
    setContainerNo(opts?.containerNo ?? '');
    setTruckNo(opts?.truckNo ?? '');
    setDriverName(opts?.driverName ?? '');
    setDriverMobile(opts?.driverMobile ?? '');
    if (opts?.lineId) setOwnerPartyId(opts.lineId);
    setGrade('B');
    setCleanliness('clean');
    setSendTo('stack');
    setRemarks('');
    setRoofSkipReason('');
    setCapturedPhotos({});
    setActivePhotoIdx(0);
    setSelectedSlot(null);
    setQsCondition('Sound');
    setQsSeal('');
    setGiStep(1);
    setScreen(opts?.quick ? 'quick-survey' : 'gate-in');
  };

  // Verify 6-digit passkey inside phone lock screen
  async function handleVerifyPasskey() {
    if (pinInput.length !== 6) return;
    setPinBusy(true);
    setPinMsg(null);
    try {
      const supabase = getSupabaseBrowserClient();
      const { data, error } = await supabase.rpc('verify_user_pin', { p_pin: pinInput });
      if (error) {
        setPinMsg('Could not verify passkey. Check connection or ask manager to run latest SQL migration.');
        setPinInput('');
        return;
      }
      const res = data as { status?: string; message?: string; full_name?: string } | null;
      if (res?.status === 'applied') {
        try {
          sessionStorage.setItem(PIN_SESSION_KEY, '1');
        } catch {
          // ignore
        }
        if (res.full_name) setOperatorName(res.full_name);
        setPinInput('');
        setScreen('home');
        showToast('ok', `Unlocked as ${res.full_name ?? displayName}`);
        void logActivity(activeDepotId, {
          surface: 'surveyor',
          action: 'auth.pin_unlock',
          severity: 'info',
          summary: `Surveyor unlocked app via 6-digit PIN (${res.full_name ?? displayName})`,
          detail: { method: 'pin', role: activeMembership?.role ?? 'surveyor' },
        });
        return;
      }
      setPinMsg(res?.message ?? 'Wrong 6-digit passkey.');
      setPinInput('');
    } finally {
      setPinBusy(false);
    }
  }

  // Real offline-first photo save (Dexie + SHA-256 + watermark, NO GPS)
  async function handleStoreCapturedPhoto(input: {
    blob: Blob;
    slotCode: string;
    slotLabel: string;
    stage: 'GATE_IN' | 'ADDED_LATER';
    source: 'desk_webcam' | 'phone' | 'file';
    targetVisitId?: string | null;
    targetContainerNo?: string;
    isStackPhoto?: boolean;
  }) {
    if (!activeDepotId) {
      showToast('err', 'Sign in first to save photos.');
      return;
    }
    const effectiveVisitId = input.targetVisitId ?? visitId;
    const holdUntilSubmit = input.stage === 'GATE_IN' && !effectiveVisitId;
    try {
      const res = await captureAndStorePhoto({
        file: input.blob,
        depotId: activeDepotId,
        deviceId: null,
        surveyId,
        visitId: effectiveVisitId,
        slotCode: input.slotCode,
        slotLabel: input.slotLabel,
        containerNo: input.targetContainerNo ?? (iso.normalized || containerNo || 'BOX'),
        gateLabel: `${gateName} / ${laneName}`,
        userName: displayName,
        stage: input.stage,
        takenPlace: input.stage === 'ADDED_LATER' ? formattedMarkCode || 'In yard' : '',
        source: input.source,
        holdUntilSubmit,
      });
      const url = URL.createObjectURL(res.thumb);
      createdUrlsRef.current.push(url);

      if (input.isStackPhoto) {
        setMarkStackThumb(url);
        showToast('ok', `Stack photo saved (${Math.round(res.bytes / 1024)} KB)`);
      } else if (input.stage === 'ADDED_LATER') {
        setAddLaterMap((prev) => ({
          ...prev,
          [input.slotCode]: {
            photoId: res.photoId,
            slotCode: input.slotCode,
            slotLabel: input.slotLabel,
            url,
            bytes: res.bytes,
          },
        }));
        showToast('ok', `${input.slotLabel} added (${Math.round(res.bytes / 1024)} KB)`);
      } else {
        setCapturedPhotos((prev) => ({
          ...prev,
          [input.slotCode]: {
            photoId: res.photoId,
            slotCode: input.slotCode,
            slotLabel: input.slotLabel,
            url,
            bytes: res.bytes,
          },
        }));
        showToast('ok', `${input.slotLabel} saved (${Math.round(res.bytes / 1024)} KB)`);
      }
      void drainPhotoUploads();
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Could not save photo.');
    }
  }

  // Full Gate-In + Survey submission (offline-safe chained commands)
  async function handleSubmitGateIn(opts: { quick: boolean; sendToDesk?: boolean }) {
    if (!activeDepotId) {
      showToast('err', 'Sign in first before submitting.');
      return;
    }
    if (!iso.valid) {
      showToast('err', iso.message);
      if (!opts.quick) setGiStep(1);
      return;
    }

    const sendToDesk = Boolean(opts.sendToDesk);
    const targetSlot =
      !sendToDesk && selectedSlot
        ? (slots.find(
            (s) => s.slot_id === selectedSlot.slotId || s.code === selectedSlot.slotCode
          ) ?? null)
        : null;
    if (!sendToDesk && !targetSlot) {
      showToast(
        'err',
        'Select a valid free yard slot on the map, or tap Submit to Desk.'
      );
      return;
    }

    setSubmitting(true);
    setSubmitStage('Saving truck arrival…');
    try {
      let activeVisitId = visitId;
      let arrivalCmdId: string | undefined;

      if (!activeVisitId) {
        arrivalCmdId = await syncSend(
          'gate.truck_arrived',
          {
            container_no: iso.normalized,
            iso_code: isoCode,
            owner_party_id: ownerPartyId || null,
            in_type: 'empty_return',
            truck_no: normalizeTruckNo(truckNo),
            driver_name: driverName.trim() || 'Driver',
            driver_mobile: driverMobile.trim() || null,
            gate: gateName,
            lane: laneName,
            pre_advice_id: preAdviceId,
          },
          { depotId: activeDepotId }
        );

        const row = await waitForOutboxResult(arrivalCmdId, 15_000);
        if (row?.state === 'needs_attention' || row?.state === 'rejected') {
          showToast('err', row.last_error ?? 'Truck arrival rejected.');
          return;
        }
        if (row?.state === 'applied' && typeof row.result?.visit_id === 'string') {
          activeVisitId = row.result.visit_id;
          setVisitId(activeVisitId);
        }
      }

      if (activeVisitId) {
        await releaseSurveyPhotos(surveyId, activeVisitId);
      }

      const finalGrade = opts.quick && qsCondition === 'Damaged' ? 'C' : grade;
      const finalRemarks = [
        remarks.trim(),
        opts.quick ? `Quick survey at gate (${qsCondition})` : '',
        roofSkipReason ? `[Roof skipped: ${roofSkipReason}]` : '',
      ]
        .filter(Boolean)
        .join(' · ');

      const surveyCmdId = await syncSend(
        'survey.submit',
        {
          survey_id: surveyId,
          visit_id: activeVisitId,
          container_no: iso.normalized,
          kind: 'gate_in',
          mode: opts.quick ? 'quick' : 'full',
          grade: finalGrade,
          cleanliness: opts.quick ? (finalGrade === 'A' ? 'clean' : 'needs_sweep') : cleanliness,
          send_to: opts.quick && qsCondition === 'Damaged' ? 'estimate' : sendTo,
          seal_no: opts.quick ? qsSeal.trim() || null : null,
          remarks: finalRemarks || '',
        },
        {
          depotId: activeDepotId,
          dependsOn: arrivalCmdId ? [arrivalCmdId] : [],
        }
      );

      setSubmitStage('Saving survey…');
      const surveyRow = await waitForOutboxResult(surveyCmdId, 15_000);
      if (surveyRow?.state === 'needs_attention' || surveyRow?.state === 'rejected') {
        showToast('err', surveyRow.last_error ?? 'Survey submission was rejected.');
        return;
      }
      const serverSurveyNo =
        typeof surveyRow?.result?.survey_number === 'string'
          ? surveyRow.result.survey_number
          : null;

      if (!activeVisitId) {
        await releaseSurveyPhotos(surveyId, null);
      }

      // Flush all captured photos + photo.attach commands before showing completion
      // so the Desk sees every angle (8/8) immediately.
      const photoCount = Object.keys(capturedPhotos).length;
      let photoSync = { uploaded: 0, failed: 0, total: photoCount };
      if (photoCount > 0) {
        setSubmitStage(`Syncing ${photoCount} photo(s) to Desk…`);
        photoSync = await waitForSurveyPhotosSynced(surveyId, { timeoutMs: 30_000 });
        if (photoSync.uploaded < photoCount) {
          showToast(
            'err',
            `${photoSync.uploaded}/${photoCount} photos synced — ${photoCount - photoSync.uploaded} still retrying.`
          );
        }
      }

      let gatePassNo: string | null = null;
      let eirNo: string | null = null;
      let pendingDocs = false;
      let completeCmdId: string | null = null;

      // When "Submit to Desk for Review" is chosen, leave gate.in_complete for the desk so the desk
      // can review all prefilled surveyor details & photos, assign a slot, and issue the Gate Pass.
      if (activeVisitId && targetSlot && !sendToDesk) {
        setSubmitStage(`Assigning Block ${targetSlot.block_code} & Gate Pass…`);
        const chosenTier = selectedSlot?.tier ?? 1;
        const resCmdId = await syncSend(
          'yard.reserve_slot',
          {
            visit_id: activeVisitId,
            slot_id: targetSlot.slot_id,
            tier: chosenTier,
            gate: gateName,
          },
          { depotId: activeDepotId, dependsOn: [surveyCmdId] }
        );
        completeCmdId = await syncSend(
          'gate.in_complete',
          {
            visit_id: activeVisitId,
            slot_id: targetSlot.slot_id,
            tier: chosenTier,
          },
          { depotId: activeDepotId, dependsOn: [resCmdId] }
        );
        void drain();
        const completeRow = await waitForOutboxResult(completeCmdId, 15_000);
        if (completeRow?.state === 'applied') {
          if (typeof completeRow.result?.gate_pass_no === 'string') {
            gatePassNo = completeRow.result.gate_pass_no;
          }
          if (typeof completeRow.result?.eir_no === 'string') {
            eirNo = completeRow.result.eir_no;
          }
        } else if (completeRow?.state !== 'needs_attention' && completeRow?.state !== 'rejected') {
          pendingDocs = true;
        }
      } else {
        void drain();
      }

      const photoDone = Object.keys(capturedPhotos).length;
      const isPending = opts.quick || (photoSlots.length > 0 && photoDone < photoSlots.length);

      setDoneSummary({
        surveyId,
        surveyNumber: serverSurveyNo,
        containerNo: iso.normalized,
        grade: finalGrade,
        condition: finalRemarks || 'Sound, no damage found',
        slotLabel:
          sendToDesk || !selectedSlot
            ? 'Sent to Desk for Review'
            : `Block ${selectedSlot.blockCode}`,
        photoStatus: isPending ? 'Pending' : 'Complete',
        surveyType: opts.quick ? 'quick' : 'full',
        visitId: activeVisitId,
        timestampIso: new Date().toISOString(),
        syncedLabel:
          photoCount > 0 && photoSync.uploaded < photoCount
            ? `${photoSync.uploaded}/${photoCount} photos synced — ${photoCount - photoSync.uploaded} retrying`
            : serverSurveyNo
              ? 'Uploaded'
              : activeVisitId
                ? 'Uploading…'
                : 'Saved offline — will sync',
        sentToDesk: sendToDesk || !targetSlot,
        gatePassNo,
        eirNo,
        pendingDocs,
        completeCmdId,
      });
      setScreen('done');
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['gate-queue', activeDepotId] }),
        queryClient.invalidateQueries({ queryKey: ['pending-surveyor-visits', activeDepotId] }),
        queryClient.invalidateQueries({ queryKey: ['surveys-list', activeDepotId] }),
        queryClient.invalidateQueries({ queryKey: ['my-surveyor-history', activeDepotId] }),
        queryClient.invalidateQueries({ queryKey: ['pending-photos', activeDepotId] }),
        queryClient.invalidateQueries({ queryKey: ['slot-stack', activeDepotId] }),
        queryClient.invalidateQueries({ queryKey: ['yard-map-bundle', activeDepotId] }),
        queryClient.invalidateQueries({ queryKey: ['daily-stock', activeDepotId] }),
        queryClient.invalidateQueries({ queryKey: ['dashboard-details', activeDepotId] }),
      ]);
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Unable to submit Gate-In survey.');
    } finally {
      setSubmitting(false);
      setSubmitStage(null);
    }
  }

  // Mark Container Location (Yard Grid — yard.place or yard.move)
  async function handleSaveMarkLocation() {
    if (!activeDepotId || !markContainerNo.trim()) return;
    const clean = markContainerNo.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    const matchStock = stockRows.find((r) => r.container_no.toUpperCase() === clean);
    const baseCode = activeMarkBlock
      ? `${activeMarkBlock.code}-${String(markBay).padStart(2, '0')}-${String(markRow).padStart(2, '0')}`
      : '';
    const targetSlot = slots.find((s) => s.code === baseCode);

    if (!matchStock) {
      showToast('err', `Open visit for ${clean} not found in stock.`);
      return;
    }
    if (!targetSlot) {
      showToast('err', `Slot ${baseCode} not found in active layout.`);
      return;
    }

    setSubmitting(true);
    try {
      const cmdType = matchStock.slot_code ? 'yard.move' : 'yard.place';
      await syncSend(
        cmdType,
        cmdType === 'yard.move'
          ? { visit_id: matchStock.visit_id, to_slot_id: targetSlot.slot_id, to_tier: markTier }
          : { visit_id: matchStock.visit_id, slot_id: targetSlot.slot_id, tier: markTier },
        { depotId: activeDepotId }
      );
      showToast('ok', `Saved ${clean} at ${formattedMarkCode}`);
      setScreen('home');
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['yard-map-bundle', activeDepotId] }),
        queryClient.invalidateQueries({ queryKey: ['daily-stock', activeDepotId] }),
      ]);
    } finally {
      setSubmitting(false);
    }
  }

  // Secondary survey submit (Gate-Out / Re-inspection)
  async function handleSubmitSecondarySurvey(kind: 'gate_out' | 'reinspection') {
    if (!activeDepotId || !selectedStockVisitId) return;
    const row = stockRows.find((r) => r.visit_id === selectedStockVisitId);
    if (!row) return;
    setSubmitting(true);
    try {
      const newSrvId = crypto.randomUUID();
      await syncSend(
        'survey.submit',
        {
          survey_id: newSrvId,
          visit_id: row.visit_id,
          container_no: row.container_no,
          kind,
          mode: 'full',
          grade,
          cleanliness,
          send_to: kind === 'reinspection' ? 'stack' : sendTo,
          remarks: remarks.trim() || `${kind} inspection completed`,
        },
        { depotId: activeDepotId }
      );
      setDoneSummary({
        surveyId: newSrvId,
        surveyNumber: null,
        containerNo: row.container_no,
        grade,
        condition: remarks.trim() || `${kind} completed`,
        slotLabel: row.slot_code ? `${row.slot_code}-${row.tier ?? 1}` : 'In yard',
        photoStatus: 'Complete',
        surveyType: kind,
        visitId: row.visit_id,
        timestampIso: new Date().toISOString(),
        syncedLabel: 'Uploaded / Syncing',
      });
      setScreen('done');
    } finally {
      setSubmitting(false);
    }
  }

  // Reefer PTI check submit
  async function handleSubmitPti(result: 'pass' | 'fail') {
    if (!activeDepotId || !selectedStockVisitId) return;
    setSubmitting(true);
    try {
      await syncSend(
        'pti.record',
        {
          visit_id: selectedStockVisitId,
          result,
          set_point_c: Number(ptiSetPoint),
          supply_air_c: Number(ptiSupply),
          return_air_c: Number(ptiReturn),
          alarms: ptiAlarms.trim(),
        },
        { depotId: activeDepotId }
      );
      showToast('ok', `PTI ${result.toUpperCase()} saved.`);
      setPtiAlarms('');
      setScreen('home');
    } finally {
      setSubmitting(false);
    }
  }

  // Start guided Capture All Photos session
  const startCaptureAll = () => {
    if (photoSlots.length === 0) return;
    const missing = photoSlots.filter(
      (ps) =>
        !capturedPhotos[ps.code] &&
        !(ps.code.toLowerCase().includes('roof') && Boolean(roofSkipReason))
    );
    const q = missing.length > 0 ? missing : photoSlots;
    const first = q[0];
    if (!first) return;
    setGuidedTotal(q.length);
    setGuidedQueue(q.slice(1));
    setCameraTarget({
      slotCode: first.code,
      slotLabel: first.label,
      stage: 'GATE_IN',
    });
  };

  const advanceGuided = () => {
    const next = guidedQueue[0];
    if (next) {
      setGuidedQueue((q) => q.slice(1));
      setCameraTarget({
        slotCode: next.code,
        slotLabel: next.label,
        stage: 'GATE_IN',
      });
    } else {
      setCameraTarget(null);
      setGuidedTotal(0);
    }
  };

  const activePhotoSpec = photoSlots[activePhotoIdx];
  const photoDoneCount = photoSlots.filter(
    (ps) =>
      Boolean(capturedPhotos[ps.code]) ||
      (ps.code.toLowerCase().includes('roof') && Boolean(roofSkipReason))
  ).length;
  const totalSlotsCount = photoSlots.length;
  const waitingSyncCount = syncStatus.queuedCount + syncStatus.retryCount;

  const phoneContent = (
    <div className="flex h-full flex-col bg-[#F4EFE6] text-[#0A1628] select-none">
      {/* Dark Navy Mobile Header */}
      <header className="flex shrink-0 items-center justify-between gap-2 bg-[#0A1628] px-3.5 py-2.5 text-white">
        <div className="flex min-w-0 items-center gap-2">
          {screen !== 'home' && screen !== 'pin' ? (
            <button
              type="button"
              onClick={() => setScreen('home')}
              aria-label="Home"
              className="rounded-lg bg-white/10 p-1.5"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="Open menu"
              className="rounded-lg bg-white/10 p-1.5 text-[#E88B2A] hover:bg-white/20"
            >
              <Menu className="h-4 w-4" />
            </button>
          )}
          <div className="min-w-0">
            <div className="truncate text-xs font-bold">{t.appTitle}</div>
            {surveyorOnly ? (
              <div className="block truncate text-[10px] text-[#E88B2A]">
                {activeMembership?.depot?.name ?? 'Surveyor'} · {displayName}
              </div>
            ) : (
              <Link
                href="/dashboard"
                className="block truncate text-[10px] text-[#E88B2A] hover:underline"
              >
                ← {t.backToDesk} · {displayName}
              </Link>
            )}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <SyncStatusPill status={syncStatus} className="px-2 py-0.5 text-[10px]" />
          <select
            value={locale}
            onChange={(e) => setLocale(e.target.value as SurveyorLocale)}
            aria-label="Language"
            className="h-7 rounded border border-white/15 bg-white/10 px-1.5 text-[10px] font-semibold text-white outline-none"
          >
            <option value="en" className="bg-[#0A1628]">EN</option>
            <option value="hi" className="bg-[#0A1628]">हिन्दी</option>
            <option value="gu" className="bg-[#0A1628]">ગુજરાતી</option>
          </select>
        </div>
      </header>

      {/* Inline Toast Banner */}
      {toastMsg && (
        <div
          className={`shrink-0 px-3.5 py-2 text-[11px] font-semibold ${
            toastMsg.kind === 'ok'
              ? 'bg-emerald-600 text-white'
              : 'bg-red-600 text-white'
          }`}
        >
          {toastMsg.text}
        </div>
      )}

      {/* Main Scrollable Screen Body (iOS Safari safe: 16px form controls stop auto-zoom, overscroll-y-contain prevents sticking) */}
      <div className="flex-1 space-y-3 overflow-y-auto overscroll-y-contain p-3.5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] [&_button]:touch-manipulation [&_input]:text-base [&_select]:text-base [&_textarea]:text-base">
        {/* 6-DIGIT PASSKEY LOCK SCREEN */}
        {screen === 'pin' && (
          <div className="space-y-4 pt-3">
            <div className="text-center">
              <div className="mx-auto mb-2 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#0A1628] text-[#E88B2A]">
                <KeyRound className="h-6 w-6" />
              </div>
              <div className="font-display text-xl font-bold">Enter 6-Digit Passkey</div>
              <div className="mt-0.5 text-xs text-slate-500">{displayName} · Gate Survey App</div>
            </div>

            <div className="flex h-12 items-center justify-center gap-3 rounded-xl border border-[#E2DBD0] bg-white">
              {Array.from({ length: 6 }).map((_, idx) => (
                <span
                  key={idx}
                  className={`h-3.5 w-3.5 rounded-full transition ${
                    idx < pinInput.length ? 'bg-[#0A1628]' : 'bg-[#D3C8B8]'
                  }`}
                />
              ))}
            </div>

            {pinMsg && (
              <div className="rounded-xl border border-red-200 bg-red-50 p-2.5 text-center text-xs text-red-700">
                {pinMsg}
              </div>
            )}

            <div className="grid grid-cols-3 gap-2">
              {DIGITS.map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setPinInput((p) => (p.length >= 6 ? p : p + d))}
                  className="h-12 rounded-xl border border-[#E2DBD0] bg-white text-lg font-bold text-[#0A1628] active:bg-[#EDE6DA]"
                >
                  {d}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setPinInput('')}
                className="h-12 rounded-xl border border-[#E2DBD0] bg-white text-xs font-semibold text-slate-500"
              >
                Clear
              </button>
              <button
                type="button"
                onClick={() => setPinInput((p) => (p.length >= 6 ? p : p + '0'))}
                className="h-12 rounded-xl border border-[#E2DBD0] bg-white text-lg font-bold text-[#0A1628] active:bg-[#EDE6DA]"
              >
                0
              </button>
              <button
                type="button"
                aria-label="Backspace"
                onClick={() => setPinInput((p) => p.slice(0, -1))}
                className="flex h-12 items-center justify-center rounded-xl border border-[#E2DBD0] bg-white text-[#0A1628]"
              >
                <Delete className="h-5 w-5" />
              </button>
            </div>

            <button
              type="button"
              disabled={pinBusy || pinInput.length !== 6}
              onClick={() => void handleVerifyPasskey()}
              className="h-12 w-full rounded-xl bg-[#E88B2A] text-sm font-bold text-[#0A1628] disabled:opacity-50"
            >
              {pinBusy ? 'Verifying…' : 'Unlock Surveyor App'}
            </button>

            <div className="text-center text-[11px] text-slate-500">
              <Link href="/login" className="font-semibold underline">
                Sign in with Email &amp; Password instead
              </Link>
            </div>
          </div>
        )}

        {/* HOME SCREEN (Matches Screenshots 2, 3, 6) */}
        {screen === 'home' && (
          <>
            {hasPinConfigured === false && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
                No 6-digit passkey assigned yet — ask your depot manager to set one in Settings → Users &amp; Roles.
              </div>
            )}

            <div className="rounded-2xl border border-[#E2DBD0] bg-white p-3.5">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-xs text-slate-500">{t.greeting}</div>
                  <div className="font-display truncate text-lg font-bold">{displayName}</div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setPinMsg(null);
                    setPinInput('');
                    setScreen('pin');
                  }}
                  className="shrink-0 text-[11px] font-semibold text-[#B5630F] underline"
                >
                  {t.switchPin}
                </button>
              </div>
              <div className="mt-3 grid grid-cols-3 gap-2 text-center">
                <div className="rounded-xl bg-[#F4EFE6] p-2">
                  <div className="font-mono-code text-base font-bold tabular-nums">{doneTodayCount}</div>
                  <div className="text-[10px] text-slate-500">{t.doneToday}</div>
                </div>
                <div className="rounded-xl bg-[#F4EFE6] p-2">
                  <div className="font-mono-code text-base font-bold tabular-nums">{waitingSyncCount}</div>
                  <div className="text-[10px] text-slate-500">{t.waitingSync}</div>
                </div>
                <div className="rounded-xl bg-[#F4EFE6] p-2">
                  <div className="font-mono-code text-base font-bold tabular-nums">
                    {syncStatus.uploadsWaitingCount}
                  </div>
                  <div className="text-[10px] text-slate-500">{t.photosWaiting}</div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  void drain();
                  void drainPhotoUploads();
                  showToast('ok', 'Sync triggered for queued surveys & photos.');
                }}
                className="mt-2.5 flex h-10 w-full items-center justify-center gap-1.5 rounded-xl bg-amber-100 text-xs font-semibold text-amber-900"
              >
                <UploadCloud className="h-4 w-4" />
                {waitingSyncCount > 0 || syncStatus.uploadsWaitingCount > 0
                  ? `${waitingSyncCount + syncStatus.uploadsWaitingCount} item(s) waiting — ${t.syncNow}`
                  : t.syncNow}
              </button>
            </div>

            {/* 2x2 Big Thumb Action Tiles */}
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => resetGateInForm()}
                className="flex min-h-[78px] flex-col justify-between rounded-2xl bg-[#E88B2A] p-3.5 text-left text-xs font-bold text-[#0A1628] shadow-xs"
              >
                <Camera className="h-5 w-5" />
                <span>{t.gateInSurvey}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setSelectedStockVisitId(stockRows[0]?.visit_id ?? '');
                  setRemarks('');
                  setScreen('gate-out');
                }}
                className="flex min-h-[78px] flex-col justify-between rounded-2xl bg-[#0A1628] p-3.5 text-left text-xs font-bold text-white shadow-xs"
              >
                <ClipboardCheck className="h-5 w-5 text-[#E88B2A]" />
                <span>{t.gateOutSurvey}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setSelectedStockVisitId(
                    stockRows.find((r) => r.status.toLowerCase().includes('repair'))?.visit_id ??
                      stockRows[0]?.visit_id ??
                      ''
                  );
                  setRemarks('');
                  setScreen('reinspect');
                }}
                className="flex min-h-[68px] flex-col justify-between rounded-2xl border border-[#E2DBD0] bg-white p-3 text-left text-xs font-semibold"
              >
                <RefreshCw className="h-4 w-4 text-[#2C7A72]" />
                <span>{t.reinspection}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setSelectedStockVisitId(
                    stockRows.find((r) => (r.iso_code ?? '').includes('R'))?.visit_id ??
                      stockRows[0]?.visit_id ??
                      ''
                  );
                  setScreen('pti');
                }}
                className="flex min-h-[68px] flex-col justify-between rounded-2xl border border-[#E2DBD0] bg-white p-3 text-left text-xs font-semibold"
              >
                <ThermometerSnowflake className="h-4 w-4 text-[#3F8FB0]" />
                <span>{t.reeferPti}</span>
              </button>
            </div>

            {/* Full 5-Step Desk Gate-In / Gate-Out Shortcuts */}
            <div className="grid grid-cols-2 gap-2">
              <Link
                href="/gate-in"
                className="flex items-center justify-center gap-1.5 rounded-xl border border-[#E88B2A]/60 bg-amber-50 px-2.5 py-2.5 text-[11px] font-bold text-[#9A4E08] hover:bg-amber-100"
              >
                <FileText className="h-3.5 w-3.5 shrink-0" /> Full Gate-In Flow
              </Link>
              {surveyorOnly ? (
                <button
                  type="button"
                  onClick={() => {
                    setRemarks('');
                    setScreen('gate-out');
                  }}
                  className="flex items-center justify-center gap-1.5 rounded-xl border border-[#0A1628]/25 bg-white px-2.5 py-2.5 text-[11px] font-bold text-[#0A1628] hover:bg-slate-50"
                >
                  <ClipboardCheck className="h-3.5 w-3.5 shrink-0" /> Full Gate-Out Flow
                </button>
              ) : (
                <Link
                  href="/gate-out"
                  className="flex items-center justify-center gap-1.5 rounded-xl border border-[#0A1628]/25 bg-white px-2.5 py-2.5 text-[11px] font-bold text-[#0A1628] hover:bg-slate-50"
                >
                  <ClipboardCheck className="h-3.5 w-3.5 shrink-0" /> Full Gate-Out Flow
                </Link>
              )}
            </div>

            {/* 3 Pill Shortcuts */}
            <div className="grid grid-cols-3 gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setMarkContainerNo(stockRows[0]?.container_no ?? '');
                  setScreen('mark-loc');
                }}
                className="flex items-center justify-center gap-1 rounded-xl border border-[#E2DBD0] bg-white px-2 py-2.5 text-[11px] font-semibold"
              >
                <MapPin className="h-3.5 w-3.5 shrink-0 text-[#E88B2A]" /> {t.locate}
              </button>
              <button
                type="button"
                onClick={() => setScreen('pending-photos')}
                className={`rounded-xl border px-2 py-2.5 text-[11px] font-semibold ${
                  pendingPhotos.length > 0
                    ? 'border-amber-300 bg-amber-50 text-amber-900'
                    : 'border-[#E2DBD0] bg-white'
                }`}
              >
                {t.pending} ({pendingPhotos.length})
              </button>
              <button
                type="button"
                onClick={() => setScreen('my-surveys')}
                className="rounded-xl border border-[#E2DBD0] bg-white px-2 py-2.5 text-[11px] font-semibold"
              >
                {t.surveys} ({myHistory.length})
              </button>
            </div>

            {/* Quick Survey Amber Banner */}
            {queue.length >= queueThreshold && (
              <div className="space-y-2 rounded-2xl border border-amber-300 bg-amber-50 p-3 text-xs">
                <div className="font-bold text-amber-900">{t.queueBannerTitle(queue.length)}</div>
                <div className="text-[11px] text-amber-800">{t.queueBannerBody}</div>
                <button
                  type="button"
                  onClick={() => resetGateInForm({ quick: true })}
                  className="h-10 w-full rounded-xl bg-[#E88B2A] font-bold text-[#0A1628]"
                >
                  {t.startQuickSurvey}
                </button>
              </div>
            )}

            {/* Waiting at Survey Lane */}
            <div className="space-y-2 rounded-2xl border border-[#E2DBD0] bg-white p-3">
              <div className="flex items-center justify-between text-xs font-bold">
                <span>{t.waitingAtLane}</span>
                <span className="font-mono-code text-[11px] text-[#B5630F]">
                  Queue: {queue.length + pendingPreAdvices.length}
                </span>
              </div>
              {queue.length === 0 && pendingPreAdvices.length === 0 ? (
                <div className="py-3 text-center text-[11px] text-slate-500">
                  {t.noWaitingTrucks}
                </div>
              ) : (
                <>
                  {queue.map((q) => (
                    <div
                      key={q.visit_id}
                      className="flex items-center justify-between gap-2 rounded-xl bg-[#F4EFE6]/80 p-2.5 text-xs"
                    >
                      <button
                        type="button"
                        onClick={() =>
                          resetGateInForm({
                            visitId: q.visit_id,
                            containerNo: q.container_no,
                            truckNo: q.in_truck ?? '',
                            driverName: q.in_driver ?? '',
                          })
                        }
                        className="min-w-0 flex-1 text-left"
                      >
                        <div className="font-mono-code truncate font-bold">{q.in_truck || '—'}</div>
                        <div className="truncate text-[11px] text-slate-500">
                          {formatContainerNo(q.container_no)} · {q.line_name ?? '—'} ·{' '}
                          {q.wait_minutes ?? 0}m
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          resetGateInForm({
                            visitId: q.visit_id,
                            containerNo: q.container_no,
                            truckNo: q.in_truck ?? '',
                            driverName: q.in_driver ?? '',
                            quick: true,
                          })
                        }
                        className="shrink-0 rounded-lg bg-[#E88B2A] px-2.5 py-1.5 text-[10px] font-bold text-[#0A1628]"
                      >
                        {t.quickSurvey}
                      </button>
                    </div>
                  ))}
                  {pendingPreAdvices.slice(0, 4).map((pa) => (
                    <div
                      key={pa.id}
                      className="flex items-center justify-between gap-2 rounded-xl bg-[#F4EFE6]/80 p-2.5 text-xs"
                    >
                      <button
                        type="button"
                        onClick={() =>
                          resetGateInForm({
                            preAdviceId: pa.id,
                            containerNo: pa.container_no ?? '',
                            truckNo: pa.truck_no ?? '',
                            driverName: pa.driver_name ?? '',
                            driverMobile: pa.driver_mobile ?? '',
                            lineId: pa.line_id,
                          })
                        }
                        className="min-w-0 flex-1 text-left"
                      >
                        <div className="font-mono-code truncate font-bold">{pa.truck_no || '—'}</div>
                        <div className="truncate text-[11px] text-slate-500">
                          {pa.container_no ? formatContainerNo(pa.container_no) : 'Assign at gate'} · Pre-advised
                          {pa.slot_window ? ` · ${pa.slot_window}` : ''}
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          resetGateInForm({
                            preAdviceId: pa.id,
                            containerNo: pa.container_no ?? '',
                            truckNo: pa.truck_no ?? '',
                            driverName: pa.driver_name ?? '',
                            driverMobile: pa.driver_mobile ?? '',
                            lineId: pa.line_id,
                            quick: true,
                          })
                        }
                        className="shrink-0 rounded-lg bg-[#E88B2A] px-2.5 py-1.5 text-[10px] font-bold text-[#0A1628]"
                      >
                        {t.quickSurvey}
                      </button>
                    </div>
                  ))}
                </>
              )}
            </div>
          </>
        )}

        {/* FULL GATE-IN CONTAINER FILLING & 8-ANGLE PHOTO WIZARD */}
        {screen === 'gate-in' && (
          <div className="space-y-3">
            <div className="flex items-center justify-center gap-1.5">
              {[1, 2, 3, 4, 5].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setGiStep(n)}
                  aria-label={`Step ${n}`}
                  className={`h-2 rounded-full transition-all ${
                    giStep === n
                      ? 'w-6 bg-[#E88B2A]'
                      : giStep > n
                        ? 'w-2.5 bg-emerald-600'
                        : 'w-2 bg-slate-300'
                  }`}
                />
              ))}
            </div>

            {giStep === 1 && (
              <div className="space-y-3 rounded-2xl border border-[#E2DBD0] bg-white p-4 text-xs">
                <div className="text-sm font-bold">1. Container &amp; Line</div>
                <div>
                  <label className="mb-1 block text-[11px] text-slate-500">
                    Container Number (ISO 6346)
                  </label>
                  <input
                    value={containerNo}
                    onChange={(e) => setContainerNo(e.target.value.toUpperCase())}
                    maxLength={11}
                    placeholder="e.g. ABCD1234567"
                    className="font-mono-code h-11 w-full rounded-xl border border-slate-300 px-3 text-center text-base font-bold tracking-wider"
                  />
                  {containerNo.length > 0 && (
                    <div
                      className={`mt-1 text-center text-[11px] font-semibold ${
                        iso.valid ? 'text-emerald-600' : 'text-red-600'
                      }`}
                    >
                      {iso.valid ? `✓ Valid ISO 6346 (${iso.formatted})` : iso.message}
                    </div>
                  )}
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-slate-500">Size / Type</label>
                  <select
                    value={isoCode}
                    onChange={(e) => setIsoCode(e.target.value)}
                    className="h-11 w-full rounded-xl border border-slate-300 bg-white px-3"
                  >
                    {containerTypes.map((ct) => (
                      <option key={ct.id} value={ct.iso_code}>
                        {ct.label} ({ct.iso_code})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-slate-500">Shipping Line</label>
                  <select
                    value={ownerPartyId}
                    onChange={(e) => setOwnerPartyId(e.target.value)}
                    className="h-11 w-full rounded-xl border border-slate-300 bg-white px-3"
                  >
                    <option value="">Select shipping line</option>
                    {lines.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name}
                      </option>
                    ))}
                  </select>
                </div>
                <button
                  type="button"
                  onClick={() => setGiStep(2)}
                  className="h-11 w-full rounded-xl bg-[#E88B2A] font-bold text-[#0A1628]"
                >
                  Next: Truck &amp; Driver →
                </button>
              </div>
            )}

            {giStep === 2 && (
              <div className="space-y-3 rounded-2xl border border-[#E2DBD0] bg-white p-4 text-xs">
                <div className="text-sm font-bold">2. Truck &amp; Driver</div>
                <input
                  value={truckNo}
                  onChange={(e) => setTruckNo(e.target.value.toUpperCase())}
                  placeholder="Truck No (e.g. XX-00-XX-0000)"
                  className="font-mono-code h-11 w-full rounded-xl border border-slate-300 px-3"
                />
                <input
                  value={driverName}
                  onChange={(e) => setDriverName(e.target.value)}
                  placeholder="Driver Name"
                  className="h-11 w-full rounded-xl border border-slate-300 px-3"
                />
                <input
                  value={driverMobile}
                  onChange={(e) => setDriverMobile(e.target.value)}
                  placeholder="Driver Mobile (+91…)"
                  className="font-mono-code h-11 w-full rounded-xl border border-slate-300 px-3"
                />
                <div className="grid grid-cols-2 gap-2">
                  <input
                    value={gateName}
                    onChange={(e) => setGateName(e.target.value)}
                    placeholder="Gate"
                    className="h-10 rounded-xl border border-slate-300 px-3"
                  />
                  <input
                    value={laneName}
                    onChange={(e) => setLaneName(e.target.value)}
                    placeholder="Lane"
                    className="h-10 rounded-xl border border-slate-300 px-3"
                  />
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setGiStep(1)}
                    className="h-11 flex-1 rounded-xl border border-slate-300 font-semibold"
                  >
                    Back
                  </button>
                  <button
                    type="button"
                    onClick={() => setGiStep(3)}
                    className="h-11 flex-1 rounded-xl bg-[#E88B2A] font-bold text-[#0A1628]"
                  >
                    Next: Photos →
                  </button>
                </div>
              </div>
            )}

            {giStep === 3 && (
              <div className="space-y-3 rounded-2xl border border-[#E2DBD0] bg-white p-3.5 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-sm font-bold">3. Gate-In Photos</div>
                    <div className="text-[11px] text-slate-500">
                      Watermarked (&lt;400 KB · no GPS) · saved offline first
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={photoSlots.length === 0}
                    onClick={startCaptureAll}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#E88B2A] px-2.5 py-1.5 text-[11px] font-bold text-[#0A1628] disabled:opacity-50"
                  >
                    <Camera className="h-3.5 w-3.5" /> Capture All
                  </button>
                </div>

                {/* Progress bar */}
                <div className="space-y-1">
                  <div className="flex justify-between text-[11px] font-medium">
                    <span>
                      <strong>{photoDoneCount}</strong> of {totalSlotsCount} captured
                    </span>
                    <span className={photoDoneCount === totalSlotsCount ? 'font-semibold text-emerald-600' : 'font-semibold text-[#B5630F]'}>
                      {totalSlotsCount - photoDoneCount === 0
                        ? 'Complete'
                        : `${totalSlotsCount - photoDoneCount} remaining`}
                    </span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-slate-200">
                    <div
                      className="h-full bg-[#E88B2A] transition-all"
                      style={{
                        width: `${totalSlotsCount > 0 ? Math.round((photoDoneCount / totalSlotsCount) * 100) : 0}%`,
                      }}
                    />
                  </div>
                </div>

                {/* Thumbnail strip */}
                {photoSlots.length > 0 && (
                  <div className="grid grid-cols-8 gap-1">
                    {photoSlots.map((ps, i) => {
                      const ph = capturedPhotos[ps.code];
                      const skipped = ps.code.toLowerCase().includes('roof') && Boolean(roofSkipReason);
                      return (
                        <button
                          key={ps.code}
                          type="button"
                          onClick={() => setActivePhotoIdx(i)}
                          title={ps.label}
                          className={`relative flex h-9 items-center justify-center overflow-hidden rounded-md border-2 text-[9px] font-bold ${
                            activePhotoIdx === i
                              ? 'border-[#E88B2A]'
                              : ph || skipped
                                ? 'border-emerald-600'
                                : 'border-dashed border-slate-300 text-slate-400'
                          }`}
                        >
                          {ph ? (
                            <>
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img src={ph.url} alt={ps.label} className="h-full w-full object-cover" />
                              <span className="absolute right-0 top-0 rounded-bl bg-emerald-600 p-0.5 text-white">
                                <Check className="h-2 w-2" />
                              </span>
                            </>
                          ) : skipped ? (
                            <span className="flex h-full w-full items-center justify-center bg-amber-100 text-amber-800">
                              Skip
                            </span>
                          ) : (
                            i + 1
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* Active angle card */}
                {activePhotoSpec && (
                  <div className="space-y-2.5 rounded-xl border border-slate-200 p-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="truncate text-xs font-bold">
                          {activePhotoIdx + 1}. {activePhotoSpec.label}
                        </div>
                        <div className="truncate text-[11px] text-slate-500">
                          {activePhotoSpec.hint}
                        </div>
                      </div>
                      {activePhotoSpec.required_look && (
                        <span className="shrink-0 text-[11px] font-semibold text-[#E88B2A]">
                          Required *
                        </span>
                      )}
                    </div>

                    <div className="flex h-36 items-center justify-center overflow-hidden rounded-xl border-2 border-dashed border-[#E88B2A]/45 bg-amber-50/20">
                      {capturedPhotos[activePhotoSpec.code] ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={capturedPhotos[activePhotoSpec.code]!.url}
                          alt={activePhotoSpec.label}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <AngleOutlineGuide angleLabel={activePhotoSpec.label} />
                      )}
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setGuidedQueue([]);
                          setGuidedTotal(0);
                          setCameraTarget({
                            slotCode: activePhotoSpec.code,
                            slotLabel: activePhotoSpec.label,
                            stage: 'GATE_IN',
                          });
                        }}
                        className="flex h-11 items-center justify-center gap-1.5 rounded-xl bg-[#E88B2A] font-bold text-[#0A1628]"
                      >
                        {capturedPhotos[activePhotoSpec.code] ? (
                          <RotateCw className="h-4 w-4" />
                        ) : (
                          <Camera className="h-4 w-4" />
                        )}
                        {capturedPhotos[activePhotoSpec.code] ? 'Retake' : 'Capture'}
                      </button>
                      <label className="flex h-11 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-slate-300 font-semibold">
                        <Upload className="h-4 w-4" /> Upload
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) {
                              void handleStoreCapturedPhoto({
                                blob: f,
                                slotCode: activePhotoSpec.code,
                                slotLabel: activePhotoSpec.label,
                                stage: 'GATE_IN',
                                source: 'file',
                              });
                            }
                            e.target.value = '';
                          }}
                        />
                      </label>
                    </div>
                  </div>
                )}

                {activePhotoSpec && activePhotoSpec.code.toLowerCase().includes('roof') && (
                  <select
                    value={roofSkipReason}
                    onChange={(e) => setRoofSkipReason(e.target.value)}
                    className="h-10 w-full rounded-xl border border-amber-300 bg-amber-50 px-2.5 text-[11px]"
                  >
                    <option value="">Or skip roof photo reason…</option>
                    {ROOF_SKIP_REASONS.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                )}

                {/* Extra Gate-In Photos (up to 10 max) */}
                {(() => {
                  const extraEntries = Object.values(capturedPhotos)
                    .filter((p) => isExtraPhotoSlot(p.slotCode))
                    .sort((a, b) => a.slotCode.localeCompare(b.slotCode, undefined, { numeric: true }));
                  const extraFull = extraEntries.length >= MAX_EXTRA_PHOTOS;
                  return (
                    <div className="space-y-2 rounded-xl border border-[#E2DBD0] bg-[#F9F7F3] p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="text-xs font-bold text-[#0A1628]">
                            Extra Photos ({extraEntries.length} / {MAX_EXTRA_PHOTOS} max)
                          </div>
                          <div className="text-[10px] text-slate-500">
                            Optional close-ups (damages, seals, floor, interior)
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <label
                            className={`inline-flex h-9 items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 text-[11px] font-semibold ${
                              extraFull ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'
                            }`}
                          >
                            <Upload className="h-3.5 w-3.5" /> File
                            <input
                              type="file"
                              accept="image/*"
                              multiple
                              disabled={extraFull}
                              className="hidden"
                              onChange={(e) => {
                                const files = Array.from(e.target.files ?? []);
                                if (files.length > 0) {
                                  const used = extraEntries.map((p) => p.slotCode);
                                  const remaining = Math.max(0, MAX_EXTRA_PHOTOS - used.length);
                                  files.slice(0, remaining).forEach((f) => {
                                    const next = getNextExtraPhotoSlot(used);
                                    if (!next) return;
                                    used.push(next.code);
                                    void handleStoreCapturedPhoto({
                                      blob: f,
                                      slotCode: next.code,
                                      slotLabel: next.label,
                                      stage: 'GATE_IN',
                                      source: 'file',
                                    });
                                  });
                                }
                                e.target.value = '';
                              }}
                            />
                          </label>
                          <button
                            type="button"
                            disabled={extraFull}
                            onClick={() => {
                              const next = getNextExtraPhotoSlot(extraEntries.map((p) => p.slotCode));
                              if (!next) return;
                              setGuidedQueue([]);
                              setGuidedTotal(0);
                              setCameraTarget({
                                slotCode: next.code,
                                slotLabel: next.label,
                                stage: 'GATE_IN',
                              });
                            }}
                            className="inline-flex h-9 items-center gap-1 rounded-lg bg-[#E88B2A] px-2.5 text-[11px] font-bold text-[#0A1628] disabled:opacity-50"
                          >
                            <Camera className="h-3.5 w-3.5" /> + Extra
                          </button>
                        </div>
                      </div>
                      {extraFull && (
                        <div className="text-[10px] font-medium text-amber-800">
                          Maximum {MAX_EXTRA_PHOTOS} extra photos reached.
                        </div>
                      )}
                      {extraEntries.length > 0 && (
                        <div className="grid grid-cols-3 gap-1.5">
                          {extraEntries.map((ph) => (
                            <div
                              key={ph.slotCode}
                              className="overflow-hidden rounded-lg border border-emerald-300 bg-white"
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  setGuidedQueue([]);
                                  setGuidedTotal(0);
                                  setCameraTarget({
                                    slotCode: ph.slotCode,
                                    slotLabel: ph.slotLabel,
                                    stage: 'GATE_IN',
                                  });
                                }}
                                className="block h-16 w-full overflow-hidden"
                              >
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img src={ph.url} alt={ph.slotLabel} className="h-full w-full object-cover" />
                              </button>
                              <div className="truncate px-1 py-0.5 text-center text-[9px] font-semibold text-slate-700">
                                {ph.slotLabel}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })()}

                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => (activePhotoIdx > 0 ? setActivePhotoIdx(activePhotoIdx - 1) : setGiStep(2))}
                    className="h-11 flex-1 rounded-xl border border-slate-300 font-semibold"
                  >
                    Back
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      activePhotoIdx < photoSlots.length - 1
                        ? setActivePhotoIdx(activePhotoIdx + 1)
                        : setGiStep(4)
                    }
                    className="h-11 flex-1 rounded-xl bg-[#0A1628] font-bold text-white"
                  >
                    {activePhotoIdx < photoSlots.length - 1
                      ? `Next (${activePhotoIdx + 2}/${photoSlots.length}) →`
                      : 'Next: Grade →'}
                  </button>
                </div>

                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void handleSubmitGateIn({ quick: true, sendToDesk: true })}
                  className="h-11 w-full touch-manipulation rounded-xl border border-amber-400 bg-amber-50 font-bold text-amber-900 disabled:opacity-50"
                >
                  {submitting ? (submitStage || 'Sending to Desk…') : 'Skip photos · Submit now (add later)'}
                </button>
              </div>
            )}

            {giStep === 4 && (
              <div className="space-y-3 rounded-2xl border border-[#E2DBD0] bg-white p-4 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-sm font-bold">4. Condition &amp; Grade</div>
                  <button
                    type="button"
                    onClick={() => {
                      setGrade('A');
                      setCleanliness('clean');
                      setSendTo('stack');
                      setRemarks('Sound, no damage found');
                      setGiStep(5);
                    }}
                    className="rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-bold text-white"
                  >
                    No damage — Sound
                  </button>
                </div>
                <div className="grid grid-cols-4 gap-2">
                  {(['A', 'B', 'C', 'D'] as const).map((g) => (
                    <button
                      key={g}
                      type="button"
                      onClick={() => setGrade(g)}
                      className={`h-11 rounded-xl border text-base font-bold ${
                        grade === g ? 'border-[#0A1628] bg-[#0A1628] text-white' : 'border-slate-300'
                      }`}
                    >
                      {g}
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={cleanliness}
                    onChange={(e) => setCleanliness(e.target.value)}
                    className="h-11 rounded-xl border border-slate-300 bg-white px-2.5"
                  >
                    <option value="clean">Clean</option>
                    <option value="needs_sweep">Needs sweep</option>
                    <option value="needs_water_wash">Water wash</option>
                    <option value="needs_chemical_wash">Chemical wash</option>
                  </select>
                  <select
                    value={sendTo}
                    onChange={(e) => setSendTo(e.target.value as 'stack' | 'wash' | 'estimate' | 'pti')}
                    className="h-11 rounded-xl border border-slate-300 bg-white px-2.5"
                  >
                    <option value="stack">Stack (Available)</option>
                    <option value="wash">Wash Bay</option>
                    <option value="estimate">M&amp;R Estimate</option>
                    <option value="pti">Reefer PTI</option>
                  </select>
                </div>
                <textarea
                  rows={2}
                  value={remarks}
                  onChange={(e) => setRemarks(e.target.value)}
                  placeholder="Condition remarks…"
                  className="w-full rounded-xl border border-slate-300 p-2.5"
                />
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setGiStep(3)}
                    className="h-11 flex-1 rounded-xl border border-slate-300 font-semibold"
                  >
                    Back
                  </button>
                  <button
                    type="button"
                    onClick={() => setGiStep(5)}
                    className="h-11 flex-1 rounded-xl bg-[#E88B2A] font-bold text-[#0A1628]"
                  >
                    Next: Slot →
                  </button>
                </div>
              </div>
            )}

            {giStep === 5 && (
              <div className="space-y-3 rounded-2xl border border-[#E2DBD0] bg-white p-4 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-sm font-bold">5. Yard Block Assignment</div>
                  <span className="font-mono-code inline-flex items-center gap-1 rounded-lg border border-[#E2DBD0] bg-[#FAF8F4] px-2.5 py-1 text-xs font-bold text-[#0A1628]">
                    <MapPin className="h-3.5 w-3.5 text-[#E88B2A]" />
                    {selectedSlot ? `Block ${selectedSlot.blockCode}` : 'No block selected'}
                  </span>
                </div>
                <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2 text-[11px] text-amber-900">
                  Select a free yard <strong>block</strong> below to issue Gate Pass immediately, or <strong>Submit to Desk</strong> for review &amp; Gate Pass printing at Desk.
                </div>

                <YardBlockPicker
                  blocks={blocks}
                  slots={slots}
                  sizeFt={sizeFt}
                  lineName={lineShortOrName}
                  grade={grade}
                  sendTo={sendTo}
                  visitId={visitId}
                  containerNo={containerNo ? formatContainerNo(containerNo) : undefined}
                  value={selectedSlot}
                  onChange={setSelectedSlot}
                />

                <div className="space-y-2 pt-1">
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setGiStep(4)}
                      className="h-11 touch-manipulation rounded-xl border border-slate-300 px-4 font-semibold"
                    >
                      Back
                    </button>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => void handleSubmitGateIn({ quick: false, sendToDesk: true })}
                      className="h-11 flex-1 touch-manipulation rounded-xl border border-[#0A1628] bg-white font-bold text-[#0A1628] disabled:opacity-50"
                    >
                      {submitting ? (submitStage || 'Submitting…') : 'Submit to Desk'}
                    </button>
                  </div>
                  <button
                    type="button"
                    disabled={submitting || !selectedSlot}
                    onClick={() => void handleSubmitGateIn({ quick: false, sendToDesk: false })}
                    className="h-11 w-full touch-manipulation rounded-xl bg-[#E88B2A] font-bold text-[#0A1628] disabled:opacity-50"
                  >
                    {submitting ? (submitStage || 'Saving…') : 'Assign Block & Issue Gate Pass'}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* QUICK GATE-IN SURVEY */}
        {screen === 'quick-survey' && (
          <div className="space-y-3 rounded-2xl border border-[#E2DBD0] bg-white p-4 text-xs">
            <div className="flex items-center justify-between">
              <div className="text-sm font-bold">Quick Gate-In Survey</div>
              <button
                type="button"
                onClick={() => setScreen('home')}
                className="text-[11px] text-slate-500 underline"
              >
                Cancel
              </button>
            </div>
            <div className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-900">
              Admit truck now · add 8 photos inside yard within 24h.
            </div>
            <input
              value={containerNo}
              onChange={(e) => setContainerNo(e.target.value.toUpperCase())}
              maxLength={11}
              placeholder="e.g. ABCD1234567"
              className="font-mono-code h-11 w-full rounded-xl border border-slate-300 px-3 text-center text-base font-bold"
            />
            {containerNo.length > 0 && (
              <div
                className={`text-center text-[11px] font-semibold ${
                  iso.valid ? 'text-emerald-600' : 'text-red-600'
                }`}
              >
                {iso.valid ? `✓ Valid (${iso.formatted})` : iso.message}
              </div>
            )}
            <div className="grid grid-cols-2 gap-2">
              <select
                value={isoCode}
                onChange={(e) => setIsoCode(e.target.value)}
                className="h-10 rounded-xl border border-slate-300 bg-white px-2"
              >
                {containerTypes.map((ct) => (
                  <option key={ct.id} value={ct.iso_code}>
                    {ct.label}
                  </option>
                ))}
              </select>
              <select
                value={ownerPartyId}
                onChange={(e) => setOwnerPartyId(e.target.value)}
                className="h-10 rounded-xl border border-slate-300 bg-white px-2"
              >
                <option value="">Line</option>
                {lines.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.short_name || l.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  setQsCondition('Sound');
                  setGrade('B');
                }}
                className={`h-10 rounded-xl border font-bold ${
                  qsCondition === 'Sound' ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-slate-300'
                }`}
              >
                Sound
              </button>
              <button
                type="button"
                onClick={() => {
                  setQsCondition('Damaged');
                  setGrade('C');
                }}
                className={`h-10 rounded-xl border font-bold ${
                  qsCondition === 'Damaged' ? 'border-red-600 bg-red-600 text-white' : 'border-slate-300'
                }`}
              >
                Damaged
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input
                value={qsSeal}
                onChange={(e) => setQsSeal(e.target.value)}
                placeholder="Seal (optional)"
                className="h-10 rounded-xl border border-slate-300 px-2.5"
              />
              <input
                value={remarks}
                onChange={(e) => setRemarks(e.target.value)}
                placeholder="Remark (optional)"
                className="h-10 rounded-xl border border-slate-300 px-2.5"
              />
            </div>
            <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-2.5 text-[11px] text-amber-900">
              Quick Survey sends the container directly to the Desk queue for Yard Slot assignment &amp; Gate Pass printing.
            </div>
            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleSubmitGateIn({ quick: true, sendToDesk: true })}
              className="h-12 w-full rounded-xl bg-[#E88B2A] text-sm font-bold text-[#0A1628] disabled:opacity-50"
            >
              {submitting ? 'Submitting…' : 'Submit Quick Survey to Desk'}
            </button>
          </div>
        )}

        {/* MARK CONTAINER LOCATION (Matches Screenshot 5) */}
        {screen === 'mark-loc' && (
          <div className="space-y-3 rounded-2xl border border-[#E2DBD0] bg-white p-4 text-xs">
            <div className="text-sm font-bold">Mark Container Location (Yard Grid)</div>
            <input
              value={markContainerNo}
              onChange={(e) => setMarkContainerNo(e.target.value.toUpperCase())}
              placeholder="e.g. ABCD1234567"
              className="font-mono-code h-11 w-full rounded-xl border border-slate-300 px-3 font-bold"
            />
            {activeMarkBlock && (
              <div className="grid grid-cols-4 gap-1.5">
                <select
                  value={markBlockCode}
                  onChange={(e) => {
                    setMarkBlockCode(e.target.value);
                    setMarkBay(1);
                    setMarkRow(1);
                    setMarkTier(1);
                  }}
                  className="h-10 rounded-lg border border-slate-300 bg-white px-1 font-mono-code font-semibold"
                >
                  {blocks.map((b) => (
                    <option key={b.id} value={b.code}>
                      Blk {b.code}
                    </option>
                  ))}
                </select>
                <select
                  value={markBay}
                  onChange={(e) => setMarkBay(Number(e.target.value))}
                  className="h-10 rounded-lg border border-slate-300 bg-white px-1 font-mono-code"
                >
                  {Array.from({ length: activeMarkBlock.bays_count }, (_, i) => i + 1).map((n) => (
                    <option key={n} value={n}>
                      B{String(n).padStart(2, '0')}
                    </option>
                  ))}
                </select>
                <select
                  value={markRow}
                  onChange={(e) => setMarkRow(Number(e.target.value))}
                  className="h-10 rounded-lg border border-slate-300 bg-white px-1 font-mono-code"
                >
                  {Array.from({ length: activeMarkBlock.rows_count }, (_, i) => i + 1).map((n) => (
                    <option key={n} value={n}>
                      R{String(n).padStart(2, '0')}
                    </option>
                  ))}
                </select>
                <select
                  value={markTier}
                  onChange={(e) => setMarkTier(Number(e.target.value))}
                  className="h-10 rounded-lg border border-slate-300 bg-white px-1 font-mono-code"
                >
                  {Array.from({ length: activeMarkBlock.max_tiers || 2 }, (_, i) => i + 1).map((n) => (
                    <option key={n} value={n}>
                      T{n}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div className="rounded-xl border border-amber-300 bg-amber-50 py-3 text-center font-mono-code text-base font-bold text-[#0A1628]">
              {formattedMarkCode || '—'}
            </div>
            {markStackThumb && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={markStackThumb}
                alt="Stack confirmation"
                className="h-24 w-full rounded-xl border border-emerald-500 object-cover"
              />
            )}
            <button
              type="button"
              onClick={() =>
                setCameraTarget({
                  slotCode: 'stack_confirm',
                  slotLabel: `Stack ${formattedMarkCode}`,
                  stage: 'ADDED_LATER',
                  targetContainerNo: markContainerNo,
                  isStackPhoto: true,
                })
              }
              className="flex h-11 w-full items-center justify-center gap-1.5 rounded-xl border border-slate-300 font-semibold"
            >
              <Camera className="h-4 w-4 text-[#E88B2A]" /> Optional Stack Photo
            </button>
            <button
              type="button"
              disabled={submitting || !formattedMarkCode}
              onClick={() => void handleSaveMarkLocation()}
              className="h-12 w-full rounded-xl bg-[#E88B2A] font-bold text-[#0A1628] disabled:opacity-50"
            >
              {submitting ? 'Saving…' : 'Placed Here · Save Yard Slot'}
            </button>
          </div>
        )}

        {/* FULL 5-STEP GATE-OUT FLOW (RO -> FIFO -> Checks -> 8 Gate-Out Photos -> Submit to Desk) */}
        {screen === 'gate-out' && (
          <SurveyorGateOutFlow
            depotId={activeDepotId}
            gateName={gateName}
            laneName={laneName}
            displayName={displayName}
            onToast={showToast}
            onDoneHome={() => setScreen('home')}
          />
        )}

        {/* REPAIR RE-INSPECTION */}
        {screen === 'reinspect' && (
          <div className="space-y-3 rounded-2xl border border-[#E2DBD0] bg-white p-4 text-xs">
            <div className="text-sm font-bold">Repair Re-inspection</div>
            <select
              value={selectedStockVisitId}
              onChange={(e) => setSelectedStockVisitId(e.target.value)}
              className="font-mono-code h-11 w-full rounded-xl border border-slate-300 bg-white px-2.5"
            >
              <option value="">Choose placed container in yard</option>
              {stockRows
                .filter((r) => Boolean(r.slot_code))
                .map((r) => (
                  <option key={r.visit_id} value={r.visit_id}>
                    {r.container_no} ({r.slot_code}
                    {r.tier ? `-${r.tier}` : ''} · {r.status})
                  </option>
                ))}
            </select>
            <div className="grid grid-cols-4 gap-2">
              {(['A', 'B', 'C', 'D'] as const).map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => setGrade(g)}
                  className={`h-11 rounded-xl border text-base font-bold ${
                    grade === g ? 'border-[#0A1628] bg-[#0A1628] text-white' : 'border-slate-300'
                  }`}
                >
                  {g}
                </button>
              ))}
            </div>
            <textarea
              rows={2}
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              placeholder="Inspection remarks…"
              className="w-full rounded-xl border border-slate-300 p-2.5"
            />
            <button
              type="button"
              disabled={submitting || !selectedStockVisitId}
              onClick={() => void handleSubmitSecondarySurvey('reinspection')}
              className="h-12 w-full rounded-xl bg-[#E88B2A] font-bold text-[#0A1628] disabled:opacity-50"
            >
              {submitting ? 'Submitting…' : t.saveSurvey}
            </button>
          </div>
        )}

        {/* REEFER PTI CHECK */}
        {screen === 'pti' && (
          <div className="space-y-3 rounded-2xl border border-[#E2DBD0] bg-white p-4 text-xs">
            <div className="text-sm font-bold">Reefer PTI Check</div>
            <select
              value={selectedStockVisitId}
              onChange={(e) => setSelectedStockVisitId(e.target.value)}
              className="font-mono-code h-11 w-full rounded-xl border border-slate-300 bg-white px-2.5"
            >
              <option value="">Choose reefer container</option>
              {stockRows.slice(0, 100).map((r) => (
                <option key={r.visit_id} value={r.visit_id}>
                  {r.container_no} ({r.iso_code ?? '—'})
                </option>
              ))}
            </select>
            <div className="grid grid-cols-3 gap-2">
              <label className="space-y-1">
                <span className="text-[10px] text-slate-500">Set (°C)</span>
                <input
                  value={ptiSetPoint}
                  onChange={(e) => setPtiSetPoint(e.target.value)}
                  className="font-mono-code h-10 w-full rounded-lg border border-slate-300 px-2"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[10px] text-slate-500">Supply (°C)</span>
                <input
                  value={ptiSupply}
                  onChange={(e) => setPtiSupply(e.target.value)}
                  className="font-mono-code h-10 w-full rounded-lg border border-slate-300 px-2"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[10px] text-slate-500">Return (°C)</span>
                <input
                  value={ptiReturn}
                  onChange={(e) => setPtiReturn(e.target.value)}
                  className="font-mono-code h-10 w-full rounded-lg border border-slate-300 px-2"
                />
              </label>
            </div>
            <input
              value={ptiAlarms}
              onChange={(e) => setPtiAlarms(e.target.value)}
              placeholder="Alarms / notes (optional)"
              className="h-10 w-full rounded-xl border border-slate-300 px-2.5"
            />
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={submitting || !selectedStockVisitId}
                onClick={() => void handleSubmitPti('pass')}
                className="h-11 rounded-xl bg-emerald-600 font-bold text-white disabled:opacity-50"
              >
                PTI Pass
              </button>
              <button
                type="button"
                disabled={submitting || !selectedStockVisitId}
                onClick={() => void handleSubmitPti('fail')}
                className="h-11 rounded-xl bg-red-600 font-bold text-white disabled:opacity-50"
              >
                PTI Fail
              </button>
            </div>
          </div>
        )}

        {/* PENDING PHOTOS */}
        {screen === 'pending-photos' && (
          <div className="space-y-2.5 rounded-2xl border border-[#E2DBD0] bg-white p-3.5 text-xs">
            <div className="flex items-center justify-between">
              <div className="text-sm font-bold">Pending Photos ({pendingPhotos.length})</div>
              <button
                type="button"
                onClick={() => setScreen('home')}
                className="text-[11px] text-slate-500 underline"
              >
                Back
              </button>
            </div>
            {pendingPhotos.length === 0 ? (
              <div className="py-6 text-center font-semibold text-emerald-700">
                {t.noPendingPhotos}
              </div>
            ) : (
              pendingPhotos.map((p) => (
                <div key={p.visit_id} className="space-y-2 rounded-xl border border-slate-200 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="font-mono-code font-bold">{formatContainerNo(p.container_no)}</div>
                      <div className="text-[11px] text-slate-500">
                        {p.slot_code ? `${p.slot_code}-${p.tier ?? 1}` : '—'} · {p.photo_count}/
                        {photoSlots.length || 8} photos
                      </div>
                    </div>
                    <StatusChip status={p.is_overdue ? 'Overdue' : 'Pending'} />
                  </div>
                  <div className="flex gap-2">
                    <Link
                      href={`/map?locate=${encodeURIComponent(p.slot_code ?? p.container_no)}`}
                      className="flex h-10 flex-1 items-center justify-center rounded-lg border border-slate-300 font-semibold"
                    >
                      Locate
                    </Link>
                    <button
                      type="button"
                      onClick={() => {
                        setAddLaterVisitId(p.visit_id);
                        setAddLaterContainerNo(p.container_no);
                        setAddLaterMap({});
                        setScreen('add-photos-later');
                      }}
                      className="h-10 flex-1 rounded-lg bg-[#E88B2A] font-bold text-[#0A1628]"
                    >
                      Add photos
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {/* ADD PHOTOS LATER (8 angles, ADDED_LATER stage) */}
        {screen === 'add-photos-later' && (
          <div className="space-y-3 rounded-2xl border border-[#E2DBD0] bg-white p-3.5 text-xs">
            <div className="flex items-center justify-between">
              <div>
                <div className="text-sm font-bold">Add Photos Later</div>
                <div className="font-mono-code text-[11px] text-slate-500">
                  {addLaterContainerNo}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setScreen('pending-photos')}
                className="text-[11px] text-slate-500 underline"
              >
                Back
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {photoSlots.map((ps) => {
                const ph = addLaterMap[ps.code];
                return (
                  <button
                    key={ps.code}
                    type="button"
                    onClick={() => {
                      setGuidedQueue([]);
                      setGuidedTotal(0);
                      setCameraTarget({
                        slotCode: ps.code,
                        slotLabel: ps.label,
                        stage: 'ADDED_LATER',
                        targetVisitId: addLaterVisitId,
                        targetContainerNo: addLaterContainerNo,
                      });
                    }}
                    className={`min-h-[76px] overflow-hidden rounded-xl border p-2 text-left ${
                      ph ? 'border-emerald-500 bg-emerald-50/60' : 'border-dashed border-slate-300'
                    }`}
                  >
                    {ph ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={ph.url} alt={ps.label} className="mb-1 h-16 w-full rounded object-cover" />
                    ) : (
                      <Camera className="mb-1 h-4 w-4 text-[#E88B2A]" />
                    )}
                    <div className="truncate text-[11px] font-semibold">{ps.label}</div>
                    <div className="text-[10px] text-slate-500">
                      {ph ? `${Math.round(ph.bytes / 1024)} KB ✓` : 'Tap to capture'}
                    </div>
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              onClick={() => {
                void drainPhotoUploads();
                showToast('ok', 'Added-later photos queued for upload.');
                setScreen('pending-photos');
              }}
              className="h-11 w-full rounded-xl bg-emerald-600 font-bold text-white"
            >
              Done ({Object.keys(addLaterMap).length} captured)
            </button>
          </div>
        )}

        {/* MY SURVEYS & GATE-IN / GATE-OUT HISTORY (strictly database-filtered to auth.uid()) */}
        {screen === 'my-surveys' && (
          <div className="space-y-2.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <div className="text-sm font-bold">My History ({myHistory.length})</div>
              <button
                type="button"
                onClick={() => void myHistoryQuery.refetch()}
                className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-[10px] font-semibold"
              >
                Refresh
              </button>
            </div>

            <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-[11px] text-emerald-900">
              <div className="font-semibold">Verified personal history</div>
              <div className="truncate text-[10px] text-emerald-800">
                Only Gate-In &amp; Gate-Out records done by <strong>{displayName}</strong>
                {userEmail ? ` (${userEmail})` : ''}
              </div>
            </div>

            <div className="flex gap-1.5">
              {(
                [
                  { key: 'all', label: `All (${myHistory.length})` },
                  { key: 'in', label: `Gate-In (${myInCount})` },
                  { key: 'out', label: `Gate-Out (${myOutCount})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setHistoryFilter(tab.key)}
                  className={`flex-1 rounded-lg px-2 py-1.5 text-[11px] font-semibold transition ${
                    historyFilter === tab.key
                      ? 'bg-[#0A1628] text-white'
                      : 'border border-[#E2DBD0] bg-white text-slate-600'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {myHistoryQuery.isLoading ? (
              <div className="rounded-xl border border-[#E2DBD0] bg-white p-6 text-center text-slate-400">
                Loading your Gate-In &amp; Gate-Out history…
              </div>
            ) : filteredHistory.length === 0 ? (
              <div className="rounded-xl border border-[#E2DBD0] bg-white p-6 text-center text-slate-400">
                No {historyFilter === 'in' ? 'Gate-In' : historyFilter === 'out' ? 'Gate-Out' : ''} records submitted by your account yet.
              </div>
            ) : (
              filteredHistory.slice(0, 50).map((s) => (
                <div
                  key={s.row_id}
                  className="space-y-2 rounded-xl border border-[#E2DBD0] bg-white p-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono-code text-xs font-bold text-[#0A1628]">
                          {s.container_no ? formatContainerNo(s.container_no) : '—'}
                        </span>
                        <span
                          className={`rounded px-1.5 py-0.5 text-[9px] font-bold uppercase ${
                            s.direction === 'out'
                              ? 'bg-sky-100 text-sky-900'
                              : 'bg-emerald-100 text-emerald-900'
                          }`}
                        >
                          {s.direction === 'out' ? 'Gate-Out' : 'Gate-In'}
                        </span>
                        <span
                          className={`rounded px-1.5 py-0.5 text-[9px] font-semibold ${
                            s.gate_completed
                              ? 'bg-slate-900 text-white'
                              : 'bg-amber-100 text-amber-900'
                          }`}
                        >
                          {s.gate_completed ? 'Completed' : 'At Desk'}
                        </span>
                      </div>
                      <div className="mt-1 truncate text-[11px] text-slate-500">
                        {s.survey_number ?? s.eir_no ?? '—'} · Grade {s.grade}
                        {s.photo_count > 0 ? ` · ${s.photo_count} photo${s.photo_count === 1 ? '' : 's'}` : ''}
                      </div>
                      <div className="truncate text-[10px] text-slate-400">
                        {formatIstDateTime(s.completed_at ?? s.occurred_at)}
                        {s.truck_no ? ` · ${s.truck_no}` : ''}
                        {s.slot_code ? ` · ${s.slot_code}` : ''}
                      </div>
                      {(s.gate_pass_no || s.eir_no) && (
                        <div className="font-mono-code mt-0.5 text-[10px] text-slate-600">
                          {s.gate_pass_no ? `GP: ${s.gate_pass_no}` : ''}
                          {s.gate_pass_no && s.eir_no ? ' · ' : ''}
                          {s.eir_no ? `EIR: ${s.eir_no}` : ''}
                        </div>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {s.survey_id && (
                        <a
                          href={`/api/docs/survey/${encodeURIComponent(s.survey_id)}`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-300 px-2 py-1 text-[10px] font-semibold"
                        >
                          <FileText className="h-3 w-3" /> PDF
                        </a>
                      )}
                      {s.survey_id && !s.gate_completed && (
                        <button
                          type="button"
                          onClick={async () => {
                            if (!activeDepotId || !s.survey_id) return;
                            const cNo = s.container_no || 'survey';
                            const ok = window.confirm(
                              `Delete ${s.direction === 'out' ? 'Gate-Out' : 'Gate-In'} survey ${s.survey_number ?? ''} for ${cNo}? This cancels your uncompleted submission.`
                            );
                            if (!ok) return;
                            const cmdId = await syncSend(
                              'survey.cancel',
                              { survey_id: s.survey_id, reason: 'Deleted by surveyor' },
                              { depotId: activeDepotId }
                            );
                            void drain();
                            const deadline = Date.now() + 10_000;
                            let row = await getSyncDb().outbox.get(cmdId);
                            while (
                              row &&
                              row.state !== 'applied' &&
                              row.state !== 'rejected' &&
                              row.state !== 'needs_attention' &&
                              Date.now() < deadline
                            ) {
                              await new Promise((r) => setTimeout(r, 150));
                              row = await getSyncDb().outbox.get(cmdId);
                            }
                            if (row?.state === 'rejected' || row?.state === 'needs_attention') {
                              showToast('err', row.last_error ?? 'Could not delete survey.');
                              return;
                            }
                            void logActivity(activeDepotId, {
                              surface: 'surveyor',
                              action: 'survey.deleted',
                              severity: 'deleted',
                              containerNo: cNo,
                              visitId: s.visit_id ?? null,
                              surveyId: s.survey_id,
                              photoCount: s.photo_count ?? 0,
                              summary: `Surveyor deleted ${s.direction === 'out' ? 'Gate-Out' : 'Gate-In'} survey ${s.survey_number ?? ''} for ${cNo} (${s.photo_count ?? 0} photos)`,
                              detail: { reason: 'Deleted from My History' },
                            });
                            await Promise.all([
                              queryClient.invalidateQueries({ queryKey: ['my-surveyor-history', activeDepotId] }),
                              queryClient.invalidateQueries({ queryKey: ['surveys-list', activeDepotId] }),
                              queryClient.invalidateQueries({ queryKey: ['pending-surveyor-visits', activeDepotId] }),
                              queryClient.invalidateQueries({ queryKey: ['pending-surveyor-gateout', activeDepotId] }),
                            ]);
                            showToast('ok', `Deleted survey for ${cNo}.`);
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2 py-1 text-[10px] font-semibold text-red-700"
                          title="Delete / Cancel survey"
                        >
                          <Trash2 className="h-3 w-3" /> Delete
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {/* DONE / SUBMITTED SCREEN (Matches Screenshot 4) */}
        {screen === 'done' && doneSummary && (
          <div className="mt-2 space-y-3 rounded-2xl bg-emerald-600 p-5 text-center text-white">
            <CheckCircle2 className="mx-auto h-12 w-12" />
            <div className="font-display text-lg font-bold">
              {doneSummary.surveyType === 'quick' ? 'Quick survey submitted' : 'Survey submitted'}
            </div>
            <div className="inline-block rounded-lg bg-emerald-700/80 px-3 py-1 font-mono-code text-xs font-bold">
              {doneSummary.surveyNumber ?? doneSummary.surveyId.slice(0, 8).toUpperCase()} · {doneSummary.syncedLabel}
            </div>
            <div className="space-y-1 rounded-xl bg-emerald-700/40 p-3 text-left text-xs">
              <div>
                Container: <strong className="font-mono-code">{doneSummary.containerNo}</strong> · Grade{' '}
                {doneSummary.grade}
              </div>
              <div>
                Condition: <strong>{doneSummary.condition}</strong>
              </div>
              <div>
                Slot: <strong className="font-mono-code">{doneSummary.slotLabel}</strong>
              </div>
              <div>
                Photos:{' '}
                <strong>
                  {doneSummary.photoStatus === 'Pending' ? 'Pending (due in 24h)' : 'Complete'}
                </strong>
              </div>
              <div>
                Time:{' '}
                <strong className="font-mono-code">
                  {formatIstDateTime(doneSummary.timestampIso)} IST
                </strong>
              </div>
            </div>
            {doneSummary.sentToDesk && (
              <div className="rounded-xl bg-amber-300/95 p-3 text-left text-xs font-semibold text-[#0A1628]">
                Sent to Desk for verification — the desk can open Gate In with all details prefilled, assign a yard slot, and issue the Gate Pass.
              </div>
            )}

            {doneSummary.pendingDocs && !doneSummary.sentToDesk && (
              <div className="flex items-center justify-center gap-2 rounded-xl bg-emerald-700/70 p-2.5 text-xs font-semibold text-white">
                <Loader2 className="h-4 w-4 animate-spin" />
                Issuing Gate Pass &amp; EIR…
              </div>
            )}

            {/* Gate Pass / EIR / ZIP Downloads on Mobile */}
            {(doneSummary.gatePassNo || doneSummary.eirNo || doneSummary.visitId) && (
              <div className="space-y-2 pt-1">
                {doneSummary.gatePassNo && (
                  <a
                    href={`/api/docs/gatepass/${encodeURIComponent(doneSummary.gatePassNo)}?download=1`}
                    className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#E88B2A] text-xs font-bold text-[#0A1628]"
                  >
                    <Download className="h-4 w-4" />
                    Download Gate Pass ({doneSummary.gatePassNo})
                  </a>
                )}
                {doneSummary.eirNo && (
                  <a
                    href={`/api/docs/eir/${encodeURIComponent(doneSummary.eirNo)}?download=1`}
                    className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#0A1628] text-xs font-bold text-white"
                  >
                    <Download className="h-4 w-4" />
                    Download EIR ({doneSummary.eirNo})
                  </a>
                )}
                {doneSummary.visitId && (
                  <ZipDownloadButton
                    url={`/api/docs/container-bundle/${encodeURIComponent(doneSummary.visitId)}`}
                    fallbackFilename={`${doneSummary.containerNo}_reports_and_photos.zip`}
                    label={
                      doneSummary.sentToDesk
                        ? 'Download Survey & Photos ZIP'
                        : 'Download ZIP (3 PDFs + Photos)'
                    }
                    className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-emerald-900 text-xs font-bold text-white disabled:opacity-60"
                  />
                )}
              </div>
            )}

            {doneSummary.photoStatus === 'Pending' && (
              <button
                type="button"
                onClick={() => {
                  setAddLaterVisitId(doneSummary.visitId);
                  setAddLaterContainerNo(doneSummary.containerNo);
                  setAddLaterMap({});
                  setScreen('add-photos-later');
                }}
                className="h-11 w-full rounded-xl bg-amber-300 text-xs font-bold text-[#0A1628]"
              >
                Add photos now
              </button>
            )}

            <button
              type="button"
              onClick={async () => {
                if (!activeDepotId) return;
                const ok = window.confirm(
                  `Delete this submitted survey for ${doneSummary.containerNo}?`
                );
                if (!ok) return;
                await syncSend(
                  'survey.cancel',
                  {
                    survey_id: doneSummary.surveyId,
                    reason: 'Deleted by surveyor right after submit',
                  },
                  { depotId: activeDepotId }
                );
                void drain();
                void logActivity(activeDepotId, {
                  surface: 'surveyor',
                  action: 'survey.deleted_after_submit',
                  severity: 'deleted',
                  containerNo: doneSummary.containerNo,
                  visitId: doneSummary.visitId ?? null,
                  surveyId: doneSummary.surveyId,
                  photoCount: Object.keys(capturedPhotos).length,
                  summary: `Surveyor deleted submitted survey for ${doneSummary.containerNo} (${Object.keys(capturedPhotos).length} photos)`,
                  detail: { reason: 'Deleted right after submit' },
                });
                await Promise.all([
                  queryClient.invalidateQueries({ queryKey: ['surveys-list', activeDepotId] }),
                  queryClient.invalidateQueries({ queryKey: ['my-surveyor-history', activeDepotId] }),
                  queryClient.invalidateQueries({ queryKey: ['pending-surveyor-visits', activeDepotId] }),
                ]);
                showToast('ok', `Deleted survey for ${doneSummary.containerNo}.`);
                setDoneSummary(null);
                setScreen('home');
              }}
              className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-xl border border-white/50 bg-red-600/90 text-xs font-bold text-white"
            >
              <Trash2 className="h-3.5 w-3.5" /> Delete / Undo This Survey
            </button>
            <a
              href={`/api/docs/survey/${encodeURIComponent(doneSummary.surveyId)}`}
              target="_blank"
              rel="noreferrer"
              className="flex h-11 w-full items-center justify-center rounded-xl bg-white text-xs font-bold text-emerald-900"
            >
              View Survey Report
            </a>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => resetGateInForm()}
                className="h-11 rounded-xl bg-[#E88B2A] text-xs font-bold text-[#0A1628]"
              >
                Next truck
              </button>
              <button
                type="button"
                onClick={() => setScreen('home')}
                className="h-11 rounded-xl bg-emerald-800 text-xs font-semibold text-white"
              >
                Back to home
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Bottom 5-Tab Phone Nav (iOS safe area padding) */}
      <nav className="grid shrink-0 grid-cols-5 border-t border-[#E2DBD0] bg-white pb-[env(safe-area-inset-bottom)]">
        {(
          [
            { id: 'home', label: t.navHome, icon: Home },
            { id: 'gate-in', label: t.navGateIn, icon: Camera },
            { id: 'gate-out', label: t.navGateOut, icon: ClipboardCheck },
            { id: 'mark-loc', label: t.navLocate, icon: MapPin },
            { id: 'pending-photos', label: t.navQueue, icon: Zap },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const active = screen === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                if (item.id === 'gate-in') {
                  resetGateInForm();
                } else if (item.id === 'gate-out') {
                  setRemarks('');
                  setScreen('gate-out');
                } else {
                  setScreen(item.id);
                }
              }}
              className={`flex h-14 flex-col items-center justify-center gap-0.5 text-[10px] font-semibold ${
                active ? 'text-[#E88B2A]' : 'text-slate-500'
              }`}
            >
              <Icon className="h-4 w-4" />
              {item.label}
            </button>
          );
        })}
      </nav>

      {/* Surveyor Slide-Out Sidebar Drawer (strictly allowed components only) */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 flex">
          <div className="flex h-full w-64 flex-col bg-[#0A1628] text-slate-200 shadow-2xl">
            <div className="flex items-center justify-between border-b border-white/10 px-4 py-3.5">
              <div className="min-w-0">
                <div className="font-display truncate text-base font-bold text-white">
                  MAPS <span className="text-[#E88B2A]">Surveyor</span>
                </div>
                <div className="truncate text-[10px] text-slate-400">
                  {activeMembership?.depot?.name ?? 'Field App'}
                </div>
              </div>
              <button
                type="button"
                aria-label="Close menu"
                onClick={() => setDrawerOpen(false)}
                className="rounded-lg bg-white/10 p-1.5 text-slate-200 hover:bg-white/20"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <nav className="flex-1 space-y-3 overflow-y-auto px-2.5 py-3 text-xs">
              <div className="space-y-0.5">
                <div className="px-2 pb-1 text-[10px] font-semibold tracking-wider text-slate-400">
                  SURVEYOR TASKS
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setScreen('home');
                    setDrawerOpen(false);
                  }}
                  className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 font-medium ${screen === 'home' ? 'bg-[#E88B2A] font-bold text-[#0A1628]' : 'hover:bg-white/10'}`}
                >
                  <Home className="h-4 w-4" /> Home
                </button>
                <button
                  type="button"
                  onClick={() => {
                    resetGateInForm();
                    setDrawerOpen(false);
                  }}
                  className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 font-medium ${screen === 'gate-in' ? 'bg-[#E88B2A] font-bold text-[#0A1628]' : 'hover:bg-white/10'}`}
                >
                  <Camera className="h-4 w-4" /> Gate-In Survey
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedStockVisitId(stockRows[0]?.visit_id ?? '');
                    setRemarks('');
                    setScreen('gate-out');
                    setDrawerOpen(false);
                  }}
                  className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 font-medium ${screen === 'gate-out' ? 'bg-[#E88B2A] font-bold text-[#0A1628]' : 'hover:bg-white/10'}`}
                >
                  <ClipboardCheck className="h-4 w-4" /> Gate-Out Survey
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedStockVisitId(
                      stockRows.find((r) => r.status.toLowerCase().includes('repair'))?.visit_id ??
                        stockRows[0]?.visit_id ??
                        ''
                    );
                    setRemarks('');
                    setScreen('reinspect');
                    setDrawerOpen(false);
                  }}
                  className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 font-medium hover:bg-white/10"
                >
                  <RefreshCw className="h-4 w-4" /> Re-inspection
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedStockVisitId(
                      stockRows.find((r) => (r.iso_code ?? '').includes('R'))?.visit_id ??
                        stockRows[0]?.visit_id ??
                        ''
                    );
                    setScreen('pti');
                    setDrawerOpen(false);
                  }}
                  className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 font-medium hover:bg-white/10"
                >
                  <ThermometerSnowflake className="h-4 w-4" /> Reefer PTI Check
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMarkContainerNo(stockRows[0]?.container_no ?? '');
                    setScreen('mark-loc');
                    setDrawerOpen(false);
                  }}
                  className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 font-medium hover:bg-white/10"
                >
                  <MapPin className="h-4 w-4" /> Mark Location
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setScreen('pending-photos');
                    setDrawerOpen(false);
                  }}
                  className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 font-medium hover:bg-white/10"
                >
                  <span className="flex items-center gap-2.5">
                    <UploadCloud className="h-4 w-4" /> Pending Photos
                  </span>
                  <span className="font-mono-code rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] text-amber-300">
                    {pendingPhotos.length}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setScreen('my-surveys');
                    setDrawerOpen(false);
                  }}
                  className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 font-medium hover:bg-white/10"
                >
                  <FileText className="h-4 w-4" /> My History ({myHistory.length})
                </button>
              </div>

              <div className="space-y-0.5 border-t border-white/10 pt-3">
                <div className="px-2 pb-1 text-[10px] font-semibold tracking-wider text-slate-400">
                  YARD &amp; WORKSHOP
                </div>
                <Link
                  href="/gate-in"
                  onClick={() => setDrawerOpen(false)}
                  className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 font-medium hover:bg-white/10"
                >
                  <Camera className="h-4 w-4 text-[#E88B2A]" /> Full Gate-In (5-Step)
                </Link>
                {surveyorOnly ? (
                  <button
                    type="button"
                    onClick={() => {
                      setRemarks('');
                      setScreen('gate-out');
                      setDrawerOpen(false);
                    }}
                    className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 font-medium hover:bg-white/10"
                  >
                    <ClipboardCheck className="h-4 w-4 text-[#E88B2A]" /> Full Gate-Out (5-Step)
                  </button>
                ) : (
                  <Link
                    href="/gate-out"
                    onClick={() => setDrawerOpen(false)}
                    className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 font-medium hover:bg-white/10"
                  >
                    <ClipboardCheck className="h-4 w-4 text-[#E88B2A]" /> Full Gate-Out (5-Step)
                  </Link>
                )}
                <Link
                  href="/map"
                  onClick={() => setDrawerOpen(false)}
                  className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 font-medium hover:bg-white/10"
                >
                  <MapIcon className="h-4 w-4 text-[#E88B2A]" /> Yard Map
                </Link>
                <Link
                  href="/surveys"
                  onClick={() => setDrawerOpen(false)}
                  className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 font-medium hover:bg-white/10"
                >
                  <ClipboardCheck className="h-4 w-4" /> EIR &amp; Surveys
                </Link>
                <Link
                  href="/logs"
                  onClick={() => setDrawerOpen(false)}
                  className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 font-medium hover:bg-white/10"
                >
                  <ScrollText className="h-4 w-4" /> Logs
                </Link>
                <Link
                  href="/photo-archive"
                  onClick={() => setDrawerOpen(false)}
                  className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 font-medium hover:bg-white/10"
                >
                  <Camera className="h-4 w-4" /> Photo Archive
                </Link>
                <Link
                  href="/washing"
                  onClick={() => setDrawerOpen(false)}
                  className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 font-medium hover:bg-white/10"
                >
                  <Droplets className="h-4 w-4" /> Washing
                </Link>
                <Link
                  href="/mr"
                  onClick={() => setDrawerOpen(false)}
                  className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 font-medium hover:bg-white/10"
                >
                  <Wrench className="h-4 w-4" /> M&amp;R
                </Link>
                <Link
                  href="/pti"
                  onClick={() => setDrawerOpen(false)}
                  className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 font-medium hover:bg-white/10"
                >
                  <ThermometerSnowflake className="h-4 w-4" /> Reefer PTI
                </Link>
                <Link
                  href="/stock?mode=find"
                  onClick={() => setDrawerOpen(false)}
                  className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 font-medium hover:bg-white/10"
                >
                  <Search className="h-4 w-4" /> Find Container
                </Link>
              </div>
              {!surveyorOnly && (
                <div className="border-t border-white/10 pt-3">
                  <Link
                    href="/dashboard"
                    onClick={() => setDrawerOpen(false)}
                    className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 font-medium text-[#E88B2A] hover:bg-white/10"
                  >
                    <LayoutDashboard className="h-4 w-4" /> Back to Admin Desk
                  </Link>
                </div>
              )}
            </nav>

            <div className="space-y-2 border-t border-white/10 bg-[#07101E] p-3">
              <button
                type="button"
                onClick={() => {
                  setPinMsg(null);
                  setPinInput('');
                  setScreen('pin');
                  setDrawerOpen(false);
                }}
                className="flex h-9 w-full items-center justify-center gap-1.5 rounded-lg border border-white/15 bg-white/5 text-xs font-semibold text-amber-300 hover:bg-white/10"
              >
                <KeyRound className="h-3.5 w-3.5" /> Switch 6-Digit PIN
              </button>
              <button
                type="button"
                onClick={async () => {
                  await signOut();
                  router.push('/login');
                }}
                className="flex h-9 w-full items-center justify-center gap-1.5 rounded-lg border border-white/15 bg-white/5 text-xs font-medium text-slate-200 hover:bg-white/10"
              >
                <LogOut className="h-3.5 w-3.5" /> Sign Out
              </button>
            </div>
          </div>
          <div className="flex-1 bg-black/50" onClick={() => setDrawerOpen(false)} />
        </div>
      )}

      {/* Shared Live Camera Modal (supports Capture All guided queue) */}
      <LiveCameraModal
        open={Boolean(cameraTarget)}
        angleLabel={cameraTarget?.slotLabel ?? ''}
        containerNo={
          cameraTarget?.targetContainerNo ?? (iso.normalized || containerNo || 'CONTAINER')
        }
        guidedStepLabel={
          guidedTotal > 0 ? `${guidedTotal - guidedQueue.length} of ${guidedTotal}` : undefined
        }
        onSkipAngle={guidedTotal > 0 ? advanceGuided : undefined}
        onClose={() => {
          setCameraTarget(null);
          setGuidedQueue([]);
          setGuidedTotal(0);
        }}
        onCapturedBlob={async (blob, source) => {
          if (!cameraTarget) return;
          await handleStoreCapturedPhoto({
            blob,
            slotCode: cameraTarget.slotCode,
            slotLabel: cameraTarget.slotLabel,
            stage: cameraTarget.stage,
            source,
            targetVisitId: cameraTarget.targetVisitId,
            targetContainerNo: cameraTarget.targetContainerNo,
            isStackPhoto: cameraTarget.isStackPhoto,
          });
          if (guidedTotal > 0) advanceGuided();
          else setCameraTarget(null);
        }}
      />
    </div>
  );

  if (!isDesktopFrame) {
    return (
      <div className="h-[100dvh] w-full overflow-hidden bg-[#F4EFE6]">
        {phoneContent}
      </div>
    );
  }

  return (
    <div className="min-h-[100dvh] bg-[#F4EFE6]">
      {/* Desktop (>=1024px, non-mobile browser): exact Remix phone frame + QR launch panel */}
      <div className="mx-auto grid max-w-6xl grid-cols-12 items-start gap-6 p-6">
        <div className="col-span-5 flex justify-center">
          <div className="flex h-[740px] w-[385px] flex-col overflow-hidden rounded-[40px] border-[10px] border-[#0A1628] bg-[#0A1628] shadow-2xl">
            <div className="flex h-5 shrink-0 items-center justify-center bg-[#0A1628]">
              <div className="h-3 w-20 rounded-full bg-slate-800" />
            </div>
            <div className="flex-1 overflow-hidden rounded-b-[28px]">{phoneContent}</div>
          </div>
        </div>

        <div className="col-span-7 space-y-4">
          <div className="space-y-4 rounded-xl border border-[#E2DBD0] bg-white p-6">
            <div className="flex items-center justify-between gap-3">
              <h1 className="font-display text-2xl font-bold text-[#0A1628]">
                Surveyor Gate Phone App
              </h1>
              {!surveyorOnly && (
                <Link
                  href="/dashboard"
                  className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold hover:border-[#E88B2A]"
                >
                  ← Back to Desk
                </Link>
              )}
            </div>
            <p className="text-sm text-slate-600">
              Built for surveyors standing at the Gate Survey Bay and Empty Handler operators across the yard. Works one-handed with real rear-camera watermarked capture (zero GPS), yard-grid location pickers, offline queue sync, and a 6-digit passkey lock.
            </p>

            <div className="flex flex-wrap items-center gap-4 rounded-xl border border-slate-200 bg-slate-50 p-4">
              {qrDataUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={qrDataUrl}
                  alt="Scan to open surveyor app on phone"
                  className="h-28 w-28 rounded-lg border border-slate-200 bg-white p-1"
                />
              ) : (
                <div className="h-28 w-28 animate-pulse rounded-lg bg-white" />
              )}
              <div className="space-y-1.5 text-xs">
                <div className="font-bold text-[#0A1628]">Scan to open on phone</div>
                <div className="max-w-xs break-all font-mono-code text-[11px] text-slate-500">
                  {mobileUrl || '/surveyor'}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (mobileUrl) {
                      void navigator.clipboard?.writeText(mobileUrl).catch(() => {});
                      showToast('ok', 'Mobile URL copied to clipboard.');
                    }
                  }}
                  className="font-semibold text-[#B5630F] hover:underline"
                >
                  Copy Mobile URL
                </button>
              </div>
            </div>

            <div className="space-y-1.5 rounded-xl border border-[#E2DBD0] bg-[#F9F7F3] p-4 text-xs text-slate-700">
              <div className="font-semibold text-[#0A1628]">6-Digit Passkey Login</div>
              <p>
                Surveyors sign in once with their depot email &amp; password (redirects straight to{' '}
                <code className="font-mono-code">/surveyor</code>), then unlock quickly using their
                personal <strong>6-digit passkey</strong>.
                {!surveyorOnly && (
                  <>
                    {' '}
                    Assign or reset passkeys in{' '}
                    <Link href="/settings?tab=roles" className="font-semibold text-[#B5630F] underline">
                      Settings → Users &amp; Roles
                    </Link>
                    .
                  </>
                )}
              </p>
            </div>

            <div className="flex flex-wrap gap-2 pt-1">
              {!surveyorOnly && (
                <Link
                  href="/gate-in"
                  className="rounded-lg bg-[#0A1628] px-4 py-2 text-xs font-semibold text-white"
                >
                  Open Gate-In Desk (See Live Sync) →
                </Link>
              )}
              {surveyorOnly && (
                <>
                  <Link
                    href="/gate-in"
                    className="rounded-lg bg-[#E88B2A] px-4 py-2 text-xs font-semibold text-[#0A1628]"
                  >
                    Full Gate-In Flow →
                  </Link>
                  <button
                    type="button"
                    onClick={() => {
                      setRemarks('');
                      setScreen('gate-out');
                    }}
                    className="rounded-lg bg-[#0A1628] px-4 py-2 text-xs font-semibold text-white"
                  >
                    Full Gate-Out Flow →
                  </button>
                  <Link
                    href="/map"
                    className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold hover:border-[#E88B2A]"
                  >
                    Open Yard Map
                  </Link>
                </>
              )}
              <button
                type="button"
                onClick={() => {
                  setPinMsg(null);
                  setPinInput('');
                  setScreen('pin');
                }}
                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold hover:border-[#E88B2A]"
              >
                {surveyorOnly ? 'Lock with 6-Digit Passkey' : 'Test 6-Digit Passkey Screen'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
