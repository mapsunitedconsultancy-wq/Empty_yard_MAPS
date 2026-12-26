'use client';

import { useMemo } from 'react';
import { CheckCircle2, Layers } from 'lucide-react';
import type { SelectedYardSlot } from '@/components/gate/mini-yard-slot-picker';
import type { SlotStackRow, YardBlockRow } from '@/lib/data/types';
import { canPlaceAtSlotTier, suggestBestSlots } from '@/lib/domain/yard';

export interface YardBlockPickerProps {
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

interface BlockOption {
  block: YardBlockRow;
  sizeOk: boolean;
  displaySizeFt: number;
  freeTiers: number;
  totalCapacity: number;
  bestSlot: SelectedYardSlot | null;
  isRecommended: boolean;
}

export function YardBlockPicker({
  blocks,
  slots,
  sizeFt,
  lineName,
  grade,
  sendTo,
  visitId,
  value,
  onChange,
}: YardBlockPickerProps) {
  const recommendedBlockCode = useMemo(() => {
    const res = suggestBestSlots(slots, {
      sizeFt,
      lineName,
      grade,
      sendTo,
      visitId,
    });
    return res.preferredBlockCode;
  }, [slots, sizeFt, lineName, grade, sendTo, visitId]);

  const blockOptions = useMemo<BlockOption[]>(() => {
    const sorted = [...blocks].sort((a, b) => a.code.localeCompare(b.code));
    return sorted.map((block) => {
      const bSlots = slots.filter((s) => s.block_code === block.code);
      const sizeOk =
        block.size_ft === sizeFt ||
        (sizeFt === 45 && block.size_ft === 40) ||
        bSlots.some((s) => s.size_ft === sizeFt || (sizeFt === 45 && s.size_ft === 40));

      let totalCapacity = 0;
      let freeTiers = 0;
      let fallbackBest: SelectedYardSlot | null = null;

      for (const s of bSlots) {
        const occupiedTiers = s.tiers
          .filter((t) => !visitId || t.visit_id !== visitId)
          .map((t) => t.tier);
        const reservedTiers = s.reserved_tiers
          .filter((r) => !visitId || r.visit_id !== visitId)
          .map((r) => r.tier);
        const maxT = s.max_tiers || 5;
        totalCapacity += maxT;

        if (!sizeOk || s.blocked_reason) continue;
        if (s.size_ft !== sizeFt && !(sizeFt === 45 && s.size_ft === 40)) continue;

        const used = occupiedTiers.length + reservedTiers.length;
        const availInSlot = Math.max(0, maxT - used);
        freeTiers += availInSlot;

        if (!fallbackBest && availInSlot > 0) {
          const nextTier = occupiedTiers.length === 0 ? 1 : Math.max(...occupiedTiers) + 1;
          const check = canPlaceAtSlotTier(
            {
              slotCode: s.code,
              sizeFt: s.size_ft as 20 | 40 | 45,
              maxTiers: maxT,
              blockedReason: s.blocked_reason,
              occupiedTiers,
              reservedTiers,
            },
            nextTier,
            sizeFt
          );
          if (check.ok) {
            fallbackBest = {
              slotId: s.slot_id,
              slotCode: s.code,
              blockCode: block.code,
              bay: s.bay_no,
              row: s.row_no,
              tier: nextTier,
            };
          }
        }
      }

      let bestSlot: SelectedYardSlot | null = null;
      if (sizeOk) {
        const suggested = suggestBestSlots(bSlots, {
          sizeFt,
          lineName,
          grade,
          sendTo,
          visitId,
        }).primary;
        bestSlot = suggested
          ? {
              slotId: suggested.slotId,
              slotCode: suggested.slotCode,
              blockCode: suggested.blockCode,
              bay: suggested.bay,
              row: suggested.row,
              tier: suggested.tier,
            }
          : fallbackBest;
      }

      return {
        block,
        sizeOk,
        displaySizeFt: block.size_ft || bSlots[0]?.size_ft || sizeFt,
        freeTiers,
        totalCapacity,
        bestSlot,
        isRecommended: block.code === recommendedBlockCode && Boolean(bestSlot),
      };
    });
  }, [blocks, slots, sizeFt, lineName, grade, sendTo, visitId, recommendedBlockCode]);

  const recommended = useMemo(
    () => blockOptions.find((o) => o.isRecommended) ?? null,
    [blockOptions]
  );

  const selectedCode = value?.blockCode ?? null;

  return (
    <div className="space-y-3">
      {recommended && recommended.bestSlot && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E88B2A]/60 bg-amber-50/80 px-3.5 py-2.5 dark:bg-amber-950/30">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-bold text-[#B5630F] dark:text-[#E88B2A]">
                Recommended: Block {recommended.block.code}
              </span>
              <span className="font-mono-code rounded bg-white/80 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700 dark:bg-slate-900 dark:text-slate-200">
                {recommended.displaySizeFt}&apos; · {recommended.freeTiers} free
              </span>
            </div>
            <div className="mt-0.5 text-[11px] text-amber-900/80 dark:text-amber-200/80">
              {recommended.block.name && recommended.block.name !== recommended.block.code
                ? `${recommended.block.name} · `
                : ''}
              Auto-assigns next valid position inside the block on save.
            </div>
          </div>
          <button
            type="button"
            onClick={() => onChange(recommended.bestSlot!)}
            className="shrink-0 touch-manipulation rounded-lg bg-[#E88B2A] px-3 py-2 text-xs font-bold text-[#0A1628] shadow-xs hover:bg-[#d67d20]"
          >
            {selectedCode === recommended.block.code
              ? `Block ${recommended.block.code} Selected`
              : `Use Block ${recommended.block.code}`}
          </button>
        </div>
      )}

