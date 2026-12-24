'use client';

import { useMemo, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ArrowLeftRight, CheckCircle2, Loader2, MapPin } from 'lucide-react';
import { useDepotSession } from '@/components/providers';
import { ErrorBanner, PageSkeleton } from '@/components/ui/enterprise-states';
import { LocationChip } from '@/components/ui/location-chip';
import { useDailyStock, useSlotStack } from '@/lib/data';
import { formatContainerNo } from '@/lib/domain/iso6346';
import { canPlaceAtSlotTier } from '@/lib/domain/yard';
import { drain, getSyncDb, syncSend, type OutboxRow } from '@/lib/sync';

async function waitForOutboxResult(id: string, timeoutMs = 12_000): Promise<OutboxRow | null> {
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

export default function YardShiftPage() {
  const queryClient = useQueryClient();
  const { activeDepotId } = useDepotSession();
  const stockQuery = useDailyStock(activeDepotId);
  const slotsQuery = useSlotStack(activeDepotId);

  const [selectedVisitId, setSelectedVisitId] = useState('');
  const [targetSlotId, setTargetSlotId] = useState('');
  const [targetTier, setTargetTier] = useState(1);
  const [submitting, setSubmitting] = useState(false);
  const [lastMoved, setLastMoved] = useState<{
    containerNo: string;
    fromLabel: string;
    toSlotCode: string;
    toTier: number;
  } | null>(null);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const stock = useMemo(() => stockQuery.data ?? [], [stockQuery.data]);
  const slots = useMemo(() => slotsQuery.data ?? [], [slotsQuery.data]);

  const selectedVisit = stock.find((r) => r.visit_id === selectedVisitId) ?? null;
  const targetSlot = slots.find((s) => s.slot_id === targetSlotId) ?? null;

  // Check if the selected container has another container sitting above it
  const sourceTiersAbove = useMemo(() => {
    if (!selectedVisit || !selectedVisit.slot_code || selectedVisit.tier === null) return 0;
    const srcSlot = slots.find((s) => s.code === selectedVisit.slot_code);
    if (!srcSlot) return 0;
    return srcSlot.tiers.filter((t) => t.tier > selectedVisit.tier!).length;
  }, [selectedVisit, slots]);

  // Exclude the selected visit itself from occupied & reserved tiers so it never falsely
  // flags "already occupied" against its own reservation or immediately after a move!
  const prediction = useMemo(() => {
    if (!selectedVisit || !targetSlot) return null;
    if (
      selectedVisit.slot_code === targetSlot.code &&
      selectedVisit.tier === targetTier
    ) {
      return {
        ok: false as const,
        code: 'SAME_SLOT' as const,
        message: `${formatContainerNo(selectedVisit.container_no)} is already at ${targetSlot.code}-${targetTier}. Pick a different slot or tier.`,
      };
    }

    const sizeFt = (selectedVisit.size_ft ?? 20) as 20 | 40 | 45;
    return canPlaceAtSlotTier(
      {
        slotCode: targetSlot.code,
        sizeFt: targetSlot.size_ft as 20 | 40 | 45,
        maxTiers: targetSlot.max_tiers,
        blockedReason: targetSlot.blocked_reason,
        occupiedTiers: targetSlot.tiers
          .filter((t) => t.visit_id !== selectedVisit.visit_id)
          .map((t) => t.tier),
        reservedTiers: targetSlot.reserved_tiers
          .filter((r) => r.visit_id !== selectedVisit.visit_id)
          .map((r) => r.tier),
      },
      targetTier,
      sizeFt
    );
  }, [selectedVisit, targetSlot, targetTier]);

  function handleSelectSlot(nextSlotId: string) {
    setTargetSlotId(nextSlotId);
    setMsg(null);
    const nextSlot = slots.find((s) => s.slot_id === nextSlotId);
    if (!nextSlot) {
      setTargetTier(1);
      return;
    }
    // Automatically choose the lowest free tier (no floating tiers)
    const occupied = new Set(
      nextSlot.tiers
        .filter((t) => !selectedVisit || t.visit_id !== selectedVisit.visit_id)
        .map((t) => t.tier)
    );
    let pick = 1;
    while (occupied.has(pick) && pick < nextSlot.max_tiers) pick += 1;
    setTargetTier(pick);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!activeDepotId || !selectedVisit || !targetSlot || submitting) return;
    setMsg(null);
    setLastMoved(null);

    if (sourceTiersAbove > 0) {
      setMsg({
        kind: 'err',
        text: `Cannot shift ${formatContainerNo(selectedVisit.container_no)}: ${sourceTiersAbove} container(s) sit above it in ${selectedVisit.slot_code}.`,
      });
      return;
    }

    if (prediction && !prediction.ok) {
      setMsg({ kind: 'err', text: prediction.message });
      return;
    }

    const fromLabel = selectedVisit.slot_code
      ? `${selectedVisit.slot_code}-${selectedVisit.tier}`
      : 'Unplaced';
    const destCode = targetSlot.code;
    const destTier = targetTier;
    const movedContainerNo = selectedVisit.container_no;
    const isMove = Boolean(selectedVisit.slot_code);

    setSubmitting(true);
    try {
      const cmdId = await syncSend(
        isMove ? 'yard.move' : 'yard.place',
        isMove
          ? {
              visit_id: selectedVisit.visit_id,
              to_slot_id: targetSlot.slot_id,
              to_tier: destTier,
            }
          : {
              visit_id: selectedVisit.visit_id,
              slot_id: targetSlot.slot_id,
              tier: destTier,
            },
        { depotId: activeDepotId }
      );
      void drain();

      const row = await waitForOutboxResult(cmdId, 12_000);
      if (row?.state === 'needs_attention' || row?.state === 'rejected') {
        setMsg({
          kind: 'err',
          text: row.last_error ?? 'Move was rejected by the server.',
        });
        return;
      }

      // Clear destination immediately BEFORE refreshing queries so the UI never flashes
      // "slot already occupied" against the container's own new position!
      setTargetSlotId('');
      setTargetTier(1);
      setLastMoved({
        containerNo: movedContainerNo,
        fromLabel,
        toSlotCode: destCode,
        toTier: destTier,
      });
      setMsg({
        kind: 'ok',
        text:
          row?.state === 'applied'
            ? `${isMove ? 'Moved' : 'Placed'} ${formatContainerNo(movedContainerNo)}: ${fromLabel} → ${destCode}-${destTier}. Yard map updated.`
            : `${isMove ? 'Move' : 'Placement'} saved on device — syncing to yard map.`,
      });

      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['slot-stack', activeDepotId] }),
        queryClient.invalidateQueries({ queryKey: ['daily-stock', activeDepotId] }),
        queryClient.invalidateQueries({ queryKey: ['dashboard-details', activeDepotId] }),
      ]);
    } finally {
      setSubmitting(false);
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

  const canSubmit =
    Boolean(selectedVisit && targetSlot) &&
    !submitting &&
    sourceTiersAbove === 0 &&
    (!prediction || prediction.ok);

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
            <label className="mb-1 block text-xs font-medium text-slate-600">
              Container (Open Visit)
            </label>
            <select
              required
              value={selectedVisitId}
              onChange={(e) => {
                setSelectedVisitId(e.target.value);
                setTargetSlotId('');
                setTargetTier(1);
                setMsg(null);
              }}
              className="font-mono-code h-10 w-full rounded-lg border border-[#E2DBD0] bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
            >
              <option value="">Select container</option>
              {stock.map((s) => (
                <option key={s.visit_id} value={s.visit_id}>
                  {formatContainerNo(s.container_no)} ({s.size_ft ?? 20}&apos;) ·{' '}
                  {s.slot_code ? `${s.slot_code}-${s.tier}` : 'Unplaced'}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">Target Slot</label>
            <select
              required
              value={targetSlotId}
              onChange={(e) => handleSelectSlot(e.target.value)}
              className="font-mono-code h-10 w-full rounded-lg border border-[#E2DBD0] bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
            >
              <option value="">Select target slot</option>
              {slots.map((sl) => {
                const isFull = sl.height >= sl.max_tiers;
                return (
                  <option key={sl.slot_id} value={sl.slot_id} disabled={Boolean(sl.blocked_reason) || isFull}>
                    {sl.code} ({sl.size_ft}&apos; · {sl.height}/{sl.max_tiers})
                    {sl.blocked_reason ? ' [BLOCKED]' : isFull ? ' [FULL]' : ''}
                  </option>
                );
              })}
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

        {sourceTiersAbove > 0 && (
          <div className="flex items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-900">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
            <span>
              <strong>{sourceTiersAbove} container(s)</strong> sit above{' '}
              {formatContainerNo(selectedVisit?.container_no ?? '')} at{' '}
              {selectedVisit?.slot_code}. Shift the top container first.
            </span>
          </div>
        )}

        {targetSlot && prediction && !prediction.ok && (
          <div className="rounded-lg border border-red-200 bg-red-50 p-2.5 text-xs text-red-700">
            {prediction.message}
          </div>
        )}

        {msg && (
          <div
            className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border p-2.5 text-xs ${
              msg.kind === 'ok'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : 'border-red-200 bg-red-50 text-red-700'
            }`}
          >
            <span className="flex items-center gap-2">
              {msg.kind === 'ok' && <CheckCircle2 className="h-4 w-4 shrink-0" />}
              {msg.text}
            </span>
            {msg.kind === 'ok' && lastMoved && (
              <Link
                href={`/map?locate=${encodeURIComponent(lastMoved.toSlotCode)}`}
                className="inline-flex items-center gap-1 rounded border border-emerald-400 bg-white px-2.5 py-1 text-[11px] font-semibold text-emerald-900 hover:bg-emerald-100"
              >
                <MapPin className="h-3 w-3 text-[#E88B2A]" /> View on Map
              </Link>
            )}
          </div>
        )}

        <button
          type="submit"
          disabled={!canSubmit}
          className="inline-flex h-10 items-center gap-2 rounded-lg bg-[#E88B2A] px-5 text-xs font-semibold text-[#0A1628] hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-45"
        >
          {submitting ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <ArrowLeftRight className="h-3.5 w-3.5" />
          )}
          {submitting
            ? 'Updating Yard Map…'
            : selectedVisit?.slot_code
              ? 'Move Container'
              : 'Place Container'}
        </button>
      </form>
    </div>
  );
}
