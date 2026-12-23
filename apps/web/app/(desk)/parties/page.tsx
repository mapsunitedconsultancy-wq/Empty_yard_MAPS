'use client';

import { useState, type FormEvent } from 'react';
import { Building2, Plus, PowerOff } from 'lucide-react';
import { useDepotSession } from '@/components/providers';
import { EmptyTableState, ErrorBanner, PageSkeleton } from '@/components/ui/enterprise-states';
import { StatusChip } from '@/components/ui/status-chip';
import { usePartiesFull } from '@/lib/data';
import { isValidGstin } from '@/lib/domain/iso6346';
import { syncSend } from '@/lib/sync';

type PartyKind = 'line' | 'lessor' | 'consignee' | 'exporter' | 'cha' | 'transporter';

export default function PartiesPage() {
  const { activeDepotId } = useDepotSession();
  const q = usePartiesFull(activeDepotId);

  const [kindFilter, setKindFilter] = useState<'all' | PartyKind>('all');
  const [kind, setKind] = useState<PartyKind>('line');
  const [name, setName] = useState('');
  const [shortName, setShortName] = useState('');
  const [gstin, setGstin] = useState('');
  const [stateCode, setStateCode] = useState('24');
  const [creditDays, setCreditDays] = useState('30');
  const [address, setAddress] = useState('');

  const [ownerPartyId, setOwnerPartyId] = useState('');
  const [ownerCode, setOwnerCode] = useState('');

  const [note, setNote] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  async function handleSaveParty(e: FormEvent) {
    e.preventDefault();
    if (!activeDepotId || !name.trim()) return;
    const cleanGstin = gstin.trim().toUpperCase();
    if (cleanGstin && !isValidGstin(cleanGstin)) {
      setErrMsg('Invalid GSTIN format. Expected 15-character Indian GSTIN (e.g. 24AABCU9603R1ZM).');
      return;
    }
    setErrMsg(null);
    await syncSend(
      'master.upsert',
      {
        entity: 'party',
        data: {
          kind,
          name: name.trim(),
          short_name: shortName.trim() || null,
          gstin: cleanGstin || null,
          state_code: cleanGstin ? cleanGstin.slice(0, 2) : stateCode.trim() || '24',
          address: address.trim(),
          credit_days: Number(creditDays) || 0,
        },
      },
      { depotId: activeDepotId }
    );
    setName('');
    setShortName('');
    setGstin('');
    setAddress('');
    setNote('Party record queued via master.upsert.');
  }

  async function handleAddOwnerCode(e: FormEvent) {
    e.preventDefault();
    if (!activeDepotId || !ownerPartyId) return;
    const clean = ownerCode.trim().toUpperCase();
    if (!/^[A-Z]{4}$/.test(clean)) {
      setErrMsg('Owner code must be exactly 4 uppercase letters (e.g. MSKU, MSCU).');
      return;
    }
    setErrMsg(null);
    await syncSend(
      'master.upsert',
      {
        entity: 'line_owner_code',
        data: { party_id: ownerPartyId, owner_code: clean },
      },
      { depotId: activeDepotId }
    );
    setOwnerCode('');
    setNote(`Owner prefix ${clean} mapped for Gate In auto-fill.`);
  }

  async function handleDeactivate(entity: 'party' | 'line_owner_code', id: string) {
    if (!activeDepotId) return;
    await syncSend('master.deactivate', { entity, id }, { depotId: activeDepotId });
    setNote('Deactivation queued (records are never hard-deleted).');
  }

  if (q.isLoading) return <PageSkeleton title="Parties & Owner Codes" />;
  if (q.error) {
    return <ErrorBanner message="Unable to load parties directory." onRetry={() => void q.refetch()} />;
  }

  const allParties = q.data?.parties ?? [];
  const ownerCodes = q.data?.ownerCodes ?? [];
  const filtered = kindFilter === 'all' ? allParties : allParties.filter((p) => p.kind === kindFilter);
  const lines = allParties.filter((p) => p.kind === 'line' && p.active);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-display text-2xl font-bold">Parties &amp; Owner Codes</h1>
        <p className="text-xs text-slate-500">
          Shipping lines, lessors, consignees, exporters, CHAs, transporters, and 4-letter ISO owner prefixes
        </p>
      </div>

      {note && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200">
          {note}
        </div>
      )}
      {errMsg && <ErrorBanner message={errMsg} />}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <form onSubmit={handleSaveParty} className="space-y-3 rounded-xl border border-[#E2DBD0] bg-white p-4 lg:col-span-2 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-sm font-semibold">Add Party</div>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            <select value={kind} onChange={(e) => setKind(e.target.value as PartyKind)} className="h-10 rounded-lg border border-[#E2DBD0] bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800">
              <option value="line">Shipping Line</option>
              <option value="lessor">Lessor</option>
              <option value="consignee">Consignee</option>
              <option value="exporter">Exporter</option>
              <option value="cha">CHA</option>
              <option value="transporter">Transporter</option>
            </select>
            <input required value={name} onChange={(e) => setName(e.target.value)} placeholder="Legal / trading name" className="h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs sm:col-span-2 dark:border-slate-700 dark:bg-slate-800" />
            <input value={shortName} onChange={(e) => setShortName(e.target.value)} placeholder="Short name (e.g. MAERSK)" className="h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800" />
            <input value={gstin} onChange={(e) => setGstin(e.target.value.toUpperCase())} placeholder="GSTIN (15 chars)" maxLength={15} className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs uppercase dark:border-slate-700 dark:bg-slate-800" />
            <div className="grid grid-cols-2 gap-1.5">
              <input value={stateCode} onChange={(e) => setStateCode(e.target.value)} placeholder="State" maxLength={2} className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800" />
              <input type="number" min={0} value={creditDays} onChange={(e) => setCreditDays(e.target.value)} placeholder="Credit d" className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800" />
            </div>
            <input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Billing address" className="h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs sm:col-span-2 dark:border-slate-700 dark:bg-slate-800" />
            <button type="submit" className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg bg-[#E88B2A] px-4 text-xs font-semibold text-[#0A1628]">
              <Building2 className="h-3.5 w-3.5" /> Save Party
            </button>
          </div>
        </form>

        <form onSubmit={handleAddOwnerCode} className="space-y-3 rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-sm font-semibold">Map Owner Code (ISO Prefix)</div>
          <select required value={ownerPartyId} onChange={(e) => setOwnerPartyId(e.target.value)} className="h-10 w-full rounded-lg border border-[#E2DBD0] bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800">
            <option value="">Select shipping line</option>
            {lines.map((l) => (
              <option key={l.id} value={l.id}>{l.short_name ?? l.name}</option>
            ))}
          </select>
          <input required value={ownerCode} onChange={(e) => setOwnerCode(e.target.value.toUpperCase())} placeholder="4-letter code (e.g. MSKU)" maxLength={4} className="font-mono-code h-10 w-full rounded-lg border border-[#E2DBD0] px-2.5 text-xs uppercase dark:border-slate-700 dark:bg-slate-800" />
          <button type="submit" className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-lg bg-[#0A1628] px-4 text-xs font-semibold text-white">
            <Plus className="h-3.5 w-3.5" /> Add Prefix ({ownerCodes.length})
          </button>
        </form>
      </div>

      <div className="overflow-hidden rounded-xl border border-[#E2DBD0] bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2DBD0] px-4 py-3 dark:border-slate-800">
          <div className="text-sm font-semibold">Parties ({filtered.length})</div>
          <select value={kindFilter} onChange={(e) => setKindFilter(e.target.value as 'all' | PartyKind)} className="h-8 rounded-lg border border-[#E2DBD0] bg-white px-2 text-xs dark:border-slate-700 dark:bg-slate-800">
            <option value="all">All kinds</option>
            <option value="line">line</option>
            <option value="lessor">lessor</option>
            <option value="consignee">consignee</option>
            <option value="exporter">exporter</option>
            <option value="cha">cha</option>
            <option value="transporter">transporter</option>
          </select>
        </div>
        {filtered.length === 0 ? (
          <EmptyTableState title="No parties found" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E2DBD0] bg-slate-50 dark:border-slate-800 dark:bg-slate-800/70">
                <tr>
                  <th className="px-3 py-2 font-semibold">Name</th>
                  <th className="px-3 py-2 font-semibold">Kind</th>
                  <th className="px-3 py-2 font-semibold">GSTIN / State</th>
                  <th className="px-3 py-2 text-right font-semibold">Credit Days</th>
                  <th className="px-3 py-2 font-semibold">Status</th>
                  <th className="px-3 py-2 text-right font-semibold">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filtered.map((p) => (
                  <tr key={p.id}>
                    <td className="px-3 py-2">
                      <div className="font-medium">{p.name}</div>
                      {p.short_name && <div className="text-[11px] text-slate-500">{p.short_name}</div>}
                    </td>
                    <td className="font-mono-code px-3 py-2 uppercase">{p.kind}</td>
                    <td className="font-mono-code px-3 py-2">{p.gstin ?? '—'} · {p.state_code}</td>
                    <td className="font-mono-code px-3 py-2 text-right tabular-nums">{p.credit_days}</td>
                    <td className="px-3 py-2"><StatusChip status={p.active ? 'active' : 'cancelled'} /></td>
                    <td className="px-3 py-2 text-right">
                      {p.active && (
                        <button type="button" onClick={() => void handleDeactivate('party', p.id)} className="inline-flex items-center gap-1 rounded border border-red-200 px-2 py-1 text-[11px] text-red-700">
                          <PowerOff className="h-3 w-3" /> Deactivate
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="overflow-hidden rounded-xl border border-[#E2DBD0] bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="border-b border-[#E2DBD0] px-4 py-3 text-sm font-semibold dark:border-slate-800">
          Line Owner Codes ({ownerCodes.length})
        </div>
        <div className="flex flex-wrap gap-2 p-4">
          {ownerCodes.length === 0 ? (
            <span className="text-xs text-slate-500">No owner prefixes mapped yet.</span>
          ) : (
            ownerCodes.map((oc) => (
              <div key={oc.id} className="inline-flex items-center gap-2 rounded-lg border border-[#E2DBD0] bg-slate-50 px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800">
                <span className="font-mono-code font-bold">{oc.owner_code}</span>
                <span className="text-slate-500">{oc.party?.short_name ?? oc.party?.name ?? '—'}</span>
                {oc.active && (
                  <button type="button" onClick={() => void handleDeactivate('line_owner_code', oc.id)} className="text-red-600" title="Deactivate">
                    ×
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
