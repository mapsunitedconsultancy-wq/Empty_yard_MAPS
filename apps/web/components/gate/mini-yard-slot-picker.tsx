'use client';

import { useMemo, useState } from 'react';
import { AlertCircle, CheckCircle2, Sparkles } from 'lucide-react';
import { LocationChip } from '@/components/ui/location-chip';
import type { SlotStackRow, YardBlockRow } from '@/lib/data/types';
import { getSlotFillColor } from '@/lib/domain/map-colors';
import { canPlaceAtSlotTier, suggestBestSlots } from '@/lib/domain/yard';

export interface SelectedYardSlot {
  slotId: string;
  slotCode: string;
  blockCode: string;
  bay: number;
  row: number;
  tier: number;
}

interface MiniYardSlotPickerProps {
  blocks: YardBlockRow[];
  slots: SlotStackRow[];
  sizeFt: 20 | 40 | 45;
  lineName?: string | null;
  grade?: string | null;
  sendTo?: 'stack' | 'wash' | 'estimate' | 'pti';
  visitId?: string | null;
  containerNo?: string;
  value: SelectedYardSlot | null;
  onChange: (next: SelectedYardSlot) => void;
}

export function MiniYardSlotPicker({
  blocks,
  slots,
  sizeFt,
  lineName,
  grade,
  sendTo,
  visitId,
  containerNo,
  value,
  onChange,
}: MiniYardSlotPickerProps) {
  const [hoveredInfo, setHoveredInfo] = useState('');

  const sortedBlocks = useMemo(
    () => [...blocks].sort((a, b) => a.code.localeCompare(b.code)),
    [blocks]
  );

  const suggestions = useMemo(
    () =>
      suggestBestSlots(slots, {
        sizeFt,
        lineName,
        grade,
        sendTo,
        visitId,
      }),
    [slots, sizeFt, lineName, grade, sendTo, visitId]
  );

  const activeBlockCode =
    value?.blockCode ||
    suggestions.preferredBlockCode ||
    sortedBlocks.find((b) => b.size_ft === sizeFt || (sizeFt === 45 && b.size_ft === 40))?.code ||
    sortedBlocks[0]?.code ||
    '';

  const activeBlock = useMemo(
    () => sortedBlocks.find((b) => b.code === activeBlockCode) ?? sortedBlocks[0] ?? null,
    [sortedBlocks, activeBlockCode]
  );

  const blockSlots = useMemo(
    () =>
      slots
        .filter((s) => s.block_code === activeBlockCode)
        .sort((a, b) => a.bay_no - b.bay_no || a.row_no - b.row_no),
    [slots, activeBlockCode]
  );

  const slotChecks = useMemo(() => {
    const map = new Map<
      string,
      { ok: boolean; nextTier: number; reason: string; usedCount: number }
    >();
    for (const s of blockSlots) {
      const occupiedTiers = s.tiers
        .filter((t) => !visitId || t.visit_id !== visitId)
        .map((t) => t.tier);
      const reservedTiers = s.reserved_tiers
        .filter((r) => !visitId || r.visit_id !== visitId)
        .map((r) => r.tier);
      const nextTier = occupiedTiers.length === 0 ? 1 : Math.max(...occupiedTiers) + 1;
      const check = canPlaceAtSlotTier(
        {
          slotCode: s.code,
          sizeFt: s.size_ft as 20 | 40 | 45,
          maxTiers: s.max_tiers,
          blockedReason: s.blocked_reason,
          occupiedTiers,
          reservedTiers,
        },
        nextTier,
        sizeFt
      );
      map.set(s.slot_id, {
        ok: check.ok,
        nextTier,
        reason: check.ok ? 'Free' : check.message,
        usedCount: occupiedTiers.length,
      });
    }
    return map;
  }, [blockSlots, sizeFt, visitId]);

  const selectedSlotRow =
    blockSlots.find((s) => s.slot_id === value?.slotId || s.code === value?.slotCode) ?? null;
  const selectedCheck = selectedSlotRow ? slotChecks.get(selectedSlotRow.slot_id) : undefined;
  const chosenFullId = value ? `${value.slotCode}-${value.tier}` : 'Select slot';

  const bays = activeBlock?.bays_count ?? Math.max(1, ...blockSlots.map((s) => s.bay_no));
  const rows = activeBlock?.rows_count ?? Math.max(1, ...blockSlots.map((s) => s.row_no));
  const maxTiers = activeBlock?.max_tiers ?? Math.max(2, ...blockSlots.map((s) => s.max_tiers));

  const svgPadX = 42;
  const svgPadTop = 44;
  const svgPadBot = 28;
  const cellW = Math.max(46, Math.min(82, Math.floor((600 - svgPadX * 2 - (bays - 1) * 6) / Math.max(1, bays))));
  const cellGapX = 6;
  const cellH = Math.max(30, Math.min(44, Math.floor(230 / Math.max(rows, 2))));
  const cellGapY = 5;
  const gridW = bays * cellW + (bays - 1) * cellGapX;
  const gridH = rows * cellH + (rows - 1) * cellGapY;
  const vbW = Math.max(340, gridW + svgPadX * 2);
  const vbH = gridH + svgPadTop + svgPadBot;

  // Dominant shipping line per bay in the active block
  const bayDominantLine = useMemo(() => {
    const map = new Map<number, string>();
    for (let b = 1; b <= bays; b++) {
      const counts = new Map<string, number>();
      for (const s of blockSlots) {
        if (s.bay_no !== b) continue;
        for (const t of s.tiers) {
          if (t.line) counts.set(t.line, (counts.get(t.line) ?? 0) + 1);
        }
      }
      let topLine = '';
      let topCnt = 0;
      for (const [ln, cnt] of counts.entries()) {
        if (cnt > topCnt) {
          topLine = ln;
          topCnt = cnt;
        }
      }
      if (topLine) map.set(b, topLine);
    }
    return map;
  }, [bays, blockSlots]);

  function handleSelectBlock(blockCode: string) {
    const blockBest = suggestBestSlots(
      slots,
      { sizeFt, lineName, grade, sendTo, visitId },
      blockCode
    ).primary;
    if (blockBest) {
      onChange({
        slotId: blockBest.slotId,
        slotCode: blockBest.slotCode,
        blockCode: blockBest.blockCode,
        bay: blockBest.bay,
        row: blockBest.row,
        tier: blockBest.tier,
      });
    } else {
      const first = slots.find((s) => s.block_code === blockCode);
      if (first) {
        onChange({
          slotId: first.slot_id,
          slotCode: first.code,
          blockCode: first.block_code,
          bay: first.bay_no,
          row: first.row_no,
          tier: 1,
        });
      }
    }
  }

  return (
    <div className="space-y-3 text-xs">
      {/* Suggested Slot + Alternates Amber Card */}
      {suggestions.primary ? (
        <div className="space-y-2 rounded-xl border border-[#E88B2A]/60 bg-amber-50/80 p-3 dark:bg-amber-950/30">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <Sparkles className="h-4 w-4 shrink-0 text-[#E88B2A]" />
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[12px] font-semibold text-[#B5630F] dark:text-[#E88B2A]">
                    Suggested {suggestions.primary.locationId}
                  </span>
                  <LocationChip
                    slotCode={suggestions.primary.slotCode}
                    tier={suggestions.primary.tier}
                    size="sm"
                  />
                </div>
                <div className="truncate text-[11px] text-slate-600 dark:text-slate-300">
                  {suggestions.primary.reason}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() =>
                onChange({
                  slotId: suggestions.primary!.slotId,
                  slotCode: suggestions.primary!.slotCode,
                  blockCode: suggestions.primary!.blockCode,
                  bay: suggestions.primary!.bay,
                  row: suggestions.primary!.row,
                  tier: suggestions.primary!.tier,
                })
              }
              title="Snap to recommended yard slot"
              className="shrink-0 rounded-lg bg-[#E88B2A] px-3 py-1.5 text-[12px] font-semibold text-[#0A1628] hover:opacity-95"
            >
              Use {suggestions.primary.locationId}
            </button>
          </div>

          {suggestions.alternates.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-slate-500">Alternates:</span>
              {suggestions.alternates.map((alt) => {
                const isSel = alt.locationId === chosenFullId;
                return (
                  <button
                    key={alt.locationId}
                    type="button"
                    onClick={() =>
                      onChange({
                        slotId: alt.slotId,
                        slotCode: alt.slotCode,
                        blockCode: alt.blockCode,
                        bay: alt.bay,
                        row: alt.row,
                        tier: alt.tier,
                      })
                    }
                    title={alt.reason}
                    className={`font-mono-code rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors ${
                      isSel
                        ? 'border-[#0A1628] bg-[#0A1628] text-white'
                        : 'border-[#E2DBD0] bg-white hover:border-[#E88B2A] dark:border-slate-700 dark:bg-slate-900'
                    }`}
                  >
                    {alt.locationId}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700">
          No free {sizeFt} ft slots available in the active layout. Free or unblock a slot first.
        </div>
      )}

      {/* Block Switcher Pills (A 20', B 20', ..., F 40', ...) */}
      <div className="flex flex-wrap items-center gap-1.5">
        {sortedBlocks.map((blk) => {
          const isCompatible = sizeFt === blk.size_ft || (sizeFt === 45 && blk.size_ft === 40);
          const isPreferred = suggestions.preferredBlockCode === blk.code;
          const active = activeBlockCode === blk.code;
          return (
            <button
              key={blk.id}
              type="button"
              disabled={!isCompatible}
              onClick={() => handleSelectBlock(blk.code)}
              title={`${blk.name} (${blk.size_ft}')${!isCompatible ? ' — Incompatible size' : ''}`}
              className={`flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                active
                  ? 'border-[#0A1628] bg-[#0A1628] text-white'
                  : isCompatible
                    ? 'border-[#E2DBD0] bg-white text-slate-700 hover:border-[#E88B2A] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
                    : 'cursor-not-allowed border-[#E2DBD0] bg-slate-100 text-slate-400 opacity-45 dark:border-slate-800 dark:bg-slate-800/60'
              }`}
            >
              <span>{blk.code}</span>
              <span className="font-normal opacity-75">{blk.size_ft}&apos;</span>
              {isPreferred && (
                <span className="h-1.5 w-1.5 rounded-full bg-[#E88B2A]" title="Recommended block" />
              )}
            </button>
          );
        })}
      </div>

      {/* Interactive Realtime Block Map SVG */}
      {activeBlock && (
        <div className="space-y-2 rounded-xl border border-[#E2DBD0] bg-white p-2.5 dark:border-slate-700 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
            <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
              {activeBlock.name} ({activeBlock.size_ft} ft) · {bays} bays × {rows} rows × {maxTiers} tiers
              {activeBlock.served_from ? ` · ECH from ${activeBlock.served_from}` : ''}
            </div>
            <div className="flex items-center gap-3 text-[11px] text-slate-500">
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-xs border border-[#E88B2A] bg-[#FEF3C7]" /> Suggested
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-xs border border-slate-300 bg-slate-50" /> Free
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-xs border border-slate-400 bg-slate-300" /> Full / Invalid
              </span>
            </div>
          </div>

          <svg
            viewBox={`0 0 ${vbW} ${vbH}`}
            className="h-auto max-h-[300px] w-full select-none"
            role="img"
            aria-label={`Interactive slot picker map for ${activeBlock.name}`}
          >
            {/* Bay headers */}
            {Array.from({ length: bays }, (_, bIdx) => {
              const bayNum = bIdx + 1;
              const bx = svgPadX + bIdx * (cellW + cellGapX) + cellW / 2;
              const domLine = bayDominantLine.get(bayNum);
              const matchesLine = Boolean(
                domLine && lineName && domLine.toUpperCase() === lineName.trim().toUpperCase()
              );
              return (
                <g key={`bay-${bayNum}`}>
                  {domLine && (
                    <g>
                      <rect
                        x={bx - cellW / 2 + 2}
                        y={8}
                        width={cellW - 4}
                        height={14}
                        rx={3}
                        fill={matchesLine ? '#FEF3C7' : '#F1F5F9'}
                        stroke={matchesLine ? '#E88B2A' : '#CBD5E1'}
                        strokeWidth={0.8}
                      />
                      <text x={bx} y={18} textAnchor="middle" fontSize="9" fontWeight="700" fill="#0A1628">
                        {domLine.slice(0, 6)}
                      </text>
                    </g>
                  )}
                  <text
                    x={bx}
                    y={svgPadTop - 7}
                    textAnchor="middle"
                    fontSize="10"
                    fontWeight="700"
                    fill="#334155"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    B{String(bayNum).padStart(2, '0')}
                  </text>
                  <text
                    x={bx}
                    y={svgPadTop + gridH + 16}
                    textAnchor="middle"
                    fontSize="10"
                    fontWeight="700"
                    fill="#334155"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    B{String(bayNum).padStart(2, '0')}
                  </text>
                </g>
              );
            })}

            {/* Row Labels */}
            {Array.from({ length: rows }, (_, rIdx) => {
              const rowNum = rIdx + 1;
              const ry = svgPadTop + rIdx * (cellH + cellGapY) + cellH / 2 + 3.5;
              const label = `R${String(rowNum).padStart(2, '0')}`;
              return (
                <g key={`row-${rowNum}`}>
                  <text
                    x={svgPadX - 6}
                    y={ry}
                    textAnchor="end"
                    fontSize="9.5"
                    fontWeight="600"
                    fill="#475569"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {label}
                  </text>
                  <text
                    x={svgPadX + gridW + 6}
                    y={ry}
                    textAnchor="start"
                    fontSize="9.5"
                    fontWeight="600"
                    fill="#475569"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {label}
                  </text>
                </g>
              );
            })}

            {/* Slot Cells */}
            {blockSlots.map((sl) => {
              const x = svgPadX + (sl.bay_no - 1) * (cellW + cellGapX);
              const y = svgPadTop + (sl.row_no - 1) * (cellH + cellGapY);
              const check = slotChecks.get(sl.slot_id) ?? {
                ok: false,
                nextTier: 0,
                reason: 'Unavailable',
                usedCount: sl.height,
              };
              const isSuggested = suggestions.primary?.slotId === sl.slot_id;
              const isSelected = selectedSlotRow?.slot_id === sl.slot_id;
              const topTier = [...sl.tiers].sort((a, b) => b.tier - a.tier)[0];

              const fillColor = !check.ok
                ? '#E2E8F0'
                : topTier
                  ? getSlotFillColor(
                      {
                        status: topTier.status,
                        line: topTier.line,
                        grade: topTier.grade,
                        stackHeight: check.usedCount,
                        maxTiers: sl.max_tiers,
                        photoStatus: topTier.photo_status,
                      },
                      'Line'
                    )
                  : isSuggested
                    ? '#FEF3C7'
                    : '#F8FAFC';

              const tipText = check.ok
                ? `${sl.code}-${check.nextTier} · Free (${check.usedCount}/${sl.max_tiers} used)${isSuggested ? ` · Suggested: ${suggestions.primary?.reason}` : ''}`
                : `${sl.code} · ${check.reason}`;

              const barGap = 2;
              const totalBarW = Math.max(12, cellW - 10);
              const singleBarW = Math.max(4, (totalBarW - (sl.max_tiers - 1) * barGap) / sl.max_tiers);

              return (
                <g
                  key={sl.slot_id}
                  onClick={() => {
                    if (!check.ok) {
                      setHoveredInfo(tipText);
                      return;
                    }
                    onChange({
                      slotId: sl.slot_id,
                      slotCode: sl.code,
                      blockCode: sl.block_code,
                      bay: sl.bay_no,
                      row: sl.row_no,
                      tier: check.nextTier,
                    });
                  }}
                  onMouseEnter={() => setHoveredInfo(tipText)}
                  onMouseLeave={() => setHoveredInfo('')}
                  className={check.ok ? 'cursor-pointer' : 'cursor-not-allowed'}
                >
                  <title>{tipText}</title>
                  <rect
                    x={x}
                    y={y}
                    width={cellW}
                    height={cellH}
                    rx={4}
                    fill={fillColor}
                    fillOpacity={!check.ok ? 0.85 : topTier ? 0.24 : 1}
                    stroke={
                      isSelected
                        ? '#0A1628'
                        : isSuggested
                          ? '#E88B2A'
                          : check.ok
                            ? '#CBD5E1'
                            : '#94A3B8'
                    }
                    strokeWidth={isSelected ? 2.2 : isSuggested ? 1.8 : 0.9}
                  />
                  {/* Tier bar indicators */}
                  <g transform={`translate(${x + 5}, ${y + cellH - 6})`}>
                    {Array.from({ length: sl.max_tiers }, (_, ti) => {
                      const tierNum = ti + 1;
                      const isOcc = sl.tiers.some((t) => t.tier === tierNum);
                      return (
                        <rect
                          key={tierNum}
                          x={ti * (singleBarW + barGap)}
                          y={0}
                          width={singleBarW}
                          height={3}
                          rx={1}
                          fill={
                            isOcc
                              ? '#0A1628'
                              : check.ok && tierNum === check.nextTier
                                ? '#E88B2A'
                                : '#CBD5E1'
                          }
                        />
                      );
                    })}
                  </g>
                  <text
                    x={x + cellW / 2}
                    y={y + cellH / 2 - 1}
                    textAnchor="middle"
                    fontSize="10"
                    fontWeight={isSelected || isSuggested ? '700' : '600'}
                    fill={!check.ok ? '#64748B' : '#0A1628'}
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {check.usedCount === 0
                      ? `${String(sl.bay_no).padStart(2, '0')}-${String(sl.row_no).padStart(2, '0')}`
                      : `${check.usedCount}/${sl.max_tiers}`}
                  </text>
                </g>
              );
            })}
          </svg>

          {/* Bottom Status Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 px-2.5 py-1.5 text-[11px] dark:bg-slate-800/70">
            <div className="flex min-w-0 items-center gap-1.5">
              {selectedCheck?.ok === false ? (
                <AlertCircle className="h-3.5 w-3.5 shrink-0 text-red-600" />
              ) : (
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
              )}
              <span className="truncate text-slate-700 dark:text-slate-200">
                {hoveredInfo ||
                  (selectedCheck?.ok
                    ? `Selected ${chosenFullId} · Next free tier T${selectedCheck.nextTier}`
                    : selectedCheck?.reason || `Selected ${chosenFullId}`)}
              </span>
            </div>
            <span className="font-mono-code shrink-0 font-bold text-[#0A1628] dark:text-[#E88B2A]">
              {chosenFullId}
            </span>
          </div>
        </div>
      )}

      {/* Tier Stack Strip */}
      {selectedSlotRow && (
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-2.5 dark:border-slate-700 dark:bg-slate-900">
          <div className="mb-2 text-[11px] font-semibold text-slate-500">
            {selectedSlotRow.max_tiers}-Tier Stack ({selectedSlotRow.code})
          </div>
          <div
            className="grid gap-2"
            style={{ gridTemplateColumns: `repeat(${selectedSlotRow.max_tiers}, minmax(0, 1fr))` }}
          >
            {Array.from({ length: selectedSlotRow.max_tiers }, (_, i) => i + 1).map((tr) => {
              const occ = selectedSlotRow.tiers.find((t) => t.tier === tr);
              const isTarget = value?.slotId === selectedSlotRow.slot_id && value.tier === tr;
              const isValidNext = Boolean(selectedCheck?.ok && tr === selectedCheck.nextTier);
              return (
                <button
                  key={tr}
                  type="button"
                  disabled={!isValidNext}
                  onClick={() =>
                    onChange({
                      slotId: selectedSlotRow.slot_id,
                      slotCode: selectedSlotRow.code,
                      blockCode: selectedSlotRow.block_code,
                      bay: selectedSlotRow.bay_no,
                      row: selectedSlotRow.row_no,
                      tier: tr,
                    })
                  }
                  className={`font-mono-code rounded-lg border p-2 text-center text-[11px] transition-colors ${
                    isTarget
                      ? 'border-[#0A1628] bg-[#E88B2A] font-bold text-[#0A1628]'
                      : occ
                        ? 'cursor-not-allowed border-slate-300 bg-slate-200 text-slate-700 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-300'
                        : isValidNext
                          ? 'border-[#E88B2A]/60 bg-amber-50 text-[#0A1628] hover:bg-amber-100 dark:bg-amber-950/30 dark:text-amber-200'
                          : 'cursor-not-allowed border-dashed border-slate-300 text-slate-400 dark:border-slate-700'
                  }`}
                >
                  <div>
                    Tier {tr} {tr === 1 ? '(Ground)' : tr === selectedSlotRow.max_tiers ? '(Top)' : ''}
                  </div>
                  <div className="mt-0.5 truncate text-[10px]">
                    {isTarget ? containerNo || 'Target' : occ ? occ.container_no : 'Free'}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
