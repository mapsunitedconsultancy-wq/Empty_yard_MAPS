'use client';

import { useMemo, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { ArrowRight, Plus, Printer, Search, Ship, X } from 'lucide-react';
import { useDepotSession } from '@/components/providers';
import { EmptyTableState, ErrorBanner, PageSkeleton } from '@/components/ui/enterprise-states';
import { StatusChip } from '@/components/ui/status-chip';
import { useGateMasters, useRepoOrders } from '@/lib/data';
import { formatIstDateTime } from '@/lib/domain/dates';
import { syncSend } from '@/lib/sync';

export default function RepositioningPage() {
  const { activeDepotId } = useDepotSession();
  const repoQuery = useRepoOrders(activeDepotId);
  const mastersQuery = useGateMasters(activeDepotId);

  const [showDrawer, setShowDrawer] = useState(false);
  const [statusFilter, setStatusFilter] = useState<'all' | 'open' | 'completed' | 'cancelled'>('all');
  const [search, setSearch] = useState('');

  const [number, setNumber] = useState('');
  const [lineId, setLineId] = useState('');
  const [port, setPort] = useState('');
  const [vessel, setVessel] = useState('');
  const [voyage, setVoyage] = useState('');
  const [sizeType, setSizeType] = useState('');
  const [qty, setQty] = useState(1);
  const [note, setNote] = useState<string | null>(null);

  const lines = (mastersQuery.data?.parties ?? []).filter((p) => p.kind === 'line');
  const rows = repoQuery.data ?? [];

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (!q) return true;
      return (
        r.number.toLowerCase().includes(q) ||
        r.port.toLowerCase().includes(q) ||
        (r.vessel ?? '').toLowerCase().includes(q) ||
        (r.line?.short_name ?? r.line?.name ?? '').toLowerCase().includes(q)
      );
    });
  }, [rows, statusFilter, search]);

  const kpis = useMemo(() => {
    const active = rows.filter((r) => r.status === 'open').length;
    const totalOrdered = rows.reduce((sum, r) => sum + r.qty, 0);
    const totalSent = rows.reduce((sum, r) => sum + r.sent, 0);
    return { active, totalOrdered, totalSent, balance: Math.max(0, totalOrdered - totalSent) };
  }, [rows]);

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    if (!activeDepotId || !number.trim() || !lineId || !port.trim() || !sizeType.trim()) return;
    await syncSend(
      'repo.create',
      {
        number: number.trim().toUpperCase(),
        line_id: lineId,
        port: port.trim(),
        vessel: vessel.trim() || null,
        voyage: voyage.trim() || null,
        size_type: sizeType.trim().toUpperCase(),
        grade: 'ANY',
        qty,
      },
      { depotId: activeDepotId }
    );
    setNumber('');
    setPort('');
    setVessel('');
    setVoyage('');
    setSizeType('');
    setShowDrawer(false);
    setNote('Repositioning order saved on device — syncing to Supabase.');
  }

  if (repoQuery.isLoading) return <PageSkeleton title="Repositioning Orders" />;
  if (repoQuery.error) {
    return (
      <ErrorBanner
        message="Unable to load repositioning orders."
        onRetry={() => void repoQuery.refetch()}
      />
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold">Repositioning Orders</h1>
          <p className="text-xs text-slate-500">
            Bulk empty stock evacuation orders to destination ports and feeder vessels
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowDrawer((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#E88B2A] px-3.5 py-2 text-xs font-semibold text-[#0A1628] shadow-sm hover:bg-[#d97d1e]"
        >
          {showDrawer ? <X className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
          {showDrawer ? 'Close Form' : 'New Repo Order'}
        </button>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] font-medium text-slate-500">Active Orders</div>
          <div className="font-mono-code mt-1 text-2xl font-bold">{kpis.active}</div>
        </div>
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] font-medium text-slate-500">Total Ordered</div>
          <div className="font-mono-code mt-1 text-2xl font-bold">{kpis.totalOrdered}</div>
        </div>
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] font-medium text-slate-500">Sent Out</div>
          <div className="font-mono-code mt-1 text-2xl font-bold text-emerald-600">{kpis.totalSent}</div>
        </div>
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] font-medium text-slate-500">Balance Remaining</div>
          <div className="font-mono-code mt-1 text-2xl font-bold text-amber-600">{kpis.balance}</div>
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
          onSubmit={handleCreate}
          className="grid grid-cols-1 gap-2.5 rounded-xl border border-[#E88B2A]/40 bg-white p-4 shadow-sm sm:grid-cols-2 lg:grid-cols-7 dark:border-slate-800 dark:bg-slate-900"
        >
          <input
            required
            value={number}
            onChange={(e) => setNumber(e.target.value)}
            placeholder="Repo order no"
            className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs uppercase dark:border-slate-700 dark:bg-slate-800"
          />
          <select
            required
            value={lineId}
            onChange={(e) => setLineId(e.target.value)}
            className="h-10 rounded-lg border border-[#E2DBD0] bg-white px-2 text-xs dark:border-slate-700 dark:bg-slate-800"
          >
            <option value="">Shipping line</option>
            {lines.map((l) => (
              <option key={l.id} value={l.id}>{l.name}</option>
            ))}
          </select>
          <input
            required
            value={port}
            onChange={(e) => setPort(e.target.value)}
            placeholder="Destination port"
            className="h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
          />
          <input
            value={vessel}
            onChange={(e) => setVessel(e.target.value)}
            placeholder="Vessel (optional)"
            className="h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
          />
          <input
            value={voyage}
            onChange={(e) => setVoyage(e.target.value)}
            placeholder="Voyage (optional)"
            className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs uppercase dark:border-slate-700 dark:bg-slate-800"
          />
          <div className="flex gap-2">
            <input
              required
              value={sizeType}
              onChange={(e) => setSizeType(e.target.value)}
              placeholder="Size (e.g. 40HC)"
              className="font-mono-code h-10 flex-1 rounded-lg border border-[#E2DBD0] px-2 text-xs uppercase dark:border-slate-700 dark:bg-slate-800"
            />
            <input
              type="number"
              min={1}
              value={qty}
              onChange={(e) => setQty(Number(e.target.value) || 1)}
              className="font-mono-code h-10 w-16 rounded-lg border border-[#E2DBD0] px-2 text-xs dark:border-slate-700 dark:bg-slate-800"
            />
          </div>
          <button
            type="submit"
            className="inline-flex h-10 items-center justify-center gap-1 rounded-lg bg-[#E88B2A] px-3 text-xs font-semibold text-[#0A1628]"
          >
            <Plus className="h-3.5 w-3.5" /> Save Order
          </button>
        </form>
      )}

      {/* Filters */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          {(['all', 'open', 'completed', 'cancelled'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`rounded-full px-3 py-1 text-[11px] font-semibold capitalize ${
                statusFilter === st
                  ? 'bg-[#0A1628] text-white dark:bg-[#E88B2A] dark:text-[#0A1628]'
                  : 'border border-[#E2DBD0] bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
              }`}
            >
              {st}
            </button>
          ))}
        </div>
        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search order, port, vessel..."
            className="h-9 w-full rounded-lg border border-[#E2DBD0] bg-white pr-3 pl-8 text-xs dark:border-slate-700 dark:bg-slate-900"
          />
        </div>
      </div>

      {/* 2-Column Repositioning Cards Grid */}
      {filtered.length === 0 ? (
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
          <EmptyTableState title="No repositioning orders yet" description="Create a repositioning order above to dispatch stock." />
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {filtered.map((r) => {
            const pct = r.qty > 0 ? Math.min(100, Math.round((r.sent / r.qty) * 100)) : 0;
            const balance = Math.max(0, r.qty - r.sent);
            return (
              <div
                key={r.id}
                className="flex flex-col justify-between rounded-xl border border-[#E2DBD0] bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#0A1628] text-[#E88B2A]">
                        <Ship className="h-4 w-4" />
                      </div>
                      <div>
                        <div className="font-mono-code text-sm font-bold">{r.number}</div>
                        <div className="text-xs text-slate-500">{r.line?.short_name ?? r.line?.name ?? '—'}</div>
                      </div>
                    </div>
                    <StatusChip status={r.status} />
                  </div>

                  <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                    <span className="font-semibold">Port: {r.port}</span>
                    {r.vessel && <span>· Vessel: {r.vessel}{r.voyage ? ` / ${r.voyage}` : ''}</span>}
                    <span className="font-mono-code rounded bg-slate-100 px-1.5 py-0.5 text-[11px] dark:bg-slate-800">
                      {r.size_type} · {r.grade}
                    </span>
                  </div>

                  {r.cut_off_at && (
                    <div className="font-mono-code mt-1 text-[11px] text-slate-400">
                      Cut-off: {formatIstDateTime(r.cut_off_at)}
                    </div>
                  )}

                  <div className="mt-3">
                    <div className="mb-1 flex items-center justify-between text-[11px]">
                      <span className="text-slate-500">Dispatched: {r.sent} / {r.qty}</span>
                      <span className="font-mono-code font-semibold text-amber-700 dark:text-amber-400">
                        Balance: {balance}
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                      <div className="h-full bg-[#E88B2A] transition-all" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                </div>

                <div className="mt-4 flex flex-wrap items-center justify-end gap-2 border-t border-[#E2DBD0] pt-3 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#E2DBD0] px-2.5 py-1.5 text-[11px] font-medium hover:border-[#E88B2A] dark:border-slate-700"
                  >
                    <Printer className="h-3 w-3" /> Print Load List
                  </button>
                  <Link
                    href="/gate-out"
                    className="inline-flex items-center gap-1 rounded-lg bg-[#E88B2A] px-3 py-1.5 text-[11px] font-semibold text-[#0A1628]"
                  >
                    Gate Out <ArrowRight className="h-3 w-3" />
                  </Link>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
