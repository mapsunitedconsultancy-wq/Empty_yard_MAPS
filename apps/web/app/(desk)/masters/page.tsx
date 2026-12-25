'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { Plus, PowerOff } from 'lucide-react';
import { useDepotSession } from '@/components/providers';
import { EmptyTableState, ErrorBanner, PageSkeleton } from '@/components/ui/enterprise-states';
import { StatusChip } from '@/components/ui/status-chip';
import { useMastersData } from '@/lib/data';
import { normalizeTruckNo } from '@/lib/domain/iso6346';
import { formatInrFromPaise } from '@/lib/domain/money';
import { syncSend } from '@/lib/sync';

type MasterTab =
  | 'container_type'
  | 'truck'
  | 'driver'
  | 'damage_code'
  | 'repair_method'
  | 'wash_type'
  | 'equipment';

export default function MastersPage() {
  const { activeDepotId } = useDepotSession();
  const q = useMastersData(activeDepotId);
  const [tab, setTab] = useState<MasterTab>('container_type');
  const [note, setNote] = useState<string | null>(null);

  const [f1, setF1] = useState('');
  const [f2, setF2] = useState('');
  const [f3, setF3] = useState('');
  const [f4, setF4] = useState('');

  async function handleUpsert(e: FormEvent) {
    e.preventDefault();
    if (!activeDepotId) return;

    let data: Record<string, unknown> = {};
    if (tab === 'container_type') {
      data = {
        iso_code: f1.trim().toUpperCase(),
        label: f2.trim() || f1.trim().toUpperCase(),
        size_ft: Number(f3) || 20,
        type_group: (f4.trim() || 'GP').toUpperCase(),
        teu: Number(f3) === 40 || Number(f3) === 45 ? 2 : 1,
      };
    } else if (tab === 'truck') {
      data = { truck_no: normalizeTruckNo(f1), transporter_id: f2 || null };
    } else if (tab === 'driver') {
      data = { name: f1.trim(), mobile: f2.trim() || null, licence_no: f3.trim() || null, transporter_id: f4 || null };
    } else if (tab === 'damage_code' || tab === 'repair_method') {
      data = { code: f1.trim().toUpperCase(), name: f2.trim(), default_rate_paise: Math.round((Number(f3) || 0) * 100) };
    } else if (tab === 'wash_type') {
      data = {
        code: f1.trim().toUpperCase(),
        name: f2.trim(),
        default_rate_paise: Math.round((Number(f3) || 0) * 100),
        upgrades_grade: f4.trim().toUpperCase() || null,
      };
    } else if (tab === 'equipment') {
      data = {
        code: f1.trim().toUpperCase(),
        name: f2.trim(),
        kind: (f3.trim() || 'ECH').toUpperCase(),
        hour_meter: Number(f4) || 0,
      };
    }

    await syncSend('master.upsert', { entity: tab, data }, { depotId: activeDepotId });
    setF1('');
    setF2('');
    setF3('');
    setF4('');
    setNote(`Saved ${tab} via master.upsert.`);
  }

  async function handleDeactivate(entity: MasterTab, id: string) {
    if (!activeDepotId) return;
    await syncSend('master.deactivate', { entity, id }, { depotId: activeDepotId });
    setNote('Master record deactivated (never deleted).');
  }

  if (q.error) {
    return <ErrorBanner message="Unable to load masters data." onRetry={() => void q.refetch()} />;
  }
  if (q.isLoading || !q.data) return <PageSkeleton title="Masters Directory" />;

  const m = q.data;
  const transporters = m.parties.filter((p) => p.kind === 'transporter');

  const tabs: Array<{ key: MasterTab; label: string; count: number }> = [
    { key: 'container_type', label: 'ISO Types', count: m.containerTypes.length },
    { key: 'truck', label: 'Trucks', count: m.trucks.length },
    { key: 'driver', label: 'Drivers', count: m.drivers.length },
    { key: 'damage_code', label: 'Damage Codes', count: m.damageCodes.length },
    { key: 'repair_method', label: 'Repair Methods', count: m.repairMethods.length },
    { key: 'wash_type', label: 'Wash Types', count: m.washTypes.length },
    { key: 'equipment', label: 'Equipment', count: m.equipment.length },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold">Masters</h1>
          <p className="text-xs text-slate-500">
            ISO container types, trucks, drivers, M&amp;R codes, wash types, and yard equipment
          </p>
        </div>
        <Link href="/parties" className="inline-flex h-9 items-center rounded-lg border border-[#E2DBD0] bg-white px-3 text-xs font-semibold hover:border-[#E88B2A] dark:border-slate-700 dark:bg-slate-900">
          Manage Parties &amp; Owner Codes →
        </Link>
      </div>

      {note && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200">
          {note}
        </div>
      )}

      <div className="flex flex-wrap gap-1.5">
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => { setTab(t.key); setF1(''); setF2(''); setF3(''); setF4(''); }}
            className={
              tab === t.key
                ? 'rounded-lg bg-[#0A1628] px-3 py-1.5 text-xs font-semibold text-white'
                : 'rounded-lg border border-[#E2DBD0] bg-white px-3 py-1.5 text-xs text-slate-700 hover:border-[#E88B2A] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
            }
          >
            {t.label} <span className="font-mono-code opacity-75">({t.count})</span>
          </button>
        ))}
      </div>

      <form onSubmit={handleUpsert} className="grid grid-cols-1 gap-2.5 rounded-xl border border-[#E2DBD0] bg-white p-4 sm:grid-cols-5 dark:border-slate-800 dark:bg-slate-900">
        {tab === 'container_type' && (
          <>
            <input required value={f1} onChange={(e) => setF1(e.target.value)} placeholder="ISO code (22G1)" className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs uppercase dark:border-slate-700 dark:bg-slate-800" />
            <input value={f2} onChange={(e) => setF2(e.target.value)} placeholder="Label (20' GP)" className="h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800" />
            <select value={f3} onChange={(e) => setF3(e.target.value)} className="h-10 rounded-lg border border-[#E2DBD0] bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800">
              <option value="20">20 ft (1 TEU)</option>
              <option value="40">40 ft (2 TEU)</option>
              <option value="45">45 ft (2 TEU)</option>
            </select>
            <select value={f4} onChange={(e) => setF4(e.target.value)} className="h-10 rounded-lg border border-[#E2DBD0] bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800">
              <option value="GP">GP</option>
              <option value="HC">HC</option>
              <option value="RF">RF</option>
              <option value="OT">OT</option>
              <option value="FR">FR</option>
              <option value="TK">TK</option>
            </select>
          </>
        )}
        {tab === 'truck' && (
          <>
            <input required value={f1} onChange={(e) => setF1(e.target.value)} placeholder="Truck no (e.g. XX00XX0000)" className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs uppercase sm:col-span-2 dark:border-slate-700 dark:bg-slate-800" />
            <select value={f2} onChange={(e) => setF2(e.target.value)} className="h-10 rounded-lg border border-[#E2DBD0] bg-white px-2.5 text-xs sm:col-span-2 dark:border-slate-700 dark:bg-slate-800">
              <option value="">Transporter (optional)</option>
              {transporters.map((tr) => <option key={tr.id} value={tr.id}>{tr.short_name ?? tr.name}</option>)}
            </select>
          </>
        )}
        {tab === 'driver' && (
          <>
            <input required value={f1} onChange={(e) => setF1(e.target.value)} placeholder="Driver full name" className="h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800" />
            <input value={f2} onChange={(e) => setF2(e.target.value)} placeholder="Mobile" className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800" />
            <input value={f3} onChange={(e) => setF3(e.target.value)} placeholder="Licence no" className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800" />
            <select value={f4} onChange={(e) => setF4(e.target.value)} className="h-10 rounded-lg border border-[#E2DBD0] bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800">
              <option value="">Transporter (optional)</option>
              {transporters.map((tr) => <option key={tr.id} value={tr.id}>{tr.short_name ?? tr.name}</option>)}
            </select>
          </>
        )}
        {(tab === 'damage_code' || tab === 'repair_method') && (
          <>
            <input required value={f1} onChange={(e) => setF1(e.target.value)} placeholder="Code" className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs uppercase dark:border-slate-700 dark:bg-slate-800" />
            <input required value={f2} onChange={(e) => setF2(e.target.value)} placeholder="Name / description" className="h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs sm:col-span-2 dark:border-slate-700 dark:bg-slate-800" />
            <input type="number" min={0} value={f3} onChange={(e) => setF3(e.target.value)} placeholder="Default rate (₹)" className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800" />
          </>
        )}
        {tab === 'wash_type' && (
          <>
            <input required value={f1} onChange={(e) => setF1(e.target.value)} placeholder="Code (WATER)" className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs uppercase dark:border-slate-700 dark:bg-slate-800" />
            <input required value={f2} onChange={(e) => setF2(e.target.value)} placeholder="Name" className="h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800" />
            <input type="number" min={0} value={f3} onChange={(e) => setF3(e.target.value)} placeholder="Default rate (₹)" className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800" />
            <input value={f4} onChange={(e) => setF4(e.target.value)} placeholder="Upgrades grade (A/B)" className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs uppercase dark:border-slate-700 dark:bg-slate-800" />
          </>
        )}
        {tab === 'equipment' && (
          <>
            <input required value={f1} onChange={(e) => setF1(e.target.value)} placeholder="Code (ECH-01)" className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs uppercase dark:border-slate-700 dark:bg-slate-800" />
            <input value={f2} onChange={(e) => setF2(e.target.value)} placeholder="Display name" className="h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800" />
            <select value={f3} onChange={(e) => setF3(e.target.value)} className="h-10 rounded-lg border border-[#E2DBD0] bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800">
              <option value="ECH">ECH</option>
              <option value="RS">Reach Stacker (RS)</option>
              <option value="TR">Trailer / Tractor (TR)</option>
              <option value="FLT">Forklift (FLT)</option>
              <option value="OTHER">OTHER</option>
            </select>
            <input type="number" min={0} step="0.1" value={f4} onChange={(e) => setF4(e.target.value)} placeholder="Hour meter" className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800" />
          </>
        )}
        <button type="submit" className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg bg-[#E88B2A] px-4 text-xs font-semibold text-[#0A1628]">
          <Plus className="h-3.5 w-3.5" /> Save Master
        </button>
      </form>

      <div className="overflow-hidden rounded-xl border border-[#E2DBD0] bg-white dark:border-slate-800 dark:bg-slate-900">
        {tab === 'container_type' && (
          m.containerTypes.length === 0 ? <EmptyTableState title="No ISO types configured" /> : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#E2DBD0] bg-slate-50 dark:border-slate-800 dark:bg-slate-800/70">
                  <tr>
                    <th className="px-3 py-2 font-semibold">ISO Code</th>
                    <th className="px-3 py-2 font-semibold">Label</th>
                    <th className="px-3 py-2 font-semibold">Size / Group</th>
                    <th className="px-3 py-2 font-semibold">TEU</th>
                    <th className="px-3 py-2 font-semibold">Status</th>
                    <th className="px-3 py-2 text-right font-semibold">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {m.containerTypes.map((r) => (
                    <tr key={r.id}>
                      <td className="font-mono-code px-3 py-2 font-semibold">{r.iso_code}</td>
                      <td className="px-3 py-2">{r.label}</td>
                      <td className="font-mono-code px-3 py-2">{r.size_ft}&apos; {r.type_group}</td>
                      <td className="font-mono-code px-3 py-2">{r.teu}</td>
                      <td className="px-3 py-2"><StatusChip status={r.active ? 'active' : 'cancelled'} /></td>
                      <td className="px-3 py-2 text-right">
                        {r.active && <button type="button" onClick={() => void handleDeactivate('container_type', r.id)} className="inline-flex items-center gap-1 rounded border border-red-200 px-2 py-1 text-[11px] text-red-700"><PowerOff className="h-3 w-3" /> Deactivate</button>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        )}

        {tab === 'truck' && (
          m.trucks.length === 0 ? <EmptyTableState title="No trucks registered" /> : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#E2DBD0] bg-slate-50 dark:border-slate-800 dark:bg-slate-800/70">
                  <tr>
                    <th className="px-3 py-2 font-semibold">Truck No</th>
                    <th className="px-3 py-2 font-semibold">Transporter</th>
                    <th className="px-3 py-2 font-semibold">Status</th>
                    <th className="px-3 py-2 text-right font-semibold">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {m.trucks.map((r) => (
                    <tr key={r.id}>
                      <td className="font-mono-code px-3 py-2 font-semibold">{r.truck_no}</td>
                      <td className="px-3 py-2">{r.transporter?.short_name ?? r.transporter?.name ?? '—'}</td>
                      <td className="px-3 py-2"><StatusChip status={r.active ? 'active' : 'cancelled'} /></td>
                      <td className="px-3 py-2 text-right">
                        {r.active && <button type="button" onClick={() => void handleDeactivate('truck', r.id)} className="inline-flex items-center gap-1 rounded border border-red-200 px-2 py-1 text-[11px] text-red-700"><PowerOff className="h-3 w-3" /> Deactivate</button>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        )}

        {tab === 'driver' && (
          m.drivers.length === 0 ? <EmptyTableState title="No drivers registered" /> : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#E2DBD0] bg-slate-50 dark:border-slate-800 dark:bg-slate-800/70">
                  <tr>
                    <th className="px-3 py-2 font-semibold">Name</th>
                    <th className="px-3 py-2 font-semibold">Mobile / Licence</th>
                    <th className="px-3 py-2 font-semibold">Transporter</th>
                    <th className="px-3 py-2 font-semibold">Status</th>
                    <th className="px-3 py-2 text-right font-semibold">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {m.drivers.map((r) => (
                    <tr key={r.id}>
                      <td className="px-3 py-2 font-medium">{r.name}</td>
                      <td className="font-mono-code px-3 py-2">{r.mobile ?? '—'} · {r.licence_no ?? '—'}</td>
                      <td className="px-3 py-2">{r.transporter?.short_name ?? r.transporter?.name ?? '—'}</td>
                      <td className="px-3 py-2"><StatusChip status={r.active ? 'active' : 'cancelled'} /></td>
                      <td className="px-3 py-2 text-right">
                        {r.active && <button type="button" onClick={() => void handleDeactivate('driver', r.id)} className="inline-flex items-center gap-1 rounded border border-red-200 px-2 py-1 text-[11px] text-red-700"><PowerOff className="h-3 w-3" /> Deactivate</button>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        )}

        {(tab === 'damage_code' || tab === 'repair_method') && (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E2DBD0] bg-slate-50 dark:border-slate-800 dark:bg-slate-800/70">
                <tr>
                  <th className="px-3 py-2 font-semibold">Code</th>
                  <th className="px-3 py-2 font-semibold">Name</th>
                  <th className="px-3 py-2 text-right font-semibold">Default Rate</th>
                  <th className="px-3 py-2 font-semibold">Status</th>
                  <th className="px-3 py-2 text-right font-semibold">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {(tab === 'damage_code' ? m.damageCodes : m.repairMethods).map((r) => (
                  <tr key={r.id}>
                    <td className="font-mono-code px-3 py-2 font-semibold">{r.code}</td>
                    <td className="px-3 py-2">{r.name}</td>
                    <td className="font-mono-code px-3 py-2 text-right tabular-nums">{formatInrFromPaise(r.default_rate_paise)}</td>
                    <td className="px-3 py-2"><StatusChip status={r.active ? 'active' : 'cancelled'} /></td>
                    <td className="px-3 py-2 text-right">
                      {r.active && <button type="button" onClick={() => void handleDeactivate(tab, r.id)} className="inline-flex items-center gap-1 rounded border border-red-200 px-2 py-1 text-[11px] text-red-700"><PowerOff className="h-3 w-3" /> Deactivate</button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {tab === 'wash_type' && (
          m.washTypes.length === 0 ? <EmptyTableState title="No wash types configured" /> : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#E2DBD0] bg-slate-50 dark:border-slate-800 dark:bg-slate-800/70">
                  <tr>
                    <th className="px-3 py-2 font-semibold">Code</th>
                    <th className="px-3 py-2 font-semibold">Name</th>
                    <th className="px-3 py-2 text-right font-semibold">Default Rate</th>
                    <th className="px-3 py-2 font-semibold">Upgrades Grade</th>
                    <th className="px-3 py-2 font-semibold">Status</th>
                    <th className="px-3 py-2 text-right font-semibold">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {m.washTypes.map((r) => (
                    <tr key={r.id}>
                      <td className="font-mono-code px-3 py-2 font-semibold">{r.code}</td>
                      <td className="px-3 py-2">{r.name}</td>
                      <td className="font-mono-code px-3 py-2 text-right tabular-nums">{formatInrFromPaise(r.default_rate_paise)}</td>
                      <td className="font-mono-code px-3 py-2">{r.upgrades_grade ?? '—'}</td>
                      <td className="px-3 py-2"><StatusChip status={r.active ? 'active' : 'cancelled'} /></td>
                      <td className="px-3 py-2 text-right">
                        {r.active && <button type="button" onClick={() => void handleDeactivate('wash_type', r.id)} className="inline-flex items-center gap-1 rounded border border-red-200 px-2 py-1 text-[11px] text-red-700"><PowerOff className="h-3 w-3" /> Deactivate</button>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        )}

        {tab === 'equipment' && (
          m.equipment.length === 0 ? <EmptyTableState title="No equipment registered" /> : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#E2DBD0] bg-slate-50 dark:border-slate-800 dark:bg-slate-800/70">
                  <tr>
                    <th className="px-3 py-2 font-semibold">Code</th>
                    <th className="px-3 py-2 font-semibold">Name</th>
                    <th className="px-3 py-2 font-semibold">Kind</th>
                    <th className="px-3 py-2 text-right font-semibold">Hour Meter</th>
                    <th className="px-3 py-2 font-semibold">Status</th>
                    <th className="px-3 py-2 text-right font-semibold">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {m.equipment.map((r) => (
                    <tr key={r.id}>
                      <td className="font-mono-code px-3 py-2 font-semibold">{r.code}</td>
                      <td className="px-3 py-2">{r.name || '—'}</td>
                      <td className="font-mono-code px-3 py-2">{r.kind}</td>
                      <td className="font-mono-code px-3 py-2 text-right tabular-nums">{r.hour_meter}</td>
                      <td className="px-3 py-2"><StatusChip status={r.active ? 'active' : 'cancelled'} /></td>
                      <td className="px-3 py-2 text-right">
                        {r.active && <button type="button" onClick={() => void handleDeactivate('equipment', r.id)} className="inline-flex items-center gap-1 rounded border border-red-200 px-2 py-1 text-[11px] text-red-700"><PowerOff className="h-3 w-3" /> Deactivate</button>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        )}
      </div>
    </div>
  );
}
