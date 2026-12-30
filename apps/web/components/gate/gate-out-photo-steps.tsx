'use client';

import { useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  CloudUpload,
  Columns2,
  Loader2,
  Plus,
  SlidersHorizontal,
  Upload,
} from 'lucide-react';
import {
  FIXED_PHOTO_ANGLES,
  getNextExtraPhotoSlot,
  isExtraPhotoSlot,
  MAX_EXTRA_PHOTOS,
  normalizePhotoAngle,
} from '@/lib/domain/photo-angles';

export interface RemoteVisitPhoto {
  id?: string;
  slot_code: string;
  stage?: string | null;
  signed_url?: string | null;
  taken_at?: string | null;
}

export interface LocalGateOutPhoto {
  photoId: string;
  slotCode: string;
  slotLabel: string;
  url: string;
  bytes: number;
  synced?: boolean;
}

export function isGateOutPhotoStage(stage?: string | null): boolean {
  const s = String(stage ?? '').trim().toUpperCase();
  return s === 'GATE_OUT' || s === 'OUT';
}

export function pickGateInAndOutPhotos(
  remotePhotos: RemoteVisitPhoto[],
  localOutPhotos: Record<string, LocalGateOutPhoto>
) {
  return FIXED_PHOTO_ANGLES.map((ang) => {
    const inRemote =
      remotePhotos.find(
        (p) =>
          normalizePhotoAngle(String(p.slot_code)) === ang.code &&
          !isGateOutPhotoStage(p.stage) &&
          Boolean(p.signed_url)
      ) ??
      remotePhotos.find(
        (p) =>
          normalizePhotoAngle(String(p.slot_code)) === ang.code &&
          !isGateOutPhotoStage(p.stage)
      ) ??
      null;

    const outRemote =
      remotePhotos.find(
        (p) =>
          normalizePhotoAngle(String(p.slot_code)) === ang.code &&
          isGateOutPhotoStage(p.stage) &&
          Boolean(p.signed_url)
      ) ?? null;

    const localEntry = Object.values(localOutPhotos).find(
      (lp) => normalizePhotoAngle(lp.slotCode) === ang.code
    );

    return {
      code: ang.code,
      label: ang.label,
      inUrl: inRemote?.signed_url ?? null,
      outUrl: localEntry?.url ?? outRemote?.signed_url ?? null,
      outRemoteSynced: Boolean(outRemote?.signed_url),
      localEntry: localEntry ?? null,
    };
  });
}

interface GateOutPhotoCaptureGridProps {
  remotePhotos: RemoteVisitPhoto[];
  localOutPhotos: Record<string, LocalGateOutPhoto>;
  syncing?: boolean;
  compact?: boolean;
  onStartGuided: () => void;
  onOpenCamera: (angle: { code: string; label: string }) => void;
  onPickFile: (angle: { code: string; label: string }, file: File) => void;
  onSyncNow?: () => void;
}

