'use client';

import { useMemo, useState, type FormEvent } from 'react';
import { ArrowLeftRight, CheckCircle2 } from 'lucide-react';
import { useDepotSession } from '@/components/providers';
import { ErrorBanner, PageSkeleton } from '@/components/ui/enterprise-states';
import { LocationChip } from '@/components/ui/location-chip';
import { useDailyStock, useSlotStack } from '@/lib/data';
import { formatContainerNo } from '@/lib/domain/iso6346';
import { canPlaceAtSlotTier } from '@/lib/domain/yard';
import { syncSend } from '@/lib/sync';

export default function YardShiftPage() {
  const { activeDepotId } = useDepotSession();
  const stockQuery = useDailyStock(activeDepotId);
  const slotsQuery = useSlotStack(activeDepotId);

  const [selectedVisitId, setSelectedVisitId] = useState('');
  const [targetSlotId, setTargetSlotId] = useState('');
  const [targetTier, setTargetTier] = useState(1);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const stock = useMemo(() => stockQuery.data ?? [], [stockQuery.data]);
  const slots = useMemo(() => slotsQuery.data ?? [], [slotsQuery.data]);

  const selectedVisit = stock.find((r) => r.visit_id === selectedVisitId) ?? null;
  const targetSlot = slots.find((s) => s.slot_id === targetSlotId) ?? null;

  const prediction = useMemo(() => {
    if (!selectedVisit || !targetSlot) return null;
    const sizeFt = (selectedVisit.size_ft ?? 20) as 20 | 40 | 45;
    return canPlaceAtSlotTier(
      {
        slotCode: targetSlot.code,
        sizeFt: targetSlot.size_ft as 20 | 40 | 45,
        maxTiers: targetSlot.max_tiers,
        blockedReason: targetSlot.blocked_reason,
        occupiedTiers: targetSlot.tiers.map((t) => t.tier),
        reservedTiers: targetSlot.reserved_tiers.map((r) => r.tier),
      },
      targetTier,
      sizeFt
    );
  }, [selectedVisit, targetSlot, targetTier]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!activeDepotId || !selectedVisit || !targetSlot) return;
    setMsg(null);
    if (prediction && !prediction.ok) {
      setMsg({ kind: 'err', text: prediction.message });
      return;
    }

    if (selectedVisit.slot_code) {
      const id = await syncSend(
        'yard.move',
        { visit_id: selectedVisit.visit_id, to_slot_id: targetSlot.slot_id, to_tier: targetTier },
        { depotId: activeDepotId }
      );
      setMsg({ kind: 'ok', text: `Move saved on device (${id.slice(0, 8)}...) — syncing.` });
    } else {
      const id = await syncSend(
        'yard.place',
        { visit_id: selectedVisit.visit_id, slot_id: targetSlot.slot_id, tier: targetTier },
        { depotId: activeDepotId }
      );
      setMsg({ kind: 'ok', text: `Placement saved on device (${id.slice(0, 8)}...) — syncing.` });
    }
  }

  if (stockQuery.isLoading || slotsQuery.isLoading) return <PageSkeleton title="Yard Shift" />;
  if (stockQuery.error || slotsQuery.error) {
    return (
      <ErrorBanner
        message="Unable to load stock or slots for yard shifting."
        onRetry={() => {
          void stockQuery.refetch();
          void slotsQuery.refetch();
        }}
      />
    );
  }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-display text-2xl font-bold">Yard Shift &amp; Placement</h1>
        <p className="text-xs text-slate-500">
          Place unplaced containers or shift stacked boxes with live no-floating-tier &amp; size validation
        </p>
      </div>

      <form
        onSubmit={handleSubmit}
        className="space-y-4 rounded-xl border border-[#E2DBD0] bg-white p-5 dark:border-slate-800 dark:bg-slate-900"
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">Container (Open Visit)</label>
            <select
              required
              value={selectedVisitId}
              onChange={(e) => setSelectedVisitId(e.target.value)}
              className="font-mono-code h-10 w-full rounded-lg border border-[#E2DBD0] bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
            >
              <option value="">Select container</option>
              {stock.map((s) => (
                <option key={s.visit_id} value={s.visit_id}>
                  {formatContainerNo(s.container_no)} ({s.size_ft ?? 20}&apos;) · {s.slot_code ? `${s.slot_code}-${s.tier}` : 'Unplaced'}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">Target Slot</label>
            <select
              required
              value={targetSlotId}
              onChange={(e) => setTargetSlotId(e.target.value)}
              className="font-mono-code h-10 w-full rounded-lg border border-[#E2DBD0] bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
            >
              <option value="">Select target slot</option>
              {slots.map((sl) => (
                <option key={sl.slot_id} value={sl.slot_id}>
                  {sl.code} ({sl.size_ft}&apos; · {sl.height}/{sl.max_tiers}){sl.blocked_reason ? ' [BLOCKED]' : ''}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">Target Tier</label>
            <input
              type="number"
              min={1}
              max={targetSlot?.max_tiers ?? 5}
              value={targetTier}
              onChange={(e) => setTargetTier(Number(e.target.value) || 1)}
              className="font-mono-code h-10 w-full rounded-lg border border-[#E2DBD0] px-3 text-xs dark:border-slate-700 dark:bg-slate-800"
            />
          </div>
        </div>

        {selectedVisit && (
          <div className="flex flex-wrap items-center gap-3 rounded-lg bg-[#F9F7F3] p-3 text-xs dark:bg-slate-800/60">
            <span>Current:</span>
            <LocationChip slotCode={selectedVisit.slot_code} tier={selectedVisit.tier} />
            <span className="text-slate-400">→</span>
            <span className="font-mono-code font-semibold">
              {targetSlot ? `${targetSlot.code}-${targetTier}` : 'Choose destination'}
            </span>
          </div>
        )}

        {prediction && !prediction.ok && (
          <div className="rounded-lg border border-red-200 bg-red-50 p-2.5 text-xs text-red-700">
            {prediction.message}
          </div>
        )}

        {msg && (
          <div
            className={`flex items-center gap-2 rounded-lg border p-2.5 text-xs ${
              msg.kind === 'ok'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : 'border-red-200 bg-red-50 text-red-700'
            }`}
          >
            {msg.kind === 'ok' && <CheckCircle2 className="h-4 w-4" />}
            {msg.text}
          </div>
        )}

        <button
          type="submit"
          className="inline-flex h-10 items-center gap-2 rounded-lg bg-[#E88B2A] px-5 text-xs font-semibold text-[#0A1628] hover:opacity-95"
        >
          <ArrowLeftRight className="h-3.5 w-3.5" />
          {selectedVisit?.slot_code ? 'Move Container' : 'Place Container'}
        </button>
      </form>
    </div>
  );
}
