'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, CheckCircle2, Play, RefreshCw, Truck } from 'lucide-react';
import { useDepotSession, useSyncStatus } from '@/components/providers';
import { SyncStatusPill } from '@/components/sync-status-pill';
import { EmptyTableState } from '@/components/ui/enterprise-states';
import { StatusChip } from '@/components/ui/status-chip';
import { useWorkOrders } from '@/lib/data';
import { formatIstTime } from '@/lib/domain/dates';
import { formatContainerNo } from '@/lib/domain/iso6346';
import { drain, syncSend } from '@/lib/sync';

export default function HandlerTabletPage() {
  const { activeDepotId, userEmail } = useDepotSession();
  const syncStatus = useSyncStatus();
  const woQuery = useWorkOrders(activeDepotId);
  const [filter, setFilter] = useState<'active' | 'completed'>('active');
  const [msg, setMsg] = useState<string | null>(null);

  const workOrders = useMemo(() => woQuery.data?.workOrders ?? [], [woQuery.data?.workOrders]);
  const visible = useMemo(
    () =>
      workOrders.filter((w) =>
        filter === 'active'
          ? w.status === 'queued' || w.status === 'started'
          : w.status === 'completed'
      ),
    [workOrders, filter]
  );

  async function handleStart(id: string) {
    if (!activeDepotId) return;
    await syncSend('work.start', { work_order_id: id }, { depotId: activeDepotId });
    setMsg('Job start saved on this tablet — syncing.');
  }

  async function handleComplete(id: string) {
    if (!activeDepotId) return;
    await syncSend('work.complete', { work_order_id: id }, { depotId: activeDepotId });
    setMsg('Job completion saved on this tablet — syncing.');
  }

  return (
    <div className="mx-auto flex min-h-screen max-w-3xl flex-col bg-[#F4EFE6] text-[#0A1628]">
      <header className="sticky top-0 z-20 flex items-center justify-between gap-3 bg-[#0A1628] px-4 py-3 text-white">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#E88B2A] text-[#0A1628]">
            <Truck className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-base font-bold">Handler Tablet (ECH)</h1>
            <Link href="/dashboard" className="inline-flex items-center gap-1 text-[11px] text-slate-300 hover:underline">
              <ArrowLeft className="h-3 w-3" /> Back to desk · {userEmail ?? 'operator'}
            </Link>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <SyncStatusPill status={syncStatus} />
          <button
            type="button"
            onClick={() => void drain()}
            aria-label="Sync now"
            className="flex h-11 w-11 items-center justify-center rounded-xl border border-white/20 bg-white/10"
          >
            <RefreshCw className="h-4 w-4" />
          </button>
        </div>
      </header>

      <main className="flex-1 space-y-4 p-4">
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setFilter('active')}
            className={`h-12 flex-1 rounded-xl border text-sm font-bold ${
              filter === 'active'
                ? 'border-[#0A1628] bg-[#0A1628] text-white'
                : 'border-[#E2DBD0] bg-white'
            }`}
          >
            Active Queue ({workOrders.filter((w) => w.status === 'queued' || w.status === 'started').length})
          </button>
          <button
            type="button"
            onClick={() => setFilter('completed')}
            className={`h-12 flex-1 rounded-xl border text-sm font-bold ${
              filter === 'completed'
                ? 'border-[#0A1628] bg-[#0A1628] text-white'
                : 'border-[#E2DBD0] bg-white'
            }`}
          >
            Completed
          </button>
        </div>

        {msg && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs font-medium text-emerald-800">
            {msg}
          </div>
        )}

        {visible.length === 0 ? (
          <div className="rounded-2xl border border-[#E2DBD0] bg-white p-6">
            <EmptyTableState
              title="No work orders in this queue"
              description="New ground, pick, shift, and workshop move jobs appear automatically after Gate In or dispatch."
            />
          </div>
        ) : (
          <div className="space-y-3">
            {visible.map((wo) => (
              <div
                key={wo.id}
                className="flex flex-col gap-3 rounded-2xl border border-[#E2DBD0] bg-white p-4 shadow-xs sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono-code text-lg font-bold">
                      {wo.visit?.container?.number ? formatContainerNo(wo.visit.container.number) : 'Container'}
                    </span>
                    <StatusChip status={wo.status} />
                  </div>
                  <div className="text-xs text-slate-600">
                    <strong className="uppercase">{wo.kind.replace('_', ' ')}</strong>
                    {' · '}
                    <span className="font-mono-code">
                      {wo.from_ref || 'Lane'} → {wo.to_ref || 'Target'}
                    </span>
                    {' · '}
                    {formatIstTime(wo.created_at)}
                  </div>
                </div>

                {wo.status !== 'completed' && (
                  <div className="flex gap-2">
                    {wo.status === 'queued' && (
                      <button
                        type="button"
                        onClick={() => void handleStart(wo.id)}
                        className="inline-flex h-12 flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#0A1628] px-5 text-sm font-bold text-white sm:flex-none"
                      >
                        <Play className="h-4 w-4" /> Start
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleComplete(wo.id)}
                      className="inline-flex h-12 flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#E88B2A] px-5 text-sm font-bold text-[#0A1628] sm:flex-none"
                    >
                      <CheckCircle2 className="h-4 w-4" /> Done
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
