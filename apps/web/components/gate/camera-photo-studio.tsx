'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Eye,
  Plus,
  RotateCw,
  SkipForward,
  Trash2,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { formatIstDateTime } from '@/lib/domain/dates';
import { getNextExtraPhotoSlot, isExtraPhotoSlot, MAX_EXTRA_PHOTOS } from '@/lib/domain/photo-angles';

export interface GatePhotoSlotSpec {
  code: string;
  label: string;
  hint: string;
  sort: number;
  required_look: boolean;
}

export interface CapturedGatePhoto {
  photoId: string;
  slotCode: string;
  slotLabel: string;
  url: string;
  bytes: number;
  sha256: string;
  takenAt: string;
  source: 'desk_webcam' | 'phone' | 'file';
  isExtraDamage?: boolean;
  note?: string;
}

export const ROOF_SKIP_REASONS = [
  'Safe roof access ladder unavailable in lane',
  'Top-mounted in upper tier (visual clear from gantry)',
  'Heavy rain / wet roof safety hold',
  'Reefer canopy bay clearance check only',
] as const;

function isRoofSlot(spec: GatePhotoSlotSpec): boolean {
  const c = spec.code.toLowerCase();
  const l = spec.label.toLowerCase();
  return c.includes('roof') || l.includes('roof');
}

