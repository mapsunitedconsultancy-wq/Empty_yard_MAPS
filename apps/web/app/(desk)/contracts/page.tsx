'use client';

import { useMemo, useState, type FormEvent } from 'react';
import { FileCheck2, Plus, Search, X } from 'lucide-react';
import { useDepotSession } from '@/components/providers';
import { EmptyTableState, ErrorBanner, PageSkeleton } from '@/components/ui/enterprise-states';
import { StatusChip } from '@/components/ui/status-chip';
import { useContracts, useGateMasters } from '@/lib/data';
import { isEndingSoon, istDateKey } from '@/lib/domain/dates';
import { formatLineDisplayName } from '@/lib/domain/lines';
import { formatInrFromPaise } from '@/lib/domain/money';
import { formatIstDdMmYyyy } from '@/lib/domain/release-letter';
import { syncSend } from '@/lib/sync';

export default function ContractsPage() {
  const { activeDepotId } = useDepotSession();
  const cQuery = useContracts(activeDepotId);
  const mastersQuery = useGateMasters(activeDepotId);

  const [showDrawer, setShowDrawer] = useState(false);
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [search, setSearch] = useState('');

  const [partyId, setPartyId] = useState('');
  const [name, setName] = useState('');
  const [validFrom, setValidFrom] = useState('');
  const [validTo, setValidTo] = useState('');
  const [free20, setFree20] = useState('');
  const [free40, setFree40] = useState('');
  const [limitRupees, setLimitRupees] = useState('');
  const [damageRecoveryAllowed, setDamageRecoveryAllowed] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const lines = (mastersQuery.data?.parties ?? []).filter((p) => p.kind === 'line' || p.kind === 'lessor');
  const rows = cQuery.data ?? [];

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((c) => {
      if (statusFilter === 'active' && !c.active) return false;
      if (statusFilter === 'inactive' && c.active) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        (c.party?.short_name ?? c.party?.name ?? '').toLowerCase().includes(q)
      );
    });
  }, [rows, statusFilter, search]);

  const kpis = useMemo(() => {
    const active = rows.filter((r) => r.active).length;
    const dmgAllowed = rows.filter((r) => r.damage_recovery_allowed).length;
    const uniqueParties = new Set(rows.map((r) => r.party_id)).size;
    return { total: rows.length, active, dmgAllowed, uniqueParties };
  }, [rows]);

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    if (!activeDepotId || !partyId || !name.trim() || !validFrom) return;
    await syncSend(
      'contract.create',
      {
        party_id: partyId,
        name: name.trim(),
        valid_from: validFrom,
        valid_to: validTo || null,
        free_days: {
          '20': Math.max(0, Number(free20) || 0),
          '40': Math.max(0, Number(free40) || 0),
        },
        auto_approve_limit_paise: Math.max(0, Math.round((Number(limitRupees) || 0) * 100)),
        damage_recovery_allowed: damageRecoveryAllowed,
      },
      { depotId: activeDepotId }
    );
    setName('');
    setValidFrom('');
    setValidTo('');
    setFree20('');
    setFree40('');
    setLimitRupees('');
    setDamageRecoveryAllowed(false);
    setShowDrawer(false);
    setNote('Contract saved on device — non-overlapping dates checked by Postgres.');
  }

  if (cQuery.isLoading) return <PageSkeleton title="Line & Lessor Contracts" />;
  if (cQuery.error) {
    return (
      <ErrorBanner
        message="Unable to load contracts."
        onRetry={() => void cQuery.refetch()}
      />
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold">Line &amp; Lessor Contracts</h1>
          <p className="text-xs text-slate-500">
            Free storage days, M&amp;R auto-approval limits, damage recovery flags, and non-overlapping validity windows
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowDrawer((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#E88B2A] px-3.5 py-2 text-xs font-semibold text-[#0A1628] shadow-sm hover:bg-[#d97d1e]"
        >
          {showDrawer ? <X className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
          {showDrawer ? 'Close Form' : 'New Contract'}
        </button>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] font-medium text-slate-500">Total Contracts</div>
          <div className="font-mono-code mt-1 text-2xl font-bold">{kpis.total}</div>
        </div>
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] font-medium text-slate-500">Active</div>
          <div className="font-mono-code mt-1 text-2xl font-bold text-emerald-600">{kpis.active}</div>
        </div>
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] font-medium text-slate-500">Damage Recovery Allowed</div>
          <div className="font-mono-code mt-1 text-2xl font-bold text-blue-600">{kpis.dmgAllowed}</div>
        </div>
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] font-medium text-slate-500">Linked Parties</div>
          <div className="font-mono-code mt-1 text-2xl font-bold">{kpis.uniqueParties}</div>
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
          className="grid grid-cols-1 gap-2.5 rounded-xl border border-[#E88B2A]/40 bg-white p-4 shadow-sm sm:grid-cols-2 lg:grid-cols-4 dark:border-slate-800 dark:bg-slate-900"
        >
          <select
            required
            value={partyId}
            onChange={(e) => setPartyId(e.target.value)}
            className="h-10 rounded-lg border border-[#E2DBD0] bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
          >
            <option value="">Shipping line / lessor</option>
            {lines.map((l) => (
              <option key={l.id} value={l.id}>{formatLineDisplayName(l)}</option>
            ))}
          </select>
          <input
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Contract name"
            className="h-10 rounded-lg border border-[#E2DBD0] px-3 text-xs dark:border-slate-700 dark:bg-slate-800"
          />
          <input
            required
            type="date"
            value={validFrom}
            onChange={(e) => setValidFrom(e.target.value)}
            className="h-10 rounded-lg border border-[#E2DBD0] px-3 text-xs dark:border-slate-700 dark:bg-slate-800"
          />
          <input
            type="date"
            value={validTo}
            onChange={(e) => setValidTo(e.target.value)}
            className="h-10 rounded-lg border border-[#E2DBD0] px-3 text-xs dark:border-slate-700 dark:bg-slate-800"
          />
          <input
            type="number"
            min={0}
            value={free20}
            onChange={(e) => setFree20(e.target.value)}
            placeholder="Free days 20' (e.g. 7)"
            className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] px-3 text-xs dark:border-slate-700 dark:bg-slate-800"
          />
          <input
            type="number"
            min={0}
            value={free40}
            onChange={(e) => setFree40(e.target.value)}
            placeholder="Free days 40' (e.g. 7)"
            className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] px-3 text-xs dark:border-slate-700 dark:bg-slate-800"
          />
          <input
            type="number"
            min={0}
            value={limitRupees}
            onChange={(e) => setLimitRupees(e.target.value)}
            placeholder="M&R auto-approve limit (₹)"
            className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] px-3 text-xs dark:border-slate-700 dark:bg-slate-800"
          />
          <label className="flex h-10 items-center gap-2 rounded-lg border border-[#E2DBD0] px-3 text-xs dark:border-slate-700">
            <input
              type="checkbox"
              checked={damageRecoveryAllowed}
              onChange={(e) => setDamageRecoveryAllowed(e.target.checked)}
              className="h-4 w-4 accent-[#E88B2A]"
            />
            Damage recovery allowed
          </label>
          <div className="sm:col-span-2 lg:col-span-4 flex justify-end">
            <button
              type="submit"
              className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg bg-[#E88B2A] px-4 text-xs font-semibold text-[#0A1628]"
            >
              <FileCheck2 className="h-3.5 w-3.5" /> Save Contract
            </button>
          </div>
        </form>
      )}

      {/* Filters */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          {(['all', 'active', 'inactive'] as const).map((st) => (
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
            placeholder="Search contract or party..."
            className="h-9 w-full rounded-lg border border-[#E2DBD0] bg-white pr-3 pl-8 text-xs dark:border-slate-700 dark:bg-slate-900"
          />
        </div>
      </div>

      {/* Table */}
      <div className="overflow-hidden rounded-xl border border-[#E2DBD0] bg-white dark:border-slate-800 dark:bg-slate-900">
        {filtered.length === 0 ? (
          <EmptyTableState title="No contracts configured" description="Add a line or lessor contract above." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E2DBD0] bg-slate-50 dark:border-slate-800 dark:bg-slate-800/70">
                <tr>
                  <th className="px-3 py-2 font-semibold">Line / Lessor</th>
                  <th className="px-3 py-2 font-semibold">Contract</th>
                  <th className="px-3 py-2 font-semibold">Validity</th>
                  <th className="px-3 py-2 font-semibold">Free Days (20&apos; / 40&apos;)</th>
                  <th className="px-3 py-2 text-right font-semibold">M&amp;R Auto Limit</th>
                  <th className="px-3 py-2 font-semibold">Damage Recovery</th>
                  <th className="px-3 py-2 font-semibold">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filtered.map((c) => {
                  const fromFmt = formatIstDdMmYyyy(c.valid_from) || c.valid_from;
                  const toFmt = c.valid_to ? formatIstDdMmYyyy(c.valid_to) || c.valid_to : 'Open';
                  const endingSoon = c.active && c.valid_to && isEndingSoon(c.valid_to, istDateKey(new Date()), 3);
                  return (
                  <tr key={c.id}>
                    <td className="px-3 py-2 font-semibold">{formatLineDisplayName(c.party)}</td>
                    <td className="px-3 py-2">{c.name}</td>
                    <td className="px-3 py-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono-code">{fromFmt} → {toFmt}</span>
                        {endingSoon && (
                          <span className="whitespace-nowrap rounded-md border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                            Ends {toFmt}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="font-mono-code px-3 py-2">
                      20&apos;: {c.free_days['20'] ?? 0}d · 40&apos;: {c.free_days['40'] ?? 0}d
                    </td>
                    <td className="font-mono-code px-3 py-2 text-right tabular-nums">
                      {formatInrFromPaise(c.auto_approve_limit_paise)}
                    </td>
                    <td className="px-3 py-2">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          c.damage_recovery_allowed
                            ? 'bg-emerald-50 text-emerald-700'
                            : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {c.damage_recovery_allowed ? 'Allowed' : 'No'}
                      </span>
                    </td>
                    <td className="px-3 py-2"><StatusChip status={c.active ? 'Active' : 'Inactive'} /></td>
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
