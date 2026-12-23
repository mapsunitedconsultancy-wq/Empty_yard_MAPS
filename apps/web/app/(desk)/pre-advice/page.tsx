'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { CalendarClock, Plus, XCircle } from 'lucide-react';
import { useDepotSession } from '@/components/providers';
import { EmptyTableState, ErrorBanner, PageSkeleton } from '@/components/ui/enterprise-states';
import { StatusChip } from '@/components/ui/status-chip';
import { useGateMasters, useGateQueue, usePreAdvices } from '@/lib/data';
import { formatIstDateTime } from '@/lib/domain/dates';
import { formatContainerNo, normalizeTruckNo, validateIsoContainer } from '@/lib/domain/iso6346';
import { syncSend } from '@/lib/sync';

export default function PreAdvicePage() {
  const { activeDepotId } = useDepotSession();
  const paQuery = usePreAdvices(activeDepotId);
  const queueQuery = useGateQueue(activeDepotId);
  const mastersQuery = useGateMasters(activeDepotId);

  const [kind, setKind] = useState<'return' | 'pickup'>('return');
  const [containerNo, setContainerNo] = useState('');
  const [truckNo, setTruckNo] = useState('');
  const [driverName, setDriverName] = useState('');
  const [driverMobile, setDriverMobile] = useState('');
  const [lineId, setLineId] = useState('');
  const [partyId, setPartyId] = useState('');
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const iso = validateIsoContainer(containerNo);
  const lines = (mastersQuery.data?.parties ?? []).filter((p) => p.kind === 'line');
  const otherParties = (mastersQuery.data?.parties ?? []).filter((p) => p.kind !== 'line');

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    if (!activeDepotId) return;
    setMsg(null);
    if (!iso.valid) {
      setMsg({ kind: 'err', text: iso.message });
      return;
    }

    const cmdId = await syncSend(
      'preadvice.create',
      {
        kind,
        container_no: iso.normalized,
        truck_no: normalizeTruckNo(truckNo),
        driver_name: driverName.trim() || null,
        driver_mobile: driverMobile.trim() || null,
        line_id: lineId || null,
        party_id: partyId || null,
      },
      { depotId: activeDepotId }
    );
    setContainerNo('');
    setTruckNo('');
    setDriverName('');
    setDriverMobile('');
    setMsg({ kind: 'ok', text: `Saved on this device (${cmdId.slice(0, 8)}...) — syncing pre-advice.` });
  }

  async function handleCancel(id: string) {
    if (!activeDepotId) return;
    const cmdId = await syncSend('preadvice.cancel', { id }, { depotId: activeDepotId });
    setMsg({ kind: 'ok', text: `Cancellation queued (${cmdId.slice(0, 8)}...).` });
  }

  if (paQuery.isLoading) return <PageSkeleton title="Pre-Advice & Queue" />;
  if (paQuery.error) {
    return (
      <ErrorBanner
        message="Could not load pre-advices."
        onRetry={() => void paQuery.refetch()}
      />
    );
  }

  const queue = queueQuery.data ?? [];
  const rows = paQuery.data ?? [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold">Pre-Advice &amp; Gate Queue</h1>
          <p className="text-xs text-slate-500">
            Expected arrivals from transporters/CHAs and live trucks waiting at the survey lane
          </p>
        </div>
        <Link
          href="/gate-in"
          className="rounded-lg bg-[#E88B2A] px-3.5 py-2 text-xs font-semibold text-[#0A1628] hover:opacity-95"
        >
          Open Gate In
        </Link>
      </div>

      {/* Live Survey Lane Queue */}
      <div className="rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="inline-flex items-center gap-2 text-sm font-semibold">
            <CalendarClock className="h-4 w-4 text-[#E88B2A]" />
            Waiting at Survey Lane ({queue.length})
          </h2>
          {queue.length >= 4 && (
            <span className="rounded-md border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
              Queue long — Quick Survey recommended
            </span>
          )}
        </div>
        {queue.length === 0 ? (
          <p className="py-4 text-center text-xs text-slate-400">No trucks currently waiting for survey.</p>
        ) : (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {queue.map((q) => (
              <div
                key={q.visit_id}
                className="flex items-center justify-between gap-2 rounded-lg border border-slate-100 bg-[#F9F7F3] p-3 text-xs dark:border-slate-800 dark:bg-slate-800/60"
              >
                <div className="min-w-0">
                  <div className="font-mono-code font-bold">{formatContainerNo(q.container_no)}</div>
                  <div className="truncate text-[11px] text-slate-500">
                    {q.in_truck || '—'} · {q.line_name ?? '—'} · {q.wait_minutes ?? 0}m wait
                  </div>
                </div>
                <Link
                  href={`/gate-in?visit=${encodeURIComponent(q.visit_id)}`}
                  className="shrink-0 rounded-lg bg-[#0A1628] px-2.5 py-1 text-[11px] font-semibold text-white"
                >
                  Open
                </Link>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Create Pre-Advice */}
      <form
        onSubmit={handleCreate}
        className="space-y-3 rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
      >
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold">Add Pre-Advice</h2>
          {msg && (
            <span className={`text-xs ${msg.kind === 'ok' ? 'text-emerald-700' : 'text-red-600'}`}>
              {msg.text}
            </span>
          )}
        </div>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          <select
            value={kind}
            onChange={(e) => setKind(e.target.value as 'return' | 'pickup')}
            className="h-10 rounded-lg border border-[#E2DBD0] bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-800"
          >
            <option value="return">Empty Return (Gate In)</option>
            <option value="pickup">Pickup (Gate Out)</option>
          </select>
          <div>
            <input
              required
              value={containerNo}
              onChange={(e) => setContainerNo(e.target.value.toUpperCase())}
              placeholder="Container no (e.g. MSKU4834521)"
              className="font-mono-code h-10 w-full rounded-lg border border-[#E2DBD0] px-3 text-xs outline-none focus:border-[#0A1628] dark:border-slate-700 dark:bg-slate-800"
            />
            {containerNo.length >= 10 && (
              <p className={`mt-0.5 text-[10px] ${iso.valid ? 'text-emerald-700' : 'text-red-600'}`}>
                {iso.message}
              </p>
            )}
          </div>
          <input
            value={truckNo}
            onChange={(e) => setTruckNo(e.target.value.toUpperCase())}
            placeholder="Truck no (e.g. GJ12AT5432)"
            className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] px-3 text-xs outline-none focus:border-[#0A1628] dark:border-slate-700 dark:bg-slate-800"
          />
          <select
            value={lineId}
            onChange={(e) => setLineId(e.target.value)}
            className="h-10 rounded-lg border border-[#E2DBD0] bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-800"
          >
            <option value="">Shipping line (optional)</option>
            {lines.map((l) => (
              <option key={l.id} value={l.id}>{l.name}</option>
            ))}
          </select>
          <input
            value={driverName}
            onChange={(e) => setDriverName(e.target.value)}
            placeholder="Driver name"
            className="h-10 rounded-lg border border-[#E2DBD0] px-3 text-xs outline-none focus:border-[#0A1628] dark:border-slate-700 dark:bg-slate-800"
          />
          <input
            value={driverMobile}
            onChange={(e) => setDriverMobile(e.target.value)}
            placeholder="Driver mobile"
            className="h-10 rounded-lg border border-[#E2DBD0] px-3 text-xs outline-none focus:border-[#0A1628] dark:border-slate-700 dark:bg-slate-800"
          />
          <select
            value={partyId}
            onChange={(e) => setPartyId(e.target.value)}
            className="h-10 rounded-lg border border-[#E2DBD0] bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-800"
          >
            <option value="">Exporter / Transporter (optional)</option>
            {otherParties.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
          <button
            type="submit"
            className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg bg-[#0A1628] px-4 text-xs font-semibold text-white hover:opacity-95 dark:bg-[#E88B2A] dark:text-[#0A1628]"
          >
            <Plus className="h-3.5 w-3.5" /> Save Pre-Advice
          </button>
        </div>
      </form>

      {/* Pre-Advice List */}
      <div className="overflow-hidden rounded-xl border border-[#E2DBD0] bg-white dark:border-slate-800 dark:bg-slate-900">
        {rows.length === 0 ? (
          <EmptyTableState
            title="No pre-advices yet"
            description="Add an expected return above to speed up Gate In."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E2DBD0] bg-slate-50 dark:border-slate-800 dark:bg-slate-800/70">
                <tr>
                  <th className="px-3 py-2 font-semibold">Container</th>
                  <th className="px-3 py-2 font-semibold">Kind</th>
                  <th className="px-3 py-2 font-semibold">Truck</th>
                  <th className="px-3 py-2 font-semibold">Line</th>
                  <th className="px-3 py-2 font-semibold">Status</th>
                  <th className="px-3 py-2 font-semibold">Created (IST)</th>
                  <th className="px-3 py-2 text-right font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {rows.map((r) => (
                  <tr key={r.id} className="hover:bg-amber-50/40 dark:hover:bg-slate-800/40">
                    <td className="font-mono-code px-3 py-2 font-semibold">
                      {formatContainerNo(r.container_no)}
                    </td>
                    <td className="px-3 py-2 capitalize">{r.kind}</td>
                    <td className="font-mono-code px-3 py-2">{r.truck_no ?? '—'}</td>
                    <td className="px-3 py-2">{r.line?.short_name ?? r.line?.name ?? '—'}</td>
                    <td className="px-3 py-2"><StatusChip status={r.status} /></td>
                    <td className="font-mono-code px-3 py-2 text-slate-500">
                      {formatIstDateTime(r.created_at)}
                    </td>
                    <td className="px-3 py-2 text-right">
                      {r.status === 'pending' ? (
                        <div className="inline-flex items-center gap-1.5">
                          {r.kind === 'return' && (
                            <Link
                              href={`/gate-in?preadvice=${encodeURIComponent(r.id)}`}
                              className="rounded-md bg-[#E88B2A] px-2.5 py-1 text-[11px] font-semibold text-[#0A1628]"
                            >
                              Use
                            </Link>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleCancel(r.id)}
                            className="inline-flex items-center gap-1 rounded-md border border-red-200 px-2 py-1 text-[11px] font-medium text-red-700 hover:bg-red-50"
                          >
                            <XCircle className="h-3 w-3" /> Cancel
                          </button>
                        </div>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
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
