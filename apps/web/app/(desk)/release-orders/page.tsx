'use client';

import { Suspense, useMemo, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { FileText, Plus, XCircle } from 'lucide-react';
import { ReleaseLettersTab } from '@/components/orders/release-letters-tab';
import { useDepotSession } from '@/components/providers';
import { EmptyTableState, ErrorBanner, PageSkeleton } from '@/components/ui/enterprise-states';
import { StatusChip } from '@/components/ui/status-chip';
import { useDailyStock, useGateMasters, useReleaseOrders } from '@/lib/data';
import { isEndingSoon, istDateKey } from '@/lib/domain/dates';
import { formatContainerNo } from '@/lib/domain/iso6346';
import { formatLineDisplayName, formatRoSizeTypeLabel } from '@/lib/domain/lines';
import { formatIstDdMmYyyy } from '@/lib/domain/release-letter';
import { syncSend } from '@/lib/sync';

function ReleaseOrdersInner() {
  const searchParams = useSearchParams();
  const { activeDepotId } = useDepotSession();
  const roQuery = useReleaseOrders(activeDepotId);
  const mastersQuery = useGateMasters(activeDepotId);
  const stockQuery = useDailyStock(activeDepotId);

  const initialTab = searchParams.get('tab') === 'letters' ? 'letters' : 'orders';
  const [activeTab, setActiveTab] = useState<'orders' | 'letters'>(initialTab);
  const initialNew = searchParams.get('new') === '1';
  const initialLetterId = searchParams.get('letter');
  const rawContainers = searchParams.get('containers') ?? '';
  const initialContainers = useMemo(
    () =>
      rawContainers
        .split(',')
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean),
    [rawContainers]
  );

  const [number, setNumber] = useState('');
  const [bookingNo, setBookingNo] = useState('');
  const [lineId, setLineId] = useState('');
  const [exporterId, setExporterId] = useState('');
  const [validTill, setValidTill] = useState('');
  const [sizeType, setSizeType] = useState('20');
  const [grade, setGrade] = useState('ANY');
  const [qty, setQty] = useState(1);
  const [allocLineId, setAllocLineId] = useState('');
  const [allocVisitId, setAllocVisitId] = useState('');
  const [note, setNote] = useState<string | null>(null);

  const lines = (mastersQuery.data?.parties ?? []).filter((p) => p.kind === 'line');
  const exporters = (mastersQuery.data?.parties ?? []).filter((p) => p.kind !== 'line');
  const availableBoxes = (stockQuery.data ?? []).filter((b) => b.status === 'Available');

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    if (!activeDepotId || !number.trim() || !lineId || !validTill) return;
    await syncSend(
      'ro.create',
      {
        number: number.trim().toUpperCase(),
        booking_no: bookingNo.trim().toUpperCase(),
        line_id: lineId,
        exporter_id: exporterId || null,
        valid_till: validTill,
        lines: [{ size_type: sizeType, grade, qty: Math.max(1, qty) }],
      },
      { depotId: activeDepotId }
    );
    setNumber('');
    setBookingNo('');
    setNote('Release Order saved on device — syncing.');
  }

  async function handleAllocate(e: FormEvent) {
    e.preventDefault();
    if (!activeDepotId || !allocLineId || !allocVisitId) return;
    await syncSend(
      'ro.allocate',
      { release_order_line_id: allocLineId, visit_id: allocVisitId },
      { depotId: activeDepotId }
    );
    setAllocVisitId('');
    setNote('Allocation saved on device — syncing.');
  }

  async function handleCancel(roId: string) {
    if (!activeDepotId) return;
    await syncSend('ro.cancel', { ro_id: roId }, { depotId: activeDepotId });
    setNote('Cancellation queued.');
  }

  if (roQuery.isLoading) return <PageSkeleton title="Release Orders" />;
  if (roQuery.error) {
    return (
      <ErrorBanner
        message="Unable to load release orders."
        onRetry={() => void roQuery.refetch()}
      />
    );
  }

  const orders = roQuery.data ?? [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold">Release Orders</h1>
          <p className="text-xs text-slate-500">
            Track booking validity, issued balances, allocate containers, and print A4 Release Letters
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-slate-300/60 bg-slate-200/80 p-0.5 dark:border-slate-700 dark:bg-slate-800">
            <button
              type="button"
              onClick={() => setActiveTab('orders')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold ${
                activeTab === 'orders' ? 'bg-white shadow-xs dark:bg-slate-900' : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              Release Orders
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('letters')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold ${
                activeTab === 'letters' ? 'bg-white shadow-xs dark:bg-slate-900' : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <FileText className="h-3.5 w-3.5 text-[#E88B2A]" /> Release Letters
            </button>
          </div>
          <Link href="/gate-out" className="rounded-lg bg-[#E88B2A] px-3.5 py-2 text-xs font-semibold text-[#0A1628]">
            Open Gate Out
          </Link>
        </div>
      </div>

      {activeTab === 'letters' ? (
        <ReleaseLettersTab
          depotId={activeDepotId}
          initialNew={initialNew}
          initialContainers={initialContainers}
          initialLetterId={initialLetterId}
        />
      ) : (
        <>

      {note && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800">
          {note}
        </div>
      )}

      {/* Create RO */}
      <form
        onSubmit={handleCreate}
        className="space-y-3 rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
      >
        <h2 className="text-sm font-semibold">New Release Order</h2>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          <input required value={number} onChange={(e) => setNumber(e.target.value)} placeholder="RO Number (e.g. RO-MSC-001)" className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] px-3 text-xs dark:border-slate-700 dark:bg-slate-800" />
          <input value={bookingNo} onChange={(e) => setBookingNo(e.target.value)} placeholder="Booking no" className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] px-3 text-xs dark:border-slate-700 dark:bg-slate-800" />
          <select required value={lineId} onChange={(e) => setLineId(e.target.value)} className="h-10 rounded-lg border border-[#E2DBD0] bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800">
            <option value="">Shipping line</option>
            {lines.map((l) => <option key={l.id} value={l.id}>{formatLineDisplayName(l)}</option>)}
          </select>
          <select value={exporterId} onChange={(e) => setExporterId(e.target.value)} className="h-10 rounded-lg border border-[#E2DBD0] bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800">
            <option value="">Exporter / CHA (optional)</option>
            {exporters.map((ex) => <option key={ex.id} value={ex.id}>{ex.name}</option>)}
          </select>
          <input required type="date" value={validTill} onChange={(e) => setValidTill(e.target.value)} className="h-10 rounded-lg border border-[#E2DBD0] px-3 text-xs dark:border-slate-700 dark:bg-slate-800" />
          <select value={sizeType} onChange={(e) => setSizeType(e.target.value)} className="h-10 rounded-lg border border-[#E2DBD0] bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800">
            <option value="20">20 ft</option>
            <option value="40">40 ft</option>
            <option value="45">45 ft</option>
          </select>
          <div className="flex gap-2">
            <select value={grade} onChange={(e) => setGrade(e.target.value)} className="h-10 flex-1 rounded-lg border border-[#E2DBD0] bg-white px-2 text-xs dark:border-slate-700 dark:bg-slate-800">
              <option value="ANY">Any grade</option>
              <option value="A">Grade A</option>
              <option value="B">Grade B</option>
            </select>
            <input type="number" min={1} value={qty} onChange={(e) => setQty(Number(e.target.value) || 1)} className="font-mono-code h-10 w-20 rounded-lg border border-[#E2DBD0] px-2 text-xs dark:border-slate-700 dark:bg-slate-800" />
          </div>
          <button type="submit" className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg bg-[#0A1628] px-4 text-xs font-semibold text-white dark:bg-[#E88B2A] dark:text-[#0A1628]">
            <Plus className="h-3.5 w-3.5" /> Create RO
          </button>
        </div>
      </form>

      {/* Allocate Available Box */}
      <form
        onSubmit={handleAllocate}
        className="flex flex-wrap items-end gap-2.5 rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
      >
        <div className="min-w-[220px] flex-1">
          <label className="mb-1 block text-xs font-medium text-slate-600">RO Line</label>
          <select required value={allocLineId} onChange={(e) => setAllocLineId(e.target.value)} className="h-9 w-full rounded-lg border border-[#E2DBD0] bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800">
            <option value="">Select open RO line</option>
            {orders
              .filter((r) => r.status === 'open' || r.status === 'partial')
              .flatMap((r) =>
                r.lines
                  .filter((l) => l.issued < l.qty)
                  .map((l) => (
                    <option key={l.id} value={l.id}>
                      {r.number} · {formatRoSizeTypeLabel(l.size_type)} Grade {l.grade} ({l.issued}/{l.qty})
                    </option>
                  ))
              )}
          </select>
        </div>
        <div className="min-w-[220px] flex-1">
          <label className="mb-1 block text-xs font-medium text-slate-600">Available Container</label>
          <select required value={allocVisitId} onChange={(e) => setAllocVisitId(e.target.value)} className="font-mono-code h-9 w-full rounded-lg border border-[#E2DBD0] bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800">
            <option value="">Select Available container</option>
            {availableBoxes.map((b) => (
              <option key={b.visit_id} value={b.visit_id}>
                {formatContainerNo(b.container_no)} · {b.size_ft ?? 20}&apos; Grade {b.grade ?? '—'}
              </option>
            ))}
          </select>
        </div>
        <button type="submit" className="h-9 rounded-lg bg-[#E88B2A] px-4 text-xs font-semibold text-[#0A1628]">
          Allocate Box
        </button>
      </form>

      {/* RO List */}
      <div className="overflow-hidden rounded-xl border border-[#E2DBD0] bg-white dark:border-slate-800 dark:bg-slate-900">
        {orders.length === 0 ? (
          <EmptyTableState title="No release orders yet" description="Create a release order above to allocate and gate out containers." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E2DBD0] bg-slate-50 dark:border-slate-800 dark:bg-slate-800/70">
                <tr>
                  <th className="px-3 py-2 font-semibold">RO / Booking</th>
                  <th className="px-3 py-2 font-semibold">Line</th>
                  <th className="px-3 py-2 font-semibold">Lines / Progress</th>
                  <th className="px-3 py-2 font-semibold">Valid Till</th>
                  <th className="px-3 py-2 font-semibold">Status</th>
                  <th className="px-3 py-2 text-right font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {orders.map((ro) => {
                  const total = ro.lines.reduce((s, l) => s + l.qty, 0);
                  const issued = ro.lines.reduce((s, l) => s + l.issued, 0);
                  const pct = total > 0 ? Math.round((issued / total) * 100) : 0;
                  const validFmt = formatIstDdMmYyyy(ro.valid_till) || ro.valid_till;
                  const endingSoon =
                    (ro.status === 'open' || ro.status === 'partial') &&
                    isEndingSoon(ro.valid_till, istDateKey(new Date()), 3);
                  return (
                    <tr key={ro.id}>
                      <td className="px-3 py-2">
                        <div className="font-mono-code font-semibold">{ro.number}</div>
                        <div className="font-mono-code text-[11px] text-slate-500">{ro.booking_no || '—'}</div>
                      </td>
                      <td className="px-3 py-2">{formatLineDisplayName(ro.line)}</td>
                      <td className="px-3 py-2">
                        <div className="font-mono-code text-[11px]">
                          {issued} / {total} out ({pct}%)
                        </div>
                        <div className="mt-1 h-1.5 w-32 overflow-hidden rounded-full bg-slate-100">
                          <div className="h-full bg-[#2C7A72]" style={{ width: `${pct}%` }} />
                        </div>
                      </td>
                      <td className="px-3 py-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono-code">{validFmt}</span>
                          {endingSoon && (
                            <span className="whitespace-nowrap rounded-md border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                              Ends {validFmt}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2"><StatusChip status={ro.status} /></td>
                      <td className="px-3 py-2 text-right">
                        {ro.status !== 'completed' && ro.status !== 'cancelled' && (
                          <button
                            type="button"
                            onClick={() => void handleCancel(ro.id)}
                            className="inline-flex items-center gap-1 rounded border border-red-200 px-2 py-1 text-[11px] text-red-700 hover:bg-red-50"
                          >
                            <XCircle className="h-3 w-3" /> Cancel
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
        </>
      )}
    </div>
  );
}

export default function ReleaseOrdersPage() {
  return (
    <Suspense fallback={<PageSkeleton title="Release Orders" />}>
      <ReleaseOrdersInner />
    </Suspense>
  );
}
