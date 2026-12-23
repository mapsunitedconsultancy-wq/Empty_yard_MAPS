'use client';

import { useState, type FormEvent } from 'react';
import { Plus } from 'lucide-react';
import { useDepotSession } from '@/components/providers';
import { EmptyTableState, ErrorBanner, PageSkeleton } from '@/components/ui/enterprise-states';
import { StatusChip } from '@/components/ui/status-chip';
import { useGateMasters, useRepoOrders } from '@/lib/data';
import { syncSend } from '@/lib/sync';

export default function RepositioningPage() {
  const { activeDepotId } = useDepotSession();
  const repoQuery = useRepoOrders(activeDepotId);
  const mastersQuery = useGateMasters(activeDepotId);

  const [number, setNumber] = useState('');
  const [lineId, setLineId] = useState('');
  const [port, setPort] = useState('Mundra');
  const [vessel, setVessel] = useState('');
  const [sizeType, setSizeType] = useState('40HC');
  const [qty, setQty] = useState(1);
  const [note, setNote] = useState<string | null>(null);

  const lines = (mastersQuery.data?.parties ?? []).filter((p) => p.kind === 'line');

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    if (!activeDepotId || !number.trim() || !lineId || !port.trim()) return;
    await syncSend(
      'repo.create',
      { number: number.trim().toUpperCase(), line_id: lineId, port: port.trim(), vessel: vessel.trim() || null, size_type: sizeType, grade: 'ANY', qty },
      { depotId: activeDepotId }
    );
    setNumber('');
    setVessel('');
    setNote('Repositioning order saved on device.');
  }

  if (repoQuery.isLoading) return <PageSkeleton title="Repositioning" />;
  if (repoQuery.error) {
    return (
      <ErrorBanner
        message="Unable to load repositioning orders."
        onRetry={() => void repoQuery.refetch()}
      />
    );
  }

  const rows = repoQuery.data ?? [];

  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-display text-2xl font-bold">Repositioning Orders</h1>
        <p className="text-xs text-slate-500">Evacuate empty stock to Kandla, Mundra, or feeder vessels</p>
      </div>

      {note && <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800">{note}</div>}

      <form onSubmit={handleCreate} className="grid grid-cols-1 gap-2.5 rounded-xl border border-[#E2DBD0] bg-white p-4 sm:grid-cols-2 lg:grid-cols-6 dark:border-slate-800 dark:bg-slate-900">
        <input required value={number} onChange={(e) => setNumber(e.target.value)} placeholder="Repo no" className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800" />
        <select required value={lineId} onChange={(e) => setLineId(e.target.value)} className="h-10 rounded-lg border border-[#E2DBD0] bg-white px-2 text-xs dark:border-slate-700 dark:bg-slate-800">
          <option value="">Shipping line</option>
          {lines.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select>
        <input required value={port} onChange={(e) => setPort(e.target.value)} placeholder="Port (Mundra / Kandla)" className="h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800" />
        <input value={vessel} onChange={(e) => setVessel(e.target.value)} placeholder="Vessel (optional)" className="h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800" />
        <div className="flex gap-2">
          <input value={sizeType} onChange={(e) => setSizeType(e.target.value)} className="font-mono-code h-10 flex-1 rounded-lg border border-[#E2DBD0] px-2 text-xs dark:border-slate-700 dark:bg-slate-800" />
          <input type="number" min={1} value={qty} onChange={(e) => setQty(Number(e.target.value) || 1)} className="font-mono-code h-10 w-16 rounded-lg border border-[#E2DBD0] px-2 text-xs dark:border-slate-700 dark:bg-slate-800" />
        </div>
        <button type="submit" className="inline-flex h-10 items-center justify-center gap-1 rounded-lg bg-[#E88B2A] px-3 text-xs font-semibold text-[#0A1628]">
          <Plus className="h-3.5 w-3.5" /> Add
        </button>
      </form>

      <div className="overflow-hidden rounded-xl border border-[#E2DBD0] bg-white dark:border-slate-800 dark:bg-slate-900">
        {rows.length === 0 ? (
          <EmptyTableState title="No repositioning orders yet" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E2DBD0] bg-slate-50 dark:border-slate-800 dark:bg-slate-800/70">
                <tr>
                  <th className="px-3 py-2 font-semibold">Number</th>
                  <th className="px-3 py-2 font-semibold">Line</th>
                  <th className="px-3 py-2 font-semibold">Port / Vessel</th>
                  <th className="px-3 py-2 font-semibold">Type / Sent</th>
                  <th className="px-3 py-2 font-semibold">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td className="font-mono-code px-3 py-2 font-semibold">{r.number}</td>
                    <td className="px-3 py-2">{r.line?.short_name ?? r.line?.name ?? '—'}</td>
                    <td className="px-3 py-2">{r.port}{r.vessel ? ` · ${r.vessel}` : ''}</td>
                    <td className="font-mono-code px-3 py-2">{r.size_type} · {r.sent}/{r.qty}</td>
                    <td className="px-3 py-2"><StatusChip status={r.status} /></td>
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
