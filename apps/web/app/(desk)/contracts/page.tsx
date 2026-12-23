'use client';

import { useState, type FormEvent } from 'react';
import { Plus } from 'lucide-react';
import { useDepotSession } from '@/components/providers';
import { EmptyTableState, ErrorBanner, PageSkeleton } from '@/components/ui/enterprise-states';
import { StatusChip } from '@/components/ui/status-chip';
import { useContracts, useGateMasters } from '@/lib/data';
import { formatInrFromPaise } from '@/lib/domain/money';
import { syncSend } from '@/lib/sync';

export default function ContractsPage() {
  const { activeDepotId } = useDepotSession();
  const cQuery = useContracts(activeDepotId);
  const mastersQuery = useGateMasters(activeDepotId);

  const [partyId, setPartyId] = useState('');
  const [name, setName] = useState('');
  const [validFrom, setValidFrom] = useState('');
  const [validTo, setValidTo] = useState('');
  const [free20, setFree20] = useState(7);
  const [free40, setFree40] = useState(7);
  const [limitRupees, setLimitRupees] = useState(1500);
  const [note, setNote] = useState<string | null>(null);

  const lines = (mastersQuery.data?.parties ?? []).filter((p) => p.kind === 'line' || p.kind === 'lessor');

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
        free_days: { '20': free20, '40': free40 },
        auto_approve_limit_paise: Math.round(limitRupees * 100),
      },
      { depotId: activeDepotId }
    );
    setName('');
    setNote('Contract saved on device — non-overlapping dates checked by Postgres.');
  }

  if (cQuery.isLoading) return <PageSkeleton title="Line Contracts" />;
  if (cQuery.error) {
    return (
      <ErrorBanner
        message="Unable to load contracts."
        onRetry={() => void cQuery.refetch()}
      />
    );
  }

  const rows = cQuery.data ?? [];

  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-display text-2xl font-bold">Line Contracts</h1>
        <p className="text-xs text-slate-500">Free storage days, M&amp;R auto-approval limits, and non-overlapping validity windows</p>
      </div>

      {note && <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800">{note}</div>}

      <form onSubmit={handleCreate} className="grid grid-cols-1 gap-2.5 rounded-xl border border-[#E2DBD0] bg-white p-4 sm:grid-cols-2 lg:grid-cols-4 dark:border-slate-800 dark:bg-slate-900">
        <select required value={partyId} onChange={(e) => setPartyId(e.target.value)} className="h-10 rounded-lg border border-[#E2DBD0] bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800">
          <option value="">Shipping line / lessor</option>
          {lines.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select>
        <input required value={name} onChange={(e) => setName(e.target.value)} placeholder="Contract name" className="h-10 rounded-lg border border-[#E2DBD0] px-3 text-xs dark:border-slate-700 dark:bg-slate-800" />
        <input required type="date" value={validFrom} onChange={(e) => setValidFrom(e.target.value)} className="h-10 rounded-lg border border-[#E2DBD0] px-3 text-xs dark:border-slate-700 dark:bg-slate-800" />
        <input type="date" value={validTo} onChange={(e) => setValidTo(e.target.value)} className="h-10 rounded-lg border border-[#E2DBD0] px-3 text-xs dark:border-slate-700 dark:bg-slate-800" />
        <input type="number" min={0} value={free20} onChange={(e) => setFree20(Number(e.target.value) || 0)} placeholder="Free days 20'" className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] px-3 text-xs dark:border-slate-700 dark:bg-slate-800" />
        <input type="number" min={0} value={free40} onChange={(e) => setFree40(Number(e.target.value) || 0)} placeholder="Free days 40'" className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] px-3 text-xs dark:border-slate-700 dark:bg-slate-800" />
        <input type="number" min={0} value={limitRupees} onChange={(e) => setLimitRupees(Number(e.target.value) || 0)} placeholder="Auto-approve limit (₹)" className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] px-3 text-xs dark:border-slate-700 dark:bg-slate-800" />
        <button type="submit" className="inline-flex h-10 items-center justify-center gap-1 rounded-lg bg-[#E88B2A] px-3 text-xs font-semibold text-[#0A1628]">
          <Plus className="h-3.5 w-3.5" /> Add Contract
        </button>
      </form>

      <div className="overflow-hidden rounded-xl border border-[#E2DBD0] bg-white dark:border-slate-800 dark:bg-slate-900">
        {rows.length === 0 ? (
          <EmptyTableState title="No contracts configured" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E2DBD0] bg-slate-50 dark:border-slate-800 dark:bg-slate-800/70">
                <tr>
                  <th className="px-3 py-2 font-semibold">Contract</th>
                  <th className="px-3 py-2 font-semibold">Line</th>
                  <th className="px-3 py-2 font-semibold">Validity</th>
                  <th className="px-3 py-2 font-semibold">Free Days</th>
                  <th className="px-3 py-2 text-right font-semibold">M&amp;R Auto Limit</th>
                  <th className="px-3 py-2 font-semibold">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {rows.map((c) => (
                  <tr key={c.id}>
                    <td className="px-3 py-2 font-semibold">{c.name}</td>
                    <td className="px-3 py-2">{c.party?.name ?? '—'}</td>
                    <td className="font-mono-code px-3 py-2">{c.valid_from} → {c.valid_to ?? 'Open'}</td>
                    <td className="font-mono-code px-3 py-2">20&apos;: {c.free_days['20'] ?? 0}d · 40&apos;: {c.free_days['40'] ?? 0}d</td>
                    <td className="font-mono-code px-3 py-2 text-right tabular-nums">{formatInrFromPaise(c.auto_approve_limit_paise)}</td>
                    <td className="px-3 py-2"><StatusChip status={c.active ? 'Active' : 'Inactive'} /></td>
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
