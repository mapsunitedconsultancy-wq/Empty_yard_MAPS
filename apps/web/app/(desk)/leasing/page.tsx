'use client';

import { useMemo, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { ArrowRight, Plus, Search, X, XCircle } from 'lucide-react';
import { useDepotSession } from '@/components/providers';
import { EmptyTableState, ErrorBanner, PageSkeleton } from '@/components/ui/enterprise-states';
import { StatusChip } from '@/components/ui/status-chip';
import { useGateMasters, useLeasingAuthorities } from '@/lib/data';
import { syncSend } from '@/lib/sync';

export default function LeasingPage() {
  const { activeDepotId } = useDepotSession();
  const authQuery = useLeasingAuthorities(activeDepotId);
  const mastersQuery = useGateMasters(activeDepotId);

  const [showDrawer, setShowDrawer] = useState(false);
  const [kindFilter, setKindFilter] = useState<'all' | 'off_hire' | 'on_hire'>('all');
  const [search, setSearch] = useState('');

  const [kind, setKind] = useState<'off_hire' | 'on_hire'>('off_hire');
  const [number, setNumber] = useState('');
  const [lessorId, setLessorId] = useState('');
  const [lesseeId, setLesseeId] = useState('');
  const [sizeType, setSizeType] = useState('20');
  const [qty, setQty] = useState(1);
  const [validTill, setValidTill] = useState('');
  const [note, setNote] = useState<string | null>(null);

  const parties = mastersQuery.data?.parties ?? [];
  const rows = authQuery.data ?? [];

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (kindFilter !== 'all' && r.kind !== kindFilter) return false;
      if (!q) return true;
      return (
        r.number.toLowerCase().includes(q) ||
        (r.lessor?.name ?? '').toLowerCase().includes(q) ||
        (r.lessee?.name ?? '').toLowerCase().includes(q)
      );
    });
  }, [rows, kindFilter, search]);

  const kpis = useMemo(() => {
    const offHire = rows.filter((r) => r.kind === 'off_hire').length;
    const onHire = rows.filter((r) => r.kind === 'on_hire').length;
    const openBalance = rows
      .filter((r) => r.status === 'open' || r.status === 'partial')
      .reduce((sum, r) => sum + Math.max(0, r.qty - r.used), 0);
    return { total: rows.length, offHire, onHire, openBalance };
  }, [rows]);

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    if (!activeDepotId || !number.trim() || !lessorId || !validTill) return;
    await syncSend(
      'leasing.authority_create',
      {
        kind,
        number: number.trim().toUpperCase(),
        lessor_id: lessorId,
        lessee_id: lesseeId || null,
        size_type: sizeType,
        qty,
        valid_till: validTill,
      },
      { depotId: activeDepotId }
    );
    setNumber('');
    setLesseeId('');
    setShowDrawer(false);
    setNote('Leasing authority saved on device — syncing to Supabase.');
  }

  async function handleCancel(id: string) {
    if (!activeDepotId) return;
    await syncSend('leasing.authority_cancel', { authority_id: id }, { depotId: activeDepotId });
    setNote('Cancellation queued.');
  }

  if (authQuery.isLoading) return <PageSkeleton title="Off-hire & On-hire Authorities" />;
  if (authQuery.error) {
    return (
      <ErrorBanner
        message="Unable to load leasing authorities."
        onRetry={() => void authQuery.refetch()}
      />
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold">Off-hire &amp; On-hire Authorities</h1>
          <p className="text-xs text-slate-500">
            Manage lessor turn-in (off-hire) and pickup (on-hire) authorities and track remaining unit balances
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/gate-in"
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2DBD0] bg-white px-3 py-2 text-xs font-semibold hover:border-[#E88B2A] dark:border-slate-700 dark:bg-slate-900"
          >
            Receive Off-hire at Gate <ArrowRight className="h-3.5 w-3.5" />
          </Link>
          <button
            type="button"
            onClick={() => setShowDrawer((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#E88B2A] px-3.5 py-2 text-xs font-semibold text-[#0A1628] shadow-sm hover:bg-[#d97d1e]"
          >
            {showDrawer ? <X className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
            {showDrawer ? 'Close Form' : 'New Authority'}
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] font-medium text-slate-500">Total Authorities</div>
          <div className="font-mono-code mt-1 text-2xl font-bold">{kpis.total}</div>
        </div>
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] font-medium text-slate-500">Off-hire</div>
          <div className="font-mono-code mt-1 text-2xl font-bold text-blue-600">{kpis.offHire}</div>
        </div>
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] font-medium text-slate-500">On-hire</div>
          <div className="font-mono-code mt-1 text-2xl font-bold text-emerald-600">{kpis.onHire}</div>
        </div>
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] font-medium text-slate-500">Open Balance Units</div>
          <div className="font-mono-code mt-1 text-2xl font-bold text-amber-600">{kpis.openBalance}</div>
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
          <select
            value={kind}
            onChange={(e) => setKind(e.target.value as 'off_hire' | 'on_hire')}
            className="h-10 rounded-lg border border-[#E2DBD0] bg-white px-2 text-xs dark:border-slate-700 dark:bg-slate-800"
          >
            <option value="off_hire">Off-hire</option>
            <option value="on_hire">On-hire</option>
          </select>
          <input
            required
            value={number}
            onChange={(e) => setNumber(e.target.value)}
            placeholder="Authority no"
            className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs uppercase dark:border-slate-700 dark:bg-slate-800"
          />
          <select
            required
            value={lessorId}
            onChange={(e) => setLessorId(e.target.value)}
            className="h-10 rounded-lg border border-[#E2DBD0] bg-white px-2 text-xs dark:border-slate-700 dark:bg-slate-800"
          >
            <option value="">Lessor / Line</option>
            {parties.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
          <select
            value={lesseeId}
            onChange={(e) => setLesseeId(e.target.value)}
            className="h-10 rounded-lg border border-[#E2DBD0] bg-white px-2 text-xs dark:border-slate-700 dark:bg-slate-800"
          >
            <option value="">Lessee (optional)</option>
            {parties.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
          <div className="flex gap-2">
            <select
              value={sizeType}
              onChange={(e) => setSizeType(e.target.value)}
              className="h-10 flex-1 rounded-lg border border-[#E2DBD0] bg-white px-2 text-xs dark:border-slate-700 dark:bg-slate-800"
            >
              <option value="20">20&apos;</option>
              <option value="40">40&apos;</option>
              <option value="40HC">40&apos;HC</option>
            </select>
            <input
              type="number"
              min={1}
              value={qty}
              onChange={(e) => setQty(Number(e.target.value) || 1)}
              className="font-mono-code h-10 w-16 rounded-lg border border-[#E2DBD0] px-2 text-xs dark:border-slate-700 dark:bg-slate-800"
            />
          </div>
          <input
            required
            type="date"
            value={validTill}
            onChange={(e) => setValidTill(e.target.value)}
            className="h-10 rounded-lg border border-[#E2DBD0] px-2 text-xs dark:border-slate-700 dark:bg-slate-800"
          />
          <button
            type="submit"
            className="inline-flex h-10 items-center justify-center gap-1 rounded-lg bg-[#E88B2A] px-3 text-xs font-semibold text-[#0A1628]"
          >
            <Plus className="h-3.5 w-3.5" /> Save Authority
          </button>
        </form>
      )}

      {/* Filters */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          {(
            [
              { id: 'all', label: 'All' },
              { id: 'off_hire', label: 'Off-hire' },
              { id: 'on_hire', label: 'On-hire' },
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setKindFilter(f.id)}
              className={`rounded-full px-3 py-1 text-[11px] font-semibold ${
                kindFilter === f.id
                  ? 'bg-[#0A1628] text-white dark:bg-[#E88B2A] dark:text-[#0A1628]'
                  : 'border border-[#E2DBD0] bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search authority or lessor..."
            className="h-9 w-full rounded-lg border border-[#E2DBD0] bg-white pr-3 pl-8 text-xs dark:border-slate-700 dark:bg-slate-900"
          />
        </div>
      </div>

      {/* Table */}
      <div className="overflow-hidden rounded-xl border border-[#E2DBD0] bg-white dark:border-slate-800 dark:bg-slate-900">
        {filtered.length === 0 ? (
          <EmptyTableState title="No leasing authorities yet" description="Create an off-hire or on-hire authority above." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E2DBD0] bg-slate-50 dark:border-slate-800 dark:bg-slate-800/70">
                <tr>
                  <th className="px-3 py-2 font-semibold">Authority No.</th>
                  <th className="px-3 py-2 font-semibold">Kind</th>
                  <th className="px-3 py-2 font-semibold">Lessor / Lessee</th>
                  <th className="px-3 py-2 font-semibold">Type</th>
                  <th className="px-3 py-2 font-semibold">Processed / Total</th>
                  <th className="px-3 py-2 font-semibold">Valid Till</th>
                  <th className="px-3 py-2 font-semibold">Status</th>
                  <th className="px-3 py-2 text-right font-semibold">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filtered.map((r) => {
                  const pct = r.qty > 0 ? Math.min(100, Math.round((r.used / r.qty) * 100)) : 0;
                  return (
                    <tr key={r.id}>
                      <td className="font-mono-code px-3 py-2 font-semibold">{r.number}</td>
                      <td className="px-3 py-2">
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                            r.kind === 'off_hire'
                              ? 'bg-blue-50 text-blue-700'
                              : 'bg-emerald-50 text-emerald-700'
                          }`}
                        >
                          {r.kind.replace('_', '-')}
                        </span>
                      </td>
                      <td className="px-3 py-2">
                        <div>{r.lessor?.short_name ?? r.lessor?.name ?? '—'}</div>
                        {r.lessee?.name && <div className="text-[11px] text-slate-400">Lessee: {r.lessee.short_name ?? r.lessee.name}</div>}
                      </td>
                      <td className="font-mono-code px-3 py-2">{r.size_type}&apos;</td>
                      <td className="px-3 py-2">
                        <div className="flex items-center gap-2">
                          <div className="h-1.5 w-20 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
                            <div className="h-full bg-[#E88B2A]" style={{ width: `${pct}%` }} />
                          </div>
                          <span className="font-mono-code text-[11px]">{r.used}/{r.qty}</span>
                        </div>
                      </td>
                      <td className="font-mono-code px-3 py-2">{r.valid_till}</td>
                      <td className="px-3 py-2"><StatusChip status={r.status} /></td>
                      <td className="px-3 py-2 text-right">
                        {(r.status === 'open' || r.status === 'partial') && (
                          <button
                            type="button"
                            onClick={() => void handleCancel(r.id)}
                            className="inline-flex items-center gap-1 rounded border border-red-200 px-2 py-1 text-[11px] text-red-700"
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
    </div>
  );
}
