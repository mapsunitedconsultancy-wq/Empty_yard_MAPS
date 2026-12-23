'use client';

import { useState } from 'react';
import Link from 'next/link';
import { CheckCircle2, Play, Truck } from 'lucide-react';
import { useDepotSession } from '@/components/providers';
import { EmptyTableState, ErrorBanner, PageSkeleton } from '@/components/ui/enterprise-states';
import { StatusChip } from '@/components/ui/status-chip';
import { useWorkOrders } from '@/lib/data';
import { formatIstDateTime } from '@/lib/domain/dates';
import { formatContainerNo } from '@/lib/domain/iso6346';
import { syncSend } from '@/lib/sync';

export default function EquipmentWorkOrdersPage() {
  const { activeDepotId } = useDepotSession();
  const query = useWorkOrders(activeDepotId);
  const [note, setNote] = useState<string | null>(null);

  if (query.isLoading) return <PageSkeleton title="Equipment & Work Orders" />;
  if (query.error) {
    return (
      <ErrorBanner
        message="Unable to load equipment and work orders."
        onRetry={() => void query.refetch()}
      />
    );
  }

  const equipment = query.data?.equipment ?? [];
  const workOrders = query.data?.workOrders ?? [];

  async function assignEquipment(woId: string, eqId: string) {
    if (!activeDepotId || !eqId) return;
    await syncSend('work.assign', { work_order_id: woId, equipment_id: eqId }, { depotId: activeDepotId });
    setNote('Equipment assignment queued.');
  }

  async function runAction(woId: string, type: 'work.start' | 'work.complete') {
    if (!activeDepotId) return;
    await syncSend(type, { work_order_id: woId }, { depotId: activeDepotId });
    setNote(`${type === 'work.start' ? 'Start' : 'Complete'} saved on device.`);
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold">Equipment &amp; Work Orders</h1>
          <p className="text-xs text-slate-500">
            Assign ECH / reach stackers and monitor live ground, pick, shift &amp; workshop jobs
          </p>
        </div>
        <Link
          href="/handler"
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#E88B2A] px-3.5 py-2 text-xs font-semibold text-[#0A1628]"
        >
          <Truck className="h-3.5 w-3.5" /> Open Handler Tablet
        </Link>
      </div>

      {note && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800">
          {note}
        </div>
      )}

      {/* Fleet */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {equipment.length === 0 ? (
          <div className="col-span-full rounded-xl border border-[#E2DBD0] bg-white p-6">
            <EmptyTableState title="No equipment registered" />
          </div>
        ) : (
          equipment.map((eq) => (
            <div key={eq.id} className="rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center justify-between">
                <span className="font-mono-code text-sm font-bold">{eq.code}</span>
                <StatusChip status={eq.active ? 'Active' : 'Inactive'} />
              </div>
              <div className="mt-1 text-xs text-slate-600">{eq.name || eq.kind}</div>
              <div className="font-mono-code mt-2 text-[11px] text-slate-400">
                Hours: {eq.hour_meter ?? 0}
              </div>
            </div>
          ))
        )}
      </div>

      {/* Work Orders Table */}
      <div className="overflow-hidden rounded-xl border border-[#E2DBD0] bg-white dark:border-slate-800 dark:bg-slate-900">
        {workOrders.length === 0 ? (
          <EmptyTableState title="No work orders yet" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E2DBD0] bg-slate-50 dark:border-slate-800 dark:bg-slate-800/70">
                <tr>
                  <th className="px-3 py-2 font-semibold">Container</th>
                  <th className="px-3 py-2 font-semibold">Kind</th>
                  <th className="px-3 py-2 font-semibold">From → To</th>
                  <th className="px-3 py-2 font-semibold">Equipment</th>
                  <th className="px-3 py-2 font-semibold">Status</th>
                  <th className="px-3 py-2 font-semibold">Created (IST)</th>
                  <th className="px-3 py-2 text-right font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {workOrders.map((wo) => (
                  <tr key={wo.id}>
                    <td className="font-mono-code px-3 py-2 font-semibold">
                      {wo.visit?.container?.number ? formatContainerNo(wo.visit.container.number) : '—'}
                    </td>
                    <td className="px-3 py-2 uppercase">{wo.kind.replace('_', ' ')}</td>
                    <td className="font-mono-code px-3 py-2">
                      {wo.from_ref || 'Lane'} → {wo.to_ref || 'Target'}
                    </td>
                    <td className="px-3 py-2">
                      <select
                        value={wo.equipment_id ?? ''}
                        onChange={(e) => void assignEquipment(wo.id, e.target.value)}
                        className="rounded border border-[#E2DBD0] bg-white px-2 py-1 text-[11px] dark:border-slate-700 dark:bg-slate-800"
                      >
                        <option value="">Unassigned</option>
                        {equipment.map((eq) => (
                          <option key={eq.id} value={eq.id}>{eq.code}</option>
                        ))}
                      </select>
                    </td>
                    <td className="px-3 py-2"><StatusChip status={wo.status} /></td>
                    <td className="font-mono-code px-3 py-2 text-slate-500">
                      {formatIstDateTime(wo.created_at)}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        {wo.status === 'queued' && (
                          <button
                            type="button"
                            onClick={() => void runAction(wo.id, 'work.start')}
                            className="inline-flex items-center gap-1 rounded bg-[#0A1628] px-2 py-1 text-[11px] font-semibold text-white"
                          >
                            <Play className="h-3 w-3" /> Start
                          </button>
                        )}
                        {wo.status !== 'completed' && wo.status !== 'cancelled' && (
                          <button
                            type="button"
                            onClick={() => void runAction(wo.id, 'work.complete')}
                            className="inline-flex items-center gap-1 rounded bg-[#E88B2A] px-2 py-1 text-[11px] font-semibold text-[#0A1628]"
                          >
                            <CheckCircle2 className="h-3 w-3" /> Done
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