/** Typed React SVG angle-specific outline guides matching Remix AI Studio (no dangerouslySetInnerHTML). */
export const AngleOutlineGuide: React.FC<{ angleLabel: string; className?: string }> = ({
  angleLabel,
  className = 'h-24 w-44 opacity-90',
}) => {
  const lower = angleLabel.toLowerCase();

  if (lower.includes('front') || lower.includes('nose')) {
    return (
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 180 110" className={className} aria-hidden="true">
        <rect x="40" y="16" width="100" height="78" rx="4" fill="none" stroke="#E88B2A" strokeWidth="2.2" strokeDasharray="5 3" />
        <rect x="48" y="24" width="84" height="62" fill="none" stroke="#E88B2A" strokeWidth="1.2" opacity="0.6" />
        {[58, 72, 86, 100, 114].map((x) => (
          <line key={x} x1={x} y1="26" x2={x} y2="84" stroke="#E88B2A" strokeWidth="1.2" opacity="0.45" />
        ))}
        <rect x="64" y="34" width="52" height="14" rx="2" fill="rgba(232,139,42,0.16)" stroke="#E88B2A" strokeWidth="1" />
        <text x="90" y="44" textAnchor="middle" fontFamily="monospace" fontSize="7.5" fontWeight="700" fill="#B5630F">
          NOSE ID
        </text>
      </svg>
    );
  }

  if (lower.includes('seal') || lower.includes('closed')) {
    return (
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 180 110" className={className} aria-hidden="true">
        <rect x="68" y="14" width="44" height="82" fill="none" stroke="#E88B2A" strokeWidth="2" />
        <line x1="90" y1="14" x2="90" y2="96" stroke="#E88B2A" strokeWidth="3" />
        <circle cx="90" cy="56" r="14" fill="rgba(232,139,42,0.16)" stroke="#E88B2A" strokeWidth="2" strokeDasharray="3 2" />
        <path d="M90 56 L112 72" stroke="#E88B2A" strokeWidth="1.8" />
        <text x="90" y="106" textAnchor="middle" fontFamily="sans-serif" fontSize="8" fontWeight="700" fill="#B5630F">
          GASKET &amp; SEAL
        </text>
      </svg>
    );
  }

  if (lower.includes('open') || lower.includes('interior')) {
    return (
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 180 110" className={className} aria-hidden="true">
        <polygon points="18,16 44,24 44,86 18,94" fill="rgba(232,139,42,0.12)" stroke="#E88B2A" strokeWidth="2" />
        <polygon points="162,16 136,24 136,86 162,94" fill="rgba(232,139,42,0.12)" stroke="#E88B2A" strokeWidth="2" />
        <rect x="44" y="24" width="92" height="62" fill="none" stroke="#E88B2A" strokeWidth="2" strokeDasharray="4 3" />
        <line x1="62" y1="34" x2="118" y2="34" stroke="#E88B2A" strokeWidth="1.2" opacity="0.5" />
        <line x1="62" y1="76" x2="118" y2="76" stroke="#E88B2A" strokeWidth="1.2" opacity="0.5" />
      </svg>
    );
  }

  if (lower.includes('rear') || lower.includes('back') || lower.includes('door')) {
    return (
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 180 110" className={className} aria-hidden="true">
        <rect x="40" y="16" width="100" height="78" rx="3" fill="none" stroke="#E88B2A" strokeWidth="2.2" />
        <line x1="90" y1="16" x2="90" y2="94" stroke="#E88B2A" strokeWidth="2" />
        {[58, 74, 106, 122].map((x) => (
          <line key={x} x1={x} y1="22" x2={x} y2="88" stroke="#E88B2A" strokeWidth="1.8" strokeDasharray="4 2" />
        ))}
        <rect x="46" y="64" width="22" height="14" fill="rgba(232,139,42,0.2)" stroke="#E88B2A" strokeWidth="1" />
      </svg>
    );
  }

  if (lower.includes('left')) {
    return (
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 180 110" className={className} aria-hidden="true">
        <polygon points="20,26 156,18 156,88 20,82" fill="none" stroke="#E88B2A" strokeWidth="2.2" strokeDasharray="5 3" />
        {[34, 48, 62, 76, 90, 104, 118, 132, 144].map((x) => (
          <line key={x} x1={x} y1="25" x2={x} y2="83" stroke="#E88B2A" strokeWidth="1.2" opacity="0.5" />
        ))}
        <path d="M36 96 L18 96 M24 91 L18 96 L24 101" stroke="#E88B2A" strokeWidth="1.8" fill="none" />
        <text x="88" y="100" textAnchor="middle" fontFamily="sans-serif" fontSize="8" fontWeight="700" fill="#B5630F">
          LEFT WALL
        </text>
      </svg>
    );
  }

  if (lower.includes('right')) {
    return (
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 180 110" className={className} aria-hidden="true">
        <polygon points="24,18 160,26 160,82 24,88" fill="none" stroke="#E88B2A" strokeWidth="2.2" strokeDasharray="5 3" />
        {[36, 50, 64, 78, 92, 106, 120, 134, 146].map((x) => (
          <line key={x} x1={x} y1="25" x2={x} y2="83" stroke="#E88B2A" strokeWidth="1.2" opacity="0.5" />
        ))}
        <path d="M144 96 L162 96 M156 91 L162 96 L156 101" stroke="#E88B2A" strokeWidth="1.8" fill="none" />
        <text x="90" y="100" textAnchor="middle" fontFamily="sans-serif" fontSize="8" fontWeight="700" fill="#B5630F">
          RIGHT WALL
        </text>
      </svg>
    );
  }

  if (lower.includes('roof')) {
    return (
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 180 110" className={className} aria-hidden="true">
        <rect x="22" y="24" width="136" height="58" rx="3" fill="none" stroke="#E88B2A" strokeWidth="2.2" strokeDasharray="5 3" />
        {[34, 48, 62, 76, 90, 104, 118, 132, 146].map((x) => (
          <rect key={x} x={x} y="29" width="6" height="48" fill="rgba(232,139,42,0.18)" />
        ))}
        <text x="90" y="98" textAnchor="middle" fontFamily="sans-serif" fontSize="8" fontWeight="700" fill="#B5630F">
          TOP ROOF RIBS
        </text>
      </svg>
    );
  }

  // Floor / underside / fallback
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 180 110" className={className} aria-hidden="true">
      <polygon points="48,22 132,22 160,90 20,90" fill="rgba(232,139,42,0.12)" stroke="#E88B2A" strokeWidth="2.2" />
      <line x1="90" y1="22" x2="90" y2="90" stroke="#E88B2A" strokeWidth="1.5" strokeDasharray="4 2" />
      <line x1="69" y1="22" x2="55" y2="90" stroke="#E88B2A" strokeWidth="1.2" opacity="0.6" />
      <line x1="111" y1="22" x2="125" y2="90" stroke="#E88B2A" strokeWidth="1.2" opacity="0.6" />
      <line x1="36" y1="52" x2="144" y2="52" stroke="#E88B2A" strokeWidth="1.2" opacity="0.6" />
      <text x="90" y="103" textAnchor="middle" fontFamily="sans-serif" fontSize="8" fontWeight="700" fill="#B5630F">
        PLYWOOD PLANKS
      </text>
    </svg>
  );
};

interface LiveCameraModalProps {
  open: boolean;
  angleLabel: string;
  containerNo: string;
  guidedStepLabel?: string;
  onSkipAngle?: () => void;
  onClose: () => void;
  onCapturedBlob: (blob: Blob, source: 'desk_webcam' | 'file') => Promise<void>;
}

