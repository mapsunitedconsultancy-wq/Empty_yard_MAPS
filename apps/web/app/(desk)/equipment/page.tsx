'use client';

import { useMemo, useState, type FormEvent } from 'react';
import Link from 'next/link';
import {
  CheckCircle2,
  ClipboardList,
  MapPin,
  Play,
  Plus,
  Tablet,
  Truck,
  X,
} from 'lucide-react';
import { useDepotSession } from '@/components/providers';
import { EmptyTableState, ErrorBanner, PageSkeleton } from '@/components/ui/enterprise-states';
import { StatusChip } from '@/components/ui/status-chip';
import { useDailyStock, useWorkOrders } from '@/lib/data';
import { formatIstDateTime } from '@/lib/domain/dates';
import { formatContainerNo } from '@/lib/domain/iso6346';
import { syncSend } from '@/lib/sync';

type TabKey = 'kanban' | 'fleet' | 'tablet';

export default function EquipmentWorkOrdersPage() {
  const { activeDepotId } = useDepotSession();
  const query = useWorkOrders(activeDepotId);
  const stockQuery = useDailyStock(activeDepotId);

  const [tab, setTab] = useState<TabKey>('kanban');
  const [showDrawer, setShowDrawer] = useState(false);
  const [visitId, setVisitId] = useState('');
  const [kind, setKind] = useState<'place' | 'shift' | 'gate_out' | 'wash_move' | 'repair_move'>('shift');
  const [equipmentId, setEquipmentId] = useState('');
  const [fromRef, setFromRef] = useState('');
  const [toRef, setToRef] = useState('');
  const [note, setNote] = useState<string | null>(null);

  const equipment = query.data?.equipment ?? [];
  const workOrders = query.data?.workOrders ?? [];
  const stock = stockQuery.data ?? [];

  const queued = useMemo(() => workOrders.filter((w) => w.status === 'queued'), [workOrders]);
  const inProgress = useMemo(() => workOrders.filter((w) => w.status === 'in_progress'), [workOrders]);
  const done = useMemo(() => workOrders.filter((w) => w.status === 'completed'), [workOrders]);

  const activeJobsByEq = useMemo(() => {
    const map = new Map<string, number>();
    for (const wo of workOrders) {
      if (wo.equipment_id && (wo.status === 'queued' || wo.status === 'in_progress')) {
        map.set(wo.equipment_id, (map.get(wo.equipment_id) ?? 0) + 1);
      }
    }
    return map;
  }, [workOrders]);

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

  async function handleCreateWorkOrder(e: FormEvent) {
    e.preventDefault();
    if (!activeDepotId || !visitId) return;
    await syncSend(
      'work.assign',
      {
        visit_id: visitId,
        kind,
        equipment_id: equipmentId || null,
        from_ref: fromRef.trim().toUpperCase() || null,
        to_ref: toRef.trim().toUpperCase() || null,
      },
      { depotId: activeDepotId }
    );
    setVisitId('');
    setFromRef('');
    setToRef('');
    setShowDrawer(false);
    setNote('Work order assigned on device — syncing.');
  }

  if (query.isLoading) return <PageSkeleton title="Equipment & Work Orders" />;
  if (query.error) {
    return (
      <ErrorBanner
        message="Unable to load equipment and work orders."
        onRetry={() => void query.refetch()}
      />
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold">Equipment &amp; Work Orders</h1>
          <p className="text-xs text-slate-500">
            Assign ECH / reach stackers, track live handler work orders, and monitor fleet hours
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowDrawer((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2DBD0] bg-white px-3 py-2 text-xs font-semibold hover:border-[#E88B2A] dark:border-slate-700 dark:bg-slate-900"
          >
            {showDrawer ? <X className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
            {showDrawer ? 'Close Form' : 'Assign Work Order'}
          </button>
          <Link
            href="/handler"
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#E88B2A] px-3.5 py-2 text-xs font-semibold text-[#0A1628]"
          >
            <Truck className="h-3.5 w-3.5" /> Open Handler Tablet
          </Link>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] font-medium text-slate-500">Queued</div>
          <div className="font-mono-code mt-1 text-2xl font-bold text-amber-600">{queued.length}</div>
        </div>
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] font-medium text-slate-500">In Progress</div>
          <div className="font-mono-code mt-1 text-2xl font-bold text-blue-600">{inProgress.length}</div>
        </div>
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] font-medium text-slate-500">Completed</div>
          <div className="font-mono-code mt-1 text-2xl font-bold text-emerald-600">{done.length}</div>
        </div>
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] font-medium text-slate-500">Active Equipment</div>
          <div className="font-mono-code mt-1 text-2xl font-bold">
            {equipment.filter((e) => e.active).length}/{equipment.length}
          </div>
        </div>
      </div>

      {note && (
        <div className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-800">
          <span>{note}</span>
          <button type="button" onClick={() => setNote(null)} className="text-emerald-700 hover:underline">Dismiss</button>
        </div>
      )}

      {showDrawer && (
        <form
          onSubmit={handleCreateWorkOrder}
          className="grid grid-cols-1 gap-2.5 rounded-xl border border-[#E88B2A]/40 bg-white p-4 shadow-sm sm:grid-cols-2 lg:grid-cols-6 dark:border-slate-800 dark:bg-slate-900"
        >
          <select
            required
            value={visitId}
            onChange={(e) => {
              const id = e.target.value;
              setVisitId(id);
              const found = stock.find((s) => s.visit_id === id);
              if (found?.slot_code) setFromRef(found.slot_code);
            }}
            className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] bg-white px-2 text-xs dark:border-slate-700 dark:bg-slate-800"
          >
            <option value="">Select container</option>
            {stock.map((b) => (
              <option key={b.visit_id} value={b.visit_id}>
                {formatContainerNo(b.container_no)} {b.slot_code ? `(${b.slot_code})` : ''}
              </option>
            ))}
          </select>
          <select
            value={kind}
            onChange={(e) => setKind(e.target.value as typeof kind)}
            className="h-10 rounded-lg border border-[#E2DBD0] bg-white px-2 text-xs dark:border-slate-700 dark:bg-slate-800"
          >
            <option value="shift">Shift</option>
            <option value="place">Place</option>
            <option value="gate_out">Gate Out Pick</option>
            <option value="wash_move">Wash Move</option>
            <option value="repair_move">Repair Move</option>
          </select>
          <select
            value={equipmentId}
            onChange={(e) => setEquipmentId(e.target.value)}
            className="h-10 rounded-lg border border-[#E2DBD0] bg-white px-2 text-xs dark:border-slate-700 dark:bg-slate-800"
          >
            <option value="">Auto / Any Handler</option>
            {equipment.map((eq) => (
              <option key={eq.id} value={eq.id}>{eq.code} · {eq.name}</option>
            ))}
          </select>
          <input
            value={fromRef}
            onChange={(e) => setFromRef(e.target.value)}
            placeholder="From slot / lane"
            className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs uppercase dark:border-slate-700 dark:bg-slate-800"
          />
          <input
            value={toRef}
            onChange={(e) => setToRef(e.target.value)}
            placeholder="Target slot / bay"
            className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs uppercase dark:border-slate-700 dark:bg-slate-800"
          />
          <button
            type="submit"
            className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg bg-[#E88B2A] px-3 text-xs font-semibold text-[#0A1628]"
          >
            <Plus className="h-3.5 w-3.5" /> Assign
          </button>
        </form>
      )}

      {/* 3-Tab Switcher */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-[#E2DBD0] pb-2 dark:border-slate-800">
        {(
          [
            { id: 'kanban', label: 'Work Orders Kanban', icon: ClipboardList },
            { id: 'fleet', label: 'Equipment Fleet', icon: Truck },
            { id: 'tablet', label: 'Operator Tablet', icon: Tablet },
          ] as const
        ).map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                active
                  ? 'bg-[#0A1628] text-white dark:bg-[#E88B2A] dark:text-[#0A1628]'
                  : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              <Icon className="h-3.5 w-3.5" /> {t.label}
            </button>
          );
        })}
      </div>

      {/* Tab 1: Work Orders Kanban */}
      {tab === 'kanban' && (
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
          {(
            [
              { title: 'Queued', items: queued, badge: 'bg-amber-100 text-amber-800' },
              { title: 'In Progress', items: inProgress, badge: 'bg-blue-100 text-blue-800' },
              { title: 'Done', items: done, badge: 'bg-emerald-100 text-emerald-800' },
            ] as const
          ).map((col) => (
            <div
              key={col.title}
              className="flex flex-col rounded-xl border border-[#E2DBD0] bg-[#FAF8F4] p-3 dark:border-slate-800 dark:bg-slate-900/60"
            >
              <div className="mb-3 flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                  {col.title}
                </span>
                <span className={`font-mono-code rounded-full px-2 py-0.5 text-[11px] font-semibold ${col.badge}`}>
                  {col.items.length}
                </span>
              </div>
              <div className="space-y-2.5">
                {col.items.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-[#E2DBD0] p-4 text-center text-[11px] text-slate-400">
                    No {col.title.toLowerCase()} work orders
                  </p>
                ) : (
                  col.items.map((wo) => (
                    <div key={wo.id} className="rounded-lg border border-[#E2DBD0] bg-white p-3 shadow-xs dark:border-slate-700 dark:bg-slate-900">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="font-mono-code text-xs font-bold">
                            {wo.visit?.container?.number ? formatContainerNo(wo.visit.container.number) : '—'}
                          </div>
                          <div className="font-mono-code mt-0.5 text-[11px] text-slate-500">
                            {wo.from_ref || 'Lane'} → {wo.to_ref || 'Target'}
                          </div>
                        </div>
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                          {wo.kind.replace('_', ' ')}
                        </span>
                      </div>
                      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-1.5">
                        <select
                          value={wo.equipment_id ?? ''}
                          onChange={(e) => void assignEquipment(wo.id, e.target.value)}
                          className="rounded border border-[#E2DBD0] bg-white px-1.5 py-1 text-[11px] dark:border-slate-700 dark:bg-slate-800"
                        >
                          <option value="">Unassigned</option>
                          {equipment.map((eq) => (
                            <option key={eq.id} value={eq.id}>{eq.code}</option>
                          ))}
                        </select>
                        <div className="inline-flex items-center gap-1">
                          {wo.to_ref && (
                            <Link
                              href={`/map?loc=${encodeURIComponent(wo.to_ref)}`}
                              className="inline-flex items-center gap-0.5 rounded border border-[#E2DBD0] px-1.5 py-1 text-[10px] text-slate-600 hover:border-[#E88B2A] dark:border-slate-700"
                            >
                              <MapPin className="h-2.5 w-2.5 text-[#E88B2A]" />
                            </Link>
                          )}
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
                      </div>
                      <div className="font-mono-code mt-2 text-[10px] text-slate-400">
                        {formatIstDateTime(wo.created_at)}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Tab 2: Equipment Fleet */}
      {tab === 'fleet' && (
        <div className="overflow-hidden rounded-xl border border-[#E2DBD0] bg-white dark:border-slate-800 dark:bg-slate-900">
          {equipment.length === 0 ? (
            <EmptyTableState title="No equipment registered" description="Add ECH or reach stackers in Depot Masters." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#E2DBD0] bg-slate-50 dark:border-slate-800 dark:bg-slate-800/70">
                  <tr>
                    <th className="px-3 py-2 font-semibold">Code</th>
                    <th className="px-3 py-2 font-semibold">Name</th>
                    <th className="px-3 py-2 font-semibold">Kind</th>
                    <th className="px-3 py-2 text-right font-semibold">Hour Meter</th>
                    <th className="px-3 py-2 text-right font-semibold">Active Jobs</th>
                    <th className="px-3 py-2 font-semibold">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {equipment.map((eq) => (
                    <tr key={eq.id}>
                      <td className="font-mono-code px-3 py-2 font-bold">{eq.code}</td>
                      <td className="px-3 py-2">{eq.name || '—'}</td>
                      <td className="px-3 py-2 uppercase text-slate-500">{eq.kind}</td>
                      <td className="font-mono-code px-3 py-2 text-right tabular-nums">{eq.hour_meter ?? 0} hrs</td>
                      <td className="font-mono-code px-3 py-2 text-right tabular-nums">{activeJobsByEq.get(eq.id) ?? 0}</td>
                      <td className="px-3 py-2"><StatusChip status={eq.active ? 'Active' : 'Inactive'} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Tab 3: Operator Tablet */}
      {tab === 'tablet' && (
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <h2 className="font-display text-lg font-bold">ECH / Reach Stacker Operator Tablet</h2>
              <p className="text-xs text-slate-500">
                Dedicated large-button tablet interface for yard handlers with offline Dexie queue and live slot confirmation.
              </p>
              <div className="font-mono-code pt-2 text-xs text-slate-600 dark:text-slate-300">
                Pending moves: {queued.length} queued · {inProgress.length} in progress
              </div>
            </div>
            <Link
              href="/handler"
              className="inline-flex items-center gap-2 rounded-xl bg-[#0A1628] px-5 py-3 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-[#E88B2A] dark:text-[#0A1628]"
            >
              <Tablet className="h-4 w-4" /> Launch Handler Tablet View
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