export function GateOutPhotoCaptureGrid({
  remotePhotos,
  localOutPhotos,
  syncing = false,
  compact = false,
  onStartGuided,
  onOpenCamera,
  onPickFile,
  onSyncNow,
}: GateOutPhotoCaptureGridProps) {
  const fileRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const extraFileRef = useRef<HTMLInputElement | null>(null);
  const pairs = pickGateInAndOutPhotos(remotePhotos, localOutPhotos);
  const capturedCount = pairs.filter((p) => Boolean(p.outUrl)).length;
  const syncedCount = pairs.filter((p) => p.outRemoteSynced).length;

  // Collect Gate-Out extra photos (extra_1..extra_10 / legacy damage_extra_*) from remote + local
  const extraMap = new Map<
    string,
    { code: string; label: string; url: string; synced: boolean }
  >();
  for (const rp of remotePhotos) {
    if (!isGateOutPhotoStage(rp.stage) || !isExtraPhotoSlot(rp.slot_code)) continue;
    const key = rp.slot_code.trim().toLowerCase();
    const numMatch = key.match(/(\d+)$/);
    extraMap.set(key, {
      code: key,
      label: numMatch ? `Extra Photo #${numMatch[1]}` : rp.slot_code,
      url: rp.signed_url ?? '',
      synced: Boolean(rp.signed_url),
    });
  }
  for (const lp of Object.values(localOutPhotos)) {
    if (!isExtraPhotoSlot(lp.slotCode)) continue;
    const key = lp.slotCode.trim().toLowerCase();
    const prev = extraMap.get(key);
    extraMap.set(key, {
      code: key,
      label: lp.slotLabel || prev?.label || lp.slotCode,
      url: lp.url,
      synced: prev?.synced ?? false,
    });
  }
  const extraPhotos = Array.from(extraMap.values()).sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
  const extraFull = extraPhotos.length >= MAX_EXTRA_PHOTOS;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E2DBD0] bg-[#F9F7F3] p-3 dark:border-slate-700 dark:bg-slate-800/60">
        <div>
          <div className="text-xs font-bold text-[#0A1628] dark:text-white">
            Gate-Out Photos: {capturedCount} / {FIXED_PHOTO_ANGLES.length} captured
          </div>
          <div className="text-[11px] text-slate-500">
            {syncedCount === FIXED_PHOTO_ANGLES.length
              ? 'All 8 Gate-Out photos synced to Desk'
              : `${syncedCount} / ${FIXED_PHOTO_ANGLES.length} synced on Desk (auto-uploads live, watermarked, no GPS)`}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={onStartGuided}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#E88B2A] px-3 text-xs font-semibold text-[#0A1628] hover:bg-[#d97d1e]"
          >
            <Camera className="h-3.5 w-3.5" />
            {capturedCount === 0
              ? 'Capture All 8'
              : capturedCount < FIXED_PHOTO_ANGLES.length
                ? `Capture Missing (${FIXED_PHOTO_ANGLES.length - capturedCount})`
                : 'Retake All 8'}
          </button>
          {onSyncNow && (
            <button
              type="button"
              disabled={syncing || capturedCount === 0}
              onClick={onSyncNow}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:border-[#E88B2A] disabled:opacity-50 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200"
            >
              {syncing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#E88B2A]" />
              ) : (
                <CloudUpload className="h-3.5 w-3.5 text-[#2C7A72]" />
              )}
              {syncing ? 'Syncing…' : 'Sync to Desk'}
            </button>
          )}
        </div>
      </div>

      <div className={`grid grid-cols-2 gap-2.5 ${compact ? 'sm:grid-cols-2' : 'sm:grid-cols-4'}`}>
        {pairs.map((slot) => {
          const hasOut = Boolean(slot.outUrl);
          return (
            <div
              key={slot.code}
              className={`overflow-hidden rounded-xl border bg-white dark:bg-slate-900 ${
                slot.outRemoteSynced
                  ? 'border-emerald-300 dark:border-emerald-800'
                  : hasOut
                    ? 'border-[#E88B2A]'
                    : 'border-slate-200 dark:border-slate-700'
              }`}
            >
              <button
                type="button"
                onClick={() => onOpenCamera({ code: slot.code, label: slot.label })}
                className="relative flex h-24 w-full items-center justify-center overflow-hidden bg-slate-100 dark:bg-slate-800"
              >
                {slot.outUrl ? (
                  <>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={slot.outUrl}
                      alt={`Gate-Out ${slot.label}`}
                      className="h-full w-full object-cover"
                    />
                    <span
                      className={`absolute top-1.5 right-1.5 inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[9px] font-bold text-white ${
                        slot.outRemoteSynced ? 'bg-emerald-600/95' : 'bg-amber-600/95'
                      }`}
                    >
                      {slot.outRemoteSynced ? (
                        <>
                          <CheckCircle2 className="h-2.5 w-2.5" /> On Desk
                        </>
                      ) : (
                        'Syncing'
                      )}
                    </span>
                  </>
                ) : (
                  <div className="flex flex-col items-center gap-1 text-slate-400">
                    <Camera className="h-5 w-5" />
                    <span className="text-[10px] font-medium">Tap to shoot</span>
                  </div>
                )}
              </button>

              <div className="space-y-1.5 p-2">
                <div className="flex items-center justify-between gap-1">
                  <span className="truncate text-[10px] font-bold text-[#0A1628] dark:text-slate-100">
                    {slot.label}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-1">
                  <button
                    type="button"
                    onClick={() => onOpenCamera({ code: slot.code, label: slot.label })}
                    className="inline-flex h-7 items-center justify-center gap-1 rounded border border-slate-300 bg-white text-[10px] font-semibold hover:border-[#E88B2A] dark:border-slate-700 dark:bg-slate-800"
                  >
                    <Camera className="h-3 w-3" /> {hasOut ? 'Retake' : 'Cam'}
                  </button>
                  <button
                    type="button"
                    onClick={() => fileRefs.current[slot.code]?.click()}
                    className="inline-flex h-7 items-center justify-center gap-1 rounded border border-slate-300 bg-white text-[10px] font-semibold hover:border-[#E88B2A] dark:border-slate-700 dark:bg-slate-800"
                  >
                    <Upload className="h-3 w-3" /> File
                  </button>
                  <input
                    ref={(el) => {
                      fileRefs.current[slot.code] = el;
                    }}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) onPickFile({ code: slot.code, label: slot.label }, f);
                      e.target.value = '';
                    }}
                  />
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {capturedCount < FIXED_PHOTO_ANGLES.length && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
          {FIXED_PHOTO_ANGLES.length - capturedCount} Gate-Out angle(s) still pending. You can still
          proceed to Release &amp; Invoice and add missing angles anytime.
        </div>
      )}

      {/* Extra Gate-Out Photos (up to 10 max) */}
      <div className="space-y-2.5 rounded-xl border border-[#E2DBD0] bg-white p-3 dark:border-slate-700 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-xs font-bold text-[#0A1628] dark:text-white">
              Extra Gate-Out Photos ({extraPhotos.length} / {MAX_EXTRA_PHOTOS} max)
            </div>
            <div className="text-[11px] text-slate-500">
              Optional close-ups (seals, damages, floor, doors) — synced live to Desk
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={extraFull}
              onClick={() => extraFileRef.current?.click()}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 text-[11px] font-semibold hover:border-[#E88B2A] disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-600 dark:bg-slate-800"
            >
              <Upload className="h-3.5 w-3.5" /> Upload Extra
            </button>
            <button
              type="button"
              disabled={extraFull}
              onClick={() => {
                const next = getNextExtraPhotoSlot(extraPhotos.map((p) => p.code));
                if (next) onOpenCamera({ code: next.code, label: next.label });
              }}
              className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#E88B2A] px-2.5 text-[11px] font-semibold text-[#0A1628] hover:bg-[#d97d1e] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" /> Capture Extra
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
                  const used = extraPhotos.map((p) => p.code);
                  const remaining = Math.max(0, MAX_EXTRA_PHOTOS - used.length);
                  files.slice(0, remaining).forEach((f) => {
                    const next = getNextExtraPhotoSlot(used);
                    if (!next) return;
                    used.push(next.code);
                    onPickFile({ code: next.code, label: next.label }, f);
                  });
                }
                e.target.value = '';
              }}
            />
          </div>
        </div>

        {extraFull && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1 text-[11px] font-medium text-amber-800 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
            Maximum {MAX_EXTRA_PHOTOS} extra Gate-Out photos reached.
          </div>
        )}

        {extraPhotos.length > 0 && (
          <div className={`grid grid-cols-2 gap-2 ${compact ? 'sm:grid-cols-2' : 'sm:grid-cols-5'}`}>
            {extraPhotos.map((ph) => (
              <div
                key={ph.code}
                className={`overflow-hidden rounded-lg border bg-white dark:bg-slate-900 ${
                  ph.synced ? 'border-emerald-300 dark:border-emerald-800' : 'border-[#E88B2A]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => onOpenCamera({ code: ph.code, label: ph.label })}
                  className="relative flex h-20 w-full items-center justify-center overflow-hidden bg-slate-100 dark:bg-slate-800"
                >
                  {ph.url ? (
                    /* eslint-disable-next-line @next/next/no-img-element */
                    <img src={ph.url} alt={ph.label} className="h-full w-full object-cover" />
                  ) : (
                    <Camera className="h-4 w-4 text-slate-400" />
                  )}
                  <span
                    className={`absolute top-1 right-1 rounded px-1 py-0.5 text-[8px] font-bold text-white ${
                      ph.synced ? 'bg-emerald-600/95' : 'bg-amber-600/95'
                    }`}
                  >
                    {ph.synced ? 'On Desk' : 'Syncing'}
                  </span>
                </button>
                <div className="flex items-center justify-between gap-1 px-2 py-1 text-[10px]">
                  <span className="truncate font-semibold">{ph.label}</span>
                  <button
                    type="button"
                    onClick={() => onOpenCamera({ code: ph.code, label: ph.label })}
                    className="shrink-0 font-semibold text-[#E88B2A]"
                  >
                    Retake
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

interface GateOutEightAngleCompareProps {
  remotePhotos: RemoteVisitPhoto[];
  localOutPhotos: Record<string, LocalGateOutPhoto>;
  compact?: boolean;
  onLightbox?: (item: { url: string; label: string }) => void;
}

export function GateOutEightAngleCompare({
  remotePhotos,
  localOutPhotos,
  compact = false,
  onLightbox,
}: GateOutEightAngleCompareProps) {
  const [mode, setMode] = useState<'side-by-side' | 'swipe'>('side-by-side');
  const [swipePct, setSwipePct] = useState(50);

  const pairs = pickGateInAndOutPhotos(remotePhotos, localOutPhotos);
  const bothCount = pairs.filter((p) => p.inUrl && p.outUrl).length;
  const inCount = pairs.filter((p) => Boolean(p.inUrl)).length;
  const outCount = pairs.filter((p) => Boolean(p.outUrl)).length;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E2DBD0] bg-[#F9F7F3] px-3 py-2 text-[11px] dark:border-slate-700 dark:bg-slate-800/60">
        <div className="font-medium text-slate-700 dark:text-slate-200">
          Gate-In: <strong>{inCount}/8</strong> · Gate-Out: <strong>{outCount}/8</strong> · Paired:{' '}
          <strong className={bothCount === 8 ? 'text-emerald-700' : 'text-amber-700'}>
            {bothCount}/8
          </strong>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-slate-300 bg-white p-0.5 dark:border-slate-600 dark:bg-slate-900">
            <button
              type="button"
              onClick={() => setMode('side-by-side')}
              className={`inline-flex items-center gap-1 rounded px-2 py-1 text-[10px] font-semibold ${
                mode === 'side-by-side'
                  ? 'bg-[#0A1628] text-white'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <Columns2 className="h-3 w-3" /> Side-by-Side
            </button>
            <button
              type="button"
              onClick={() => setMode('swipe')}
              className={`inline-flex items-center gap-1 rounded px-2 py-1 text-[10px] font-semibold ${
                mode === 'swipe'
                  ? 'bg-[#0A1628] text-white'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <SlidersHorizontal className="h-3 w-3" /> Swipe
            </button>
          </div>
          {mode === 'swipe' && (
            <div className="flex items-center gap-1.5">
              <input
                type="range"
                min={0}
                max={100}
                value={swipePct}
                onChange={(e) => setSwipePct(Number(e.target.value))}
                className="w-24 accent-[#E88B2A]"
                aria-label="Swipe between Gate-In and Gate-Out photos"
              />
              <span className="font-mono-code tabular-nums">{swipePct}% Out</span>
            </div>
          )}
        </div>
      </div>

      <div
        className={`grid gap-3 ${
          compact ? 'grid-cols-1' : mode === 'side-by-side' ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-2 sm:grid-cols-4'
        }`}
      >
        {pairs.map((ang) => {
          const badge =
            ang.inUrl && ang.outUrl
              ? { text: 'In + Out', cls: 'text-emerald-700 bg-emerald-50 border-emerald-200' }
              : ang.outUrl
                ? { text: 'Out only', cls: 'text-amber-700 bg-amber-50 border-amber-200' }
                : ang.inUrl
                  ? { text: 'In only', cls: 'text-slate-600 bg-slate-100 border-slate-200' }
                  : { text: 'Pending', cls: 'text-slate-400 bg-slate-50 border-slate-200' };

          return (
            <div
              key={ang.code}
              className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900"
            >
              <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50 px-2.5 py-1.5 text-[10px] dark:border-slate-800 dark:bg-slate-800">
                <span className="truncate font-bold text-[#0A1628] dark:text-slate-100">
                  {ang.label}
                </span>
                <span className={`shrink-0 rounded border px-1.5 py-0.5 font-semibold ${badge.cls}`}>
                  {badge.text}
                </span>
              </div>

              {mode === 'side-by-side' ? (
                <div className="grid grid-cols-2 gap-1 bg-slate-100 p-1 dark:bg-slate-800/60">
                  <button
                    type="button"
                    disabled={!ang.inUrl}
                    onClick={() =>
                      ang.inUrl && onLightbox?.({ url: ang.inUrl, label: `Gate-In · ${ang.label}` })
                    }
                    className="relative flex h-28 w-full items-center justify-center overflow-hidden rounded-lg bg-slate-200/70 disabled:cursor-default dark:bg-slate-900"
                  >
                    {ang.inUrl ? (
                      <>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={ang.inUrl}
                          alt={`Gate-In ${ang.label}`}
                          className="h-full w-full object-cover"
                        />
                        <span className="absolute bottom-1 left-1 rounded bg-[#0A1628]/80 px-1.5 py-0.5 text-[9px] font-bold text-white">
                          IN
                        </span>
                      </>
                    ) : (
                      <span className="px-2 text-center text-[10px] text-slate-400">No Gate-In</span>
                    )}
                  </button>

                  <button
                    type="button"
                    disabled={!ang.outUrl}
                    onClick={() =>
                      ang.outUrl &&
                      onLightbox?.({ url: ang.outUrl, label: `Gate-Out · ${ang.label}` })
                    }
                    className="relative flex h-28 w-full items-center justify-center overflow-hidden rounded-lg bg-slate-200/70 disabled:cursor-default dark:bg-slate-900"
                  >
                    {ang.outUrl ? (
                      <>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={ang.outUrl}
                          alt={`Gate-Out ${ang.label}`}
                          className="h-full w-full object-cover"
                        />
                        <span className="absolute bottom-1 left-1 rounded bg-[#E88B2A] px-1.5 py-0.5 text-[9px] font-bold text-[#0A1628]">
                          OUT
                        </span>
                      </>
                    ) : (
                      <span className="px-2 text-center text-[10px] text-slate-400">No Gate-Out</span>
                    )}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={!ang.outUrl && !ang.inUrl}
                  onClick={() => {
                    const url = ang.outUrl ?? ang.inUrl;
                    if (url) onLightbox?.({ url, label: `${ang.label} (In vs Out)` });
                  }}
                  className="relative flex h-28 w-full items-center justify-center overflow-hidden bg-slate-100 disabled:cursor-default dark:bg-slate-800"
                >
                  {ang.inUrl ? (
                    <>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={ang.inUrl}
                        alt={`In ${ang.label}`}
                        className="absolute inset-0 h-full w-full object-cover"
                      />
                      {ang.outUrl && (
                        <div
                          className="absolute inset-0 overflow-hidden border-r-2 border-[#E88B2A]"
                          style={{ width: `${swipePct}%` }}
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={ang.outUrl}
                            alt={`Out ${ang.label}`}
                            className="h-full w-full object-cover"
                          />
                        </div>
                      )}
                    </>
                  ) : ang.outUrl ? (
                    /* eslint-disable-next-line @next/next/no-img-element */
                    <img
                      src={ang.outUrl}
                      alt={`Out ${ang.label}`}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <span className="px-2 text-center text-[10px] text-slate-400">Not captured</span>
                  )}
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