export const LiveCameraModal: React.FC<LiveCameraModalProps> = ({
  open,
  angleLabel,
  containerNo,
  guidedStepLabel,
  onSkipAngle,
  onClose,
  onCapturedBlob,
}) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileFallbackRef = useRef<HTMLInputElement>(null);
  const [camUnavailable, setCamUnavailable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [snappedPreview, setSnappedPreview] = useState<{
    blob: Blob;
    previewUrl: string;
    sizeBytes: number;
  } | null>(null);

  const clearPreview = () => {
    setSnappedPreview((prev) => {
      if (prev) URL.revokeObjectURL(prev.previewUrl);
      return null;
    });
  };

  useEffect(() => {
    if (!open) {
      clearPreview();
      setCamUnavailable(false);
      return;
    }

    let cancelled = false;
    clearPreview();
    setCamUnavailable(false);

    const start = async () => {
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        setCamUnavailable(true);
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
      } catch {
        if (!cancelled) setCamUnavailable(true);
      }
    };

    void start();
    return () => {
      cancelled = true;
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
      clearPreview();
    };
  }, [open]);

  if (!open) return null;

  const snapFromVideo = async () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return;
    setBusy(true);
    try {
      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(video, 0, 0);
      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('Could not capture frame'))),
          'image/jpeg',
          0.92
        );
      });
      const previewUrl = URL.createObjectURL(blob);
      setSnappedPreview((prev) => {
        if (prev) URL.revokeObjectURL(prev.previewUrl);
        return { blob, previewUrl, sizeBytes: blob.size };
      });
    } finally {
      setBusy(false);
    }
  };

  const handleUseSnapped = async () => {
    if (!snappedPreview) return;
    setBusy(true);
    try {
      const { blob } = snappedPreview;
      clearPreview();
      await onCapturedBlob(blob, 'desk_webcam');
    } finally {
      setBusy(false);
    }
  };

  const handleFileChosen = async (file?: File | null) => {
    if (!file) return;
    setBusy(true);
    try {
      clearPreview();
      await onCapturedBlob(file, 'file');
    } finally {
      setBusy(false);
      if (fileFallbackRef.current) fileFallbackRef.current.value = '';
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4">
      <div className="w-full max-w-lg overflow-hidden rounded-xl border border-[#E3E5E9] bg-white shadow-xl dark:border-slate-700 dark:bg-slate-900">
        <div className="flex items-center justify-between bg-[#0A1628] px-4 py-3 text-white">
          <div className="min-w-0">
            <div className="text-xs font-semibold text-[#E88B2A]">
              {guidedStepLabel ? `Guided Capture · ${guidedStepLabel}` : 'Gate Camera'}
            </div>
            <div className="truncate text-sm font-bold">
              {containerNo} · {angleLabel}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 hover:bg-white/10"
            title="Close camera"
            aria-label="Close camera"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-3 p-4">
          {snappedPreview ? (
            <div className="space-y-3">
              <div className="relative aspect-video overflow-hidden rounded-xl border border-emerald-500/60 bg-slate-950">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={snappedPreview.previewUrl} alt={angleLabel} className="h-full w-full object-contain" />
              </div>
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={clearPreview}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#E3E5E9] bg-white px-3.5 py-2 text-xs font-semibold dark:border-slate-700 dark:bg-slate-900"
                >
                  <RotateCw className="h-3.5 w-3.5" /> Retake
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleUseSnapped()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#E88B2A] px-4 py-2 text-xs font-semibold text-[#0A1628] disabled:opacity-50"
                >
                  <Check className="h-3.5 w-3.5" />
                  {busy ? 'Saving…' : `Use photo (${Math.round(snappedPreview.sizeBytes / 1024)} KB)`}
                </button>
              </div>
            </div>
          ) : camUnavailable ? (
            <div className="space-y-3 rounded-xl border border-[#E3E5E9] bg-slate-50 p-5 text-center dark:border-slate-700 dark:bg-slate-800/60">
              <div className="flex justify-center">
                <AngleOutlineGuide angleLabel={angleLabel} className="h-24 w-40 opacity-85" />
              </div>
              <div className="text-xs text-slate-600 dark:text-slate-300">
                Live camera is unavailable or permission was denied. Choose a photo file for{' '}
                <strong>{angleLabel}</strong> from your device.
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => fileFallbackRef.current?.click()}
                className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#E88B2A] py-2.5 text-xs font-semibold text-[#0A1628] disabled:opacity-50"
              >
                <Upload className="h-4 w-4" /> Choose Photo File
              </button>
            </div>
          ) : (
            <div className="relative flex aspect-video items-center justify-center overflow-hidden rounded-xl bg-slate-950">
              <video ref={videoRef} playsInline muted className="h-full w-full object-cover" />
              <div className="pointer-events-none absolute inset-6 flex items-center justify-center opacity-75">
                <AngleOutlineGuide angleLabel={angleLabel} className="h-full w-full max-w-[260px]" />
              </div>
            </div>
          )}

          <input
            ref={fileFallbackRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={(e) => void handleFileChosen(e.target.files?.[0])}
          />

          {!snappedPreview && (
            <div className="flex items-center justify-between gap-2 pt-1">
              <button
                type="button"
                disabled={busy}
                onClick={() => fileFallbackRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E3E5E9] bg-white px-3 py-2 text-xs font-semibold dark:border-slate-700 dark:bg-slate-900"
              >
                <Upload className="h-3.5 w-3.5" /> Upload file
              </button>

              {!camUnavailable && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void snapFromVideo()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#E88B2A] px-4 py-2.5 text-xs font-semibold text-[#0A1628] hover:bg-[#d67d20] disabled:opacity-50"
                  title="Snap photo"
                >
                  <Camera className="h-4 w-4" /> Snap
                </button>
              )}

              <div className="flex items-center gap-1.5">
                {onSkipAngle && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={onSkipAngle}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#E3E5E9] px-3 py-2 text-xs font-semibold dark:border-slate-700"
                  >
                    <SkipForward className="h-3.5 w-3.5" /> Skip
                  </button>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-lg px-3 py-2 text-xs font-medium text-slate-500 hover:text-slate-900 dark:hover:text-white"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export const PhotoLightboxModal: React.FC<{
  photos: CapturedGatePhoto[];
  index: number | null;
  onClose: () => void;
  onIndexChange: (idx: number) => void;
}> = ({ photos, index, onClose, onIndexChange }) => {
  const [zoomed, setZoomed] = useState(false);

  useEffect(() => {
    setZoomed(false);
  }, [index]);

  useEffect(() => {
    if (index === null || photos.length === 0) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowLeft') onIndexChange((index - 1 + photos.length) % photos.length);
      if (e.key === 'ArrowRight') onIndexChange((index + 1) % photos.length);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [index, photos.length, onClose, onIndexChange]);

  const active = index !== null ? photos[index] : undefined;
  if (index === null || !active) return null;

  return (
    <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-black/90 p-4">
      <div className="mb-3 flex w-full max-w-4xl items-center justify-between gap-2 text-white">
        <div className="min-w-0 text-xs">
          <div className="truncate text-sm font-semibold">
            {active.slotLabel} {active.isExtraDamage ? '· Extra Damage' : '· Gate-In'}
          </div>
          <div className="truncate text-slate-300">
            {formatIstDateTime(active.takenAt)} IST · {Math.round(active.bytes / 1024)} KB
            {active.note ? ` · Note: ${active.note}` : ''}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={() => setZoomed((z) => !z)}
            className="inline-flex items-center gap-1 rounded-lg bg-white/15 px-2.5 py-1.5 text-xs font-medium hover:bg-white/25"
          >
            {zoomed ? <ZoomOut className="h-3.5 w-3.5" /> : <ZoomIn className="h-3.5 w-3.5" />}
            {zoomed ? '1×' : '2× Zoom'}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-white/15 p-2 hover:bg-white/25"
            aria-label="Close lightbox"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="relative flex w-full max-w-4xl flex-1 items-center justify-center overflow-auto">
        {photos.length > 1 && (
          <button
            type="button"
            onClick={() => onIndexChange((index - 1 + photos.length) % photos.length)}
            className="absolute left-2 z-10 rounded-full bg-black/60 p-2.5 text-white hover:bg-black/80"
            aria-label="Previous photo"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
        )}

        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={active.url}
          alt={active.slotLabel}
          onClick={() => setZoomed((z) => !z)}
          className={`rounded-xl border border-white/15 transition-transform duration-200 ${
            zoomed ? 'scale-150 cursor-zoom-out' : 'max-h-[75vh] w-auto cursor-zoom-in object-contain'
          }`}
        />

        {photos.length > 1 && (
          <button
            type="button"
            onClick={() => onIndexChange((index + 1) % photos.length)}
            className="absolute right-2 z-10 rounded-full bg-black/60 p-2.5 text-white hover:bg-black/80"
            aria-label="Next photo"
          >
            <ChevronRight className="h-5 w-5" />
          </button>
        )}
      </div>

      <div className="mt-2 font-mono-code text-xs tabular-nums text-slate-400">
        Photo {index + 1} of {photos.length}
      </div>
    </div>
  );
};

interface ActiveCameraTarget {
  slotCode: string;
  slotLabel: string;
  isExtraDamage?: boolean;
  note?: string;
}

export interface CameraPhotoStudioProps {
  containerNo: string;
  photoSlots: GatePhotoSlotSpec[];
  photos: CapturedGatePhoto[];
  roofSkipReason: string;
  onRoofSkipReasonChange: (reason: string) => void;
  onCapturePhoto: (input: {
    blob: Blob;
    slotCode: string;
    slotLabel: string;
    source: 'desk_webcam' | 'phone' | 'file';
    isExtraDamage?: boolean;
    note?: string;
  }) => Promise<void>;
  onDeletePhoto: (photo: CapturedGatePhoto) => Promise<void>;
  errorMsg?: string | null;
}

export const CameraPhotoStudio: React.FC<CameraPhotoStudioProps> = ({
  containerNo,
  photoSlots,
  photos,
  roofSkipReason,
  onRoofSkipReasonChange,
  onCapturePhoto,
  onDeletePhoto,
  errorMsg,
}) => {
  const [activeTarget, setActiveTarget] = useState<ActiveCameraTarget | null>(null);
  const [guidedQueue, setGuidedQueue] = useState<ActiveCameraTarget[]>([]);
  const [guidedTotal, setGuidedTotal] = useState(0);
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);

  const [extraMode, setExtraMode] = useState<'none' | 'capture' | 'upload'>('none');
  const [extraPoint, setExtraPoint] = useState('General Panel');
  const [extraNote, setExtraNote] = useState('');
  const extraFileRef = useRef<HTMLInputElement>(null);

  const standardPhotos = photos.filter((p) => !p.isExtraDamage && !isExtraPhotoSlot(p.slotCode));
  const extraPhotos = photos.filter((p) => Boolean(p.isExtraDamage) || isExtraPhotoSlot(p.slotCode));
  const totalSlots = photoSlots.length;

  const findPhotoForSlot = (spec: GatePhotoSlotSpec) =>
    standardPhotos.find((p) => p.slotCode === spec.code);

  const doneCount = photoSlots.filter((spec) => {
    if (findPhotoForSlot(spec)) return true;
    if (isRoofSlot(spec) && roofSkipReason) return true;
    return false;
  }).length;
  const remainingCount = Math.max(0, totalSlots - doneCount);

  const isTouchDevice = () =>
    typeof window !== 'undefined' &&
    (window.matchMedia?.('(pointer: coarse)')?.matches || window.innerWidth < 768);

  const startCaptureAll = () => {
    if (photoSlots.length === 0) return;
    const missing = photoSlots
      .filter((spec) => !findPhotoForSlot(spec) && !(isRoofSlot(spec) && roofSkipReason))
      .map((spec) => ({ slotCode: spec.code, slotLabel: spec.label }));
    const queue =
      missing.length > 0
        ? missing
        : photoSlots.map((spec) => ({ slotCode: spec.code, slotLabel: spec.label }));

    const first = queue[0];
    if (!first) return;
    setGuidedTotal(queue.length);
    setGuidedQueue(queue.slice(1));
    setActiveTarget(first);
  };

  const advanceGuided = () => {
    const next = guidedQueue[0];
    if (next) {
      setActiveTarget(next);
      setGuidedQueue(guidedQueue.slice(1));
    } else {
      setActiveTarget(null);
      setGuidedTotal(0);
    }
  };

  const guidedStepLabel =
    guidedTotal > 0 ? `${guidedTotal - guidedQueue.length} of ${guidedTotal}` : undefined;

  const progressPct = totalSlots > 0 ? Math.round((doneCount / totalSlots) * 100) : 0;

  return (
    <div className="space-y-4 text-xs">
      {/* CFS Pro Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold text-[#0A1628] dark:text-white">
            4. Gate-In Photos
          </h2>
          <p className="text-[12px] text-slate-500">
            Auto-compressed (&lt;400 KB) with timestamp &amp; gate watermark (no GPS) · Saved to device first
          </p>
        </div>
        <button
          type="button"
          disabled={photoSlots.length === 0}
          onClick={startCaptureAll}
          title="Capture all missing angles in one guided camera session"
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#E88B2A] px-3.5 py-2 font-semibold text-[#0A1628] hover:bg-[#d67d20] disabled:opacity-50"
        >
          <Camera className="h-3.5 w-3.5" />
          Capture All Photos
        </button>
      </div>

      {/* Progress Bar */}
      <div className="space-y-1.5 rounded-xl border border-[#E3E5E9] bg-slate-50 p-3 dark:border-slate-700 dark:bg-slate-800/60">
        <div className="flex items-center justify-between text-[13px] font-medium">
          <span>
            <strong className="font-mono-code tabular-nums">{doneCount}</strong> of {totalSlots} photos captured
          </span>
          <span
            className={`font-mono-code font-semibold ${
              totalSlots > 0 && remainingCount === 0
                ? 'text-emerald-600'
                : 'text-[#B5630F] dark:text-[#E88B2A]'
            }`}
          >
            {totalSlots === 0
              ? 'No slots configured'
              : remainingCount === 0
                ? 'All complete'
                : `${remainingCount} remaining`}
          </span>
        </div>
        <div className="h-1.5 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
          <div
            className={`h-full transition-all duration-300 ${
              totalSlots > 0 && remainingCount === 0 ? 'bg-emerald-600' : 'bg-[#E88B2A]'
            }`}
            style={{ width: `${progressPct}%` }}
          />
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-2.5 text-xs text-red-700">
          {errorMsg}
        </div>
      )}

      {/* Non-blocking Quick Survey note */}
      {totalSlots > 0 && remainingCount > 0 && (
        <div className="rounded-lg border border-amber-200 bg-amber-50/80 px-3 py-2 text-[12px] text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
          {doneCount} of {totalSlots} photos added — pending photos never block Gate In and can be captured later from the yard.
        </div>
      )}

      {photoSlots.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-slate-500">
          No Gate-In photo slots configured for this depot yet.
        </div>
      ) : (
        /* 2-Column CFS Pro Angle Grid (1 column on phones) */
        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
          {photoSlots.map((spec) => {
            const captured = findPhotoForSlot(spec);
            const roofSkipped = isRoofSlot(spec) && !captured && Boolean(roofSkipReason);
            const uploadInputId = `gate-up-${spec.code}`;
            const captureInputId = `gate-cap-${spec.code}`;

            return (
              <div
                key={spec.code}
                className={`flex flex-col justify-between gap-3 rounded-xl border p-4 transition-colors ${
                  captured
                    ? 'border-emerald-500 bg-emerald-50/20 dark:bg-emerald-950/20'
                    : roofSkipped
                      ? 'border-amber-400 bg-amber-50/40 dark:bg-amber-950/20'
                      : 'border-[#E3E5E9] bg-white dark:border-slate-700 dark:bg-slate-900'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate text-[13px] font-semibold text-[#0A1628] dark:text-white">
                      {spec.label}
                    </div>
                    <div className="truncate text-[12px] text-slate-500">{spec.hint}</div>
                  </div>
                  {spec.required_look && (
                    <span className="shrink-0 text-[12px] font-semibold text-[#E88B2A]">
                      Required <span className="text-red-600">*</span>
                    </span>
                  )}
                </div>

                {captured ? (
                  <div className="space-y-2">
                    <div className="relative overflow-hidden rounded-lg border border-emerald-200 bg-slate-100 dark:border-emerald-800">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={captured.url}
                        alt={spec.label}
                        onClick={() => {
                          const lbIdx = photos.findIndex((p) => p.photoId === captured.photoId);
                          if (lbIdx >= 0) setLightboxIdx(lbIdx);
                        }}
                        className="h-[140px] w-full cursor-pointer object-cover"
                      />
                      <span className="absolute left-2 top-2 inline-flex items-center gap-1 rounded bg-emerald-600 px-2 py-0.5 text-[11px] font-semibold text-white">
                        <Check className="h-3 w-3" /> {formatIstDateTime(captured.takenAt)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono-code text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                        {Math.round(captured.bytes / 1024)} KB
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            const lbIdx = photos.findIndex((p) => p.photoId === captured.photoId);
                            if (lbIdx >= 0) setLightboxIdx(lbIdx);
                          }}
                          className="inline-flex items-center gap-1 rounded border border-[#E3E5E9] bg-white px-2 py-1 text-[11px] font-medium hover:border-[#E88B2A] dark:border-slate-700 dark:bg-slate-900"
                          title="View full photo"
                        >
                          <Eye className="h-3 w-3" /> View
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setGuidedQueue([]);
                            setGuidedTotal(0);
                            setActiveTarget({ slotCode: spec.code, slotLabel: spec.label });
                          }}
                          className="inline-flex items-center gap-1 rounded border border-[#E3E5E9] bg-white px-2 py-1 text-[11px] font-medium hover:border-[#E88B2A] dark:border-slate-700 dark:bg-slate-900"
                          title="Retake photo"
                        >
                          <RotateCw className="h-3 w-3" /> Retake
                        </button>
                        <button
                          type="button"
                          onClick={() => void onDeletePhoto(captured)}
                          className="rounded border border-[#E3E5E9] bg-white p-1.5 text-red-600 hover:bg-red-50 dark:border-slate-700 dark:bg-slate-900"
                          title="Delete photo"
                          aria-label={`Delete ${spec.label} photo`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                ) : roofSkipped ? (
                  <div className="flex h-[140px] flex-col items-center justify-center space-y-1.5 rounded-lg border border-dashed border-amber-300 bg-amber-50/40 p-3 text-center dark:bg-amber-950/20">
                    <div className="text-xs font-semibold text-amber-800 dark:text-amber-300">
                      Roof Skipped
                    </div>
                    <div className="line-clamp-2 text-[11px] text-slate-600 dark:text-slate-300">
                      {roofSkipReason}
                    </div>
                    <button
                      type="button"
                      onClick={() => onRoofSkipReasonChange('')}
                      className="text-[11px] text-slate-600 underline hover:text-[#0A1628]"
                    >
                      Clear skip reason
                    </button>
                  </div>
                ) : (
                  <>
                    <div
                      onClick={() => {
                        if (isTouchDevice()) {
                          document.getElementById(captureInputId)?.click();
                        } else {
                          setGuidedQueue([]);
                          setGuidedTotal(0);
                          setActiveTarget({ slotCode: spec.code, slotLabel: spec.label });
                        }
                      }}
                      className="flex h-[120px] cursor-pointer items-center justify-center rounded-xl border-2 border-dashed border-[#E88B2A]/45 bg-amber-50/25 transition-colors hover:border-[#E88B2A] dark:bg-slate-800/40"
                      title={`Click to capture ${spec.label}`}
                    >
                      <AngleOutlineGuide angleLabel={spec.label} />
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          if (isTouchDevice()) {
                            document.getElementById(captureInputId)?.click();
                          } else {
                            setGuidedQueue([]);
                            setGuidedTotal(0);
                            setActiveTarget({ slotCode: spec.code, slotLabel: spec.label });
                          }
                        }}
                        title={`Capture ${spec.label} with camera`}
                        className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg bg-[#E88B2A] px-3 py-2 text-xs font-semibold text-[#0A1628] hover:bg-[#d67d20]"
                      >
                        <Camera className="h-3.5 w-3.5" /> Capture photo
                      </button>
                      <label
                        htmlFor={uploadInputId}
                        title={`Upload ${spec.label} from device`}
                        className="inline-flex min-h-[40px] cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-[#E3E5E9] bg-white px-3 py-2 text-xs font-semibold text-[#0A1628] hover:border-[#E88B2A] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                      >
                        <Upload className="h-3.5 w-3.5" /> Upload file
                      </label>
                      <input
                        id={uploadInputId}
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) {
                            void onCapturePhoto({
                              blob: f,
                              slotCode: spec.code,
                              slotLabel: spec.label,
                              source: 'file',
                            });
                          }
                          e.target.value = '';
                        }}
                      />
                      <input
                        id={captureInputId}
                        type="file"
                        accept="image/*"
                        capture="environment"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) {
                            void onCapturePhoto({
                              blob: f,
                              slotCode: spec.code,
                              slotLabel: spec.label,
                              source: 'phone',
                            });
                          }
                          e.target.value = '';
                        }}
                      />
                    </div>
                  </>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Skip Roof Photo Reason */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E3E5E9] p-3 dark:border-slate-700">
        <div>
          <div className="text-xs font-semibold">Skip Roof Photo Reason</div>
          <div className="text-[11px] text-slate-500">
            Optional safety note when ladder or gantry access is unavailable
          </div>
        </div>
        <select
          value={roofSkipReason}
          onChange={(e) => onRoofSkipReasonChange(e.target.value)}
          aria-label="Skip Roof Photo Reason"
          className="rounded-lg border border-[#E3E5E9] bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
        >
          <option value="">Not skipped (capture roof)</option>
          {ROOF_SKIP_REASONS.map((r) => (
            <option key={r} value={r}>
              {r}
            </option>
          ))}
        </select>
      </div>

      {/* Extra Photos (up to 10 max per Gate-In) */}
      <div className="space-y-3 rounded-xl border border-[#E3E5E9] p-4 dark:border-slate-700">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="font-semibold">
              Extra Photos ({extraPhotos.length} / {MAX_EXTRA_PHOTOS} max)
            </div>
            <div className="text-[11px] text-slate-500">
              Add up to {MAX_EXTRA_PHOTOS} additional photos (damage close-ups, seals, interior details, etc.)
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={extraPhotos.length >= MAX_EXTRA_PHOTOS}
              onClick={() => setExtraMode('upload')}
              className="inline-flex items-center gap-1 rounded-lg border border-[#E3E5E9] bg-white px-2.5 py-1.5 font-semibold hover:border-[#E88B2A] disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900"
            >
              <Upload className="h-3.5 w-3.5" /> Upload Extra
            </button>
            <button
              type="button"
              disabled={extraPhotos.length >= MAX_EXTRA_PHOTOS}
              onClick={() => setExtraMode('capture')}
              className="inline-flex items-center gap-1 rounded-lg bg-[#E88B2A] px-2.5 py-1.5 font-semibold text-[#0A1628] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" /> Capture Extra
            </button>
          </div>
        </div>

        {extraPhotos.length >= MAX_EXTRA_PHOTOS && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] font-medium text-amber-800 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
            Maximum {MAX_EXTRA_PHOTOS} extra photos reached. Delete one to add another.
          </div>
        )}

        {extraMode !== 'none' && (
          <div className="grid grid-cols-1 items-end gap-2 rounded-lg border border-[#E3E5E9] bg-slate-50 p-3 dark:border-slate-700 dark:bg-slate-800/70 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-[11px] text-slate-500">Label / Damage Point</label>
              <input
                value={extraPoint}
                onChange={(e) => setExtraPoint(e.target.value)}
                placeholder="e.g. Left Side Dent / Seal"
                className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 dark:border-slate-600 dark:bg-slate-900"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-slate-500">Short Note</label>
              <input
                value={extraNote}
                onChange={(e) => setExtraNote(e.target.value)}
                placeholder="e.g. 30cm dent crease"
                className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 dark:border-slate-600 dark:bg-slate-900"
              />
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  if (extraMode === 'upload') {
                    extraFileRef.current?.click();
                  } else {
                    const nextSlot = getNextExtraPhotoSlot(extraPhotos.map((p) => p.slotCode));
                    if (!nextSlot) {
                      setExtraMode('none');
                      return;
                    }
                    setGuidedQueue([]);
                    setGuidedTotal(0);
                    setActiveTarget({
                      slotCode: nextSlot.code,
                      slotLabel: extraPoint.trim() ? `${nextSlot.label}: ${extraPoint.trim()}` : nextSlot.label,
                      isExtraDamage: true,
                      note: extraNote.trim() || undefined,
                    });
                  }
                }}
                className="flex-1 rounded bg-[#E88B2A] px-3 py-1.5 font-semibold text-[#0A1628]"
              >
                {extraMode === 'upload' ? 'Choose Image(s)' : 'Open Camera'}
              </button>
              <button
                type="button"
                onClick={() => setExtraMode('none')}
                className="rounded border border-slate-300 bg-white px-2.5 py-1.5 dark:border-slate-600 dark:bg-slate-900"
              >
                Cancel
              </button>
              <input
                ref={extraFileRef}
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                onChange={(e) => {
                  const files = Array.from(e.target.files ?? []);
                  if (files.length > 0) {
                    const used = extraPhotos.map((p) => p.slotCode);
                    const remaining = Math.max(0, MAX_EXTRA_PHOTOS - used.length);
                    files.slice(0, remaining).forEach((f) => {
                      const nextSlot = getNextExtraPhotoSlot(used);
                      if (!nextSlot) return;
                      used.push(nextSlot.code);
                      void onCapturePhoto({
                        blob: f,
                        slotCode: nextSlot.code,
                        slotLabel: extraPoint.trim()
                          ? `${nextSlot.label}: ${extraPoint.trim()}`
                          : nextSlot.label,
                        source: 'file',
                        isExtraDamage: true,
                        note: extraNote.trim() || undefined,
                      });
                    });
                    setExtraMode('none');
                    setExtraNote('');
                  }
                  e.target.value = '';
                }}
              />
            </div>
          </div>
        )}

        {extraPhotos.length > 0 && (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {extraPhotos.map((ph) => (
              <div key={ph.photoId} className="overflow-hidden rounded-lg border border-red-300 dark:border-red-800">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={ph.url}
                  alt={ph.slotLabel}
                  onClick={() => {
                    const idx = photos.findIndex((p) => p.photoId === ph.photoId);
                    if (idx >= 0) setLightboxIdx(idx);
                  }}
                  className="h-28 w-full cursor-pointer object-cover"
                />
                <div className="flex items-center justify-between gap-1 bg-red-50/40 p-2 dark:bg-red-950/30">
                  <div className="min-w-0">
                    <div className="truncate text-[11px] font-semibold">{ph.slotLabel}</div>
                    {ph.note && <div className="truncate text-[10px] text-slate-500">{ph.note}</div>}
                  </div>
                  <button
                    type="button"
                    onClick={() => void onDeletePhoto(ph)}
                    className="p-1 text-red-600"
                    title="Delete extra photo"
                    aria-label={`Delete ${ph.slotLabel}`}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Live Camera Modal (supports single slot & Capture All Photos guided flow) */}
      <LiveCameraModal
        open={Boolean(activeTarget)}
        angleLabel={activeTarget?.slotLabel ?? ''}
        containerNo={containerNo.toUpperCase()}
        guidedStepLabel={guidedStepLabel}
        onSkipAngle={guidedTotal > 0 ? advanceGuided : undefined}
        onClose={() => {
          setActiveTarget(null);
          setGuidedQueue([]);
          setGuidedTotal(0);
        }}
        onCapturedBlob={async (blob, source) => {
          if (!activeTarget) return;
          await onCapturePhoto({
            blob,
            slotCode: activeTarget.slotCode,
            slotLabel: activeTarget.slotLabel,
            source,
            isExtraDamage: activeTarget.isExtraDamage,
            note: activeTarget.note,
          });
          if (activeTarget.isExtraDamage) {
            setExtraMode('none');
            setExtraNote('');
          }
          advanceGuided();
        }}
      />

      {/* Fullscreen Photo Lightbox */}
      <PhotoLightboxModal
        photos={photos}
        index={lightboxIdx}
        onClose={() => setLightboxIdx(null)}
        onIndexChange={setLightboxIdx}
      />
    </div>
  );
};