      {blockOptions.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[#E2DBD0] bg-[#FAF8F4] p-6 text-center text-xs text-slate-500 dark:border-slate-700 dark:bg-slate-900/50">
          No yard blocks available for this depot layout yet.
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4">
          {blockOptions.map((opt) => {
            const disabled = !opt.sizeOk || !opt.bestSlot || opt.freeTiers <= 0;
            const selected = selectedCode === opt.block.code;
            return (
              <button
                key={opt.block.id}
                type="button"
                disabled={disabled}
                onClick={() => {
                  if (opt.bestSlot) onChange(opt.bestSlot);
                }}
                className={`flex min-h-[68px] touch-manipulation flex-col items-start justify-between rounded-xl border p-3 text-left transition ${
                  selected
                    ? 'border-[#0A1628] bg-[#0A1628] text-white ring-2 ring-[#E88B2A] dark:border-[#E88B2A]'
                    : opt.isRecommended
                      ? 'border-[#E88B2A] bg-amber-50/50 text-[#0A1628] hover:bg-amber-50 dark:bg-amber-950/20 dark:text-slate-100'
                      : disabled
                        ? 'cursor-not-allowed border-slate-200 bg-slate-50 text-slate-400 opacity-60 dark:border-slate-800 dark:bg-slate-900/40'
                        : 'border-[#E2DBD0] bg-white text-[#0A1628] hover:border-[#E88B2A] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100'
                }`}
              >
                <div className="flex w-full items-center justify-between gap-1.5">
                  <span className="inline-flex items-center gap-1.5 text-sm font-bold">
                    <Layers
                      className={`h-3.5 w-3.5 ${
                        selected ? 'text-[#E88B2A]' : disabled ? 'text-slate-400' : 'text-[#E88B2A]'
                      }`}
                    />
                    Block {opt.block.code}
                  </span>
                  <span
                    className={`font-mono-code rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                      selected
                        ? 'bg-white/15 text-amber-300'
                        : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                    }`}
                  >
                    {opt.displaySizeFt}&apos;
                  </span>
                </div>

                <div className="mt-2 flex w-full items-center justify-between gap-1 text-[11px]">
                  <span
                    className={`font-mono-code font-medium ${
                      selected
                        ? 'text-emerald-300'
                        : !opt.sizeOk
                          ? 'text-slate-400'
                          : opt.freeTiers <= 0
                            ? 'text-red-500'
                            : 'text-emerald-700 dark:text-emerald-400'
                    }`}
                  >
                    {!opt.sizeOk
                      ? 'Wrong size'
                      : opt.freeTiers <= 0
                        ? 'Full'
                        : `${opt.freeTiers} free`}
                  </span>
                  {selected && (
                    <span className="inline-flex items-center gap-1 text-[10px] font-bold text-[#E88B2A]">
                      <CheckCircle2 className="h-3.5 w-3.5" /> Selected
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      )}

      {selectedCode && (
        <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50/80 px-3 py-2 text-xs font-medium text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/35 dark:text-emerald-200">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
          <span>
            Selected <strong>Block {selectedCode}</strong> — an available position inside this block will be assigned automatically on save.
          </span>
        </div>
      )}
    </div>
  );
}
