'use client';

import { useMemo, useState, type FormEvent } from 'react';
import Link from 'next/link';
import {
  FileText,
  MapPin,
  Plug,
  Plus,
  Search,
  ThermometerSnowflake,
  X,
} from 'lucide-react';
import { useDepotSession } from '@/components/providers';
import { EmptyTableState, ErrorBanner, PageSkeleton } from '@/components/ui/enterprise-states';
import { StatusChip } from '@/components/ui/status-chip';
import { useDailyStock, usePtiData } from '@/lib/data';
import { formatIstDateTime } from '@/lib/domain/dates';
import { formatContainerNo } from '@/lib/domain/iso6346';
import { syncSend } from '@/lib/sync';

const PLUG_SLOTS = Array.from({ length: 12 }, (_, idx) => `P-${String(idx + 1).padStart(2, '0')}`);

export default function ReeferPtiPage() {
  const { activeDepotId } = useDepotSession();
  const ptiQuery = usePtiData(activeDepotId);
  const stockQuery = useDailyStock(activeDepotId);

  const [showDrawer, setShowDrawer] = useState(false);
  const [visitId, setVisitId] = useState('');
  const [unitMake, setUnitMake] = useState('');
  const [setPoint, setSetPoint] = useState('');
  const [supplyAir, setSupplyAir] = useState('');
  const [returnAir, setReturnAir] = useState('');
  const [alarms, setAlarms] = useState('');
  const [result, setResult] = useState<'pass' | 'fail'>('pass');
  const [resultFilter, setResultFilter] = useState<'all' | 'pass' | 'fail'>('all');
  const [search, setSearch] = useState('');
  const [note, setNote] = useState<string | null>(null);

  const rows = ptiQuery.data ?? [];
  const stock = stockQuery.data ?? [];

  const stockByVisit = useMemo(() => {
    const map = new Map<string, (typeof stock)[number]>();
    for (const s of stock) map.set(s.visit_id, s);
    return map;
  }, [stock]);

  const sortedStock = useMemo(() => {
    return [...stock].sort((a, b) => {
      const aReefer = /r|rf/i.test(`${a.iso_code ?? ''}${a.type_group ?? ''}`) ? 0 : 1;
      const bReefer = /r|rf/i.test(`${b.iso_code ?? ''}${b.type_group ?? ''}`) ? 0 : 1;
      return aReefer - bReefer;
    });
  }, [stock]);

  const reeferCount = useMemo(
    () => stock.filter((s) => /r|rf/i.test(`${s.iso_code ?? ''}${s.type_group ?? ''}`)).length,
    [stock]
  );

  const latestByVisit = useMemo(() => {
    const active: typeof rows = [];
    const seen = new Set<string>();
    for (const r of rows) {
      if (!seen.has(r.visit_id) && stockByVisit.has(r.visit_id)) {
        seen.add(r.visit_id);
        active.push(r);
      }
    }
    return active.slice(0, 12);
  }, [rows, stockByVisit]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((p) => {
      if (resultFilter !== 'all' && p.result !== resultFilter) return false;
      if (!q) return true;
      const cNo = p.visit?.container?.number ?? '';
      return (
        cNo.toLowerCase().includes(q) ||
        (p.unit_make ?? '').toLowerCase().includes(q) ||
        (p.certificate_no ?? '').toLowerCase().includes(q)
      );
    });
  }, [rows, resultFilter, search]);

  async function handleRecord(e: FormEvent) {
    e.preventDefault();
    if (!activeDepotId || !visitId) return;
    await syncSend(
      'pti.record',
      {
        visit_id: visitId,
        unit_make: unitMake.trim(),
        set_point_c: setPoint.trim() === '' ? null : Number(setPoint),
        supply_air_c: supplyAir.trim() === '' ? null : Number(supplyAir),
        return_air_c: returnAir.trim() === '' ? null : Number(returnAir),
        alarms: alarms.trim(),
        result,
      },
      { depotId: activeDepotId }
    );
    setVisitId('');
    setUnitMake('');
    setSetPoint('');
    setSupplyAir('');
    setReturnAir('');
    setAlarms('');
    setShowDrawer(false);
    setNote('PTI check saved on device — certificate & charge generated on sync.');
  }

  if (ptiQuery.isLoading) return <PageSkeleton title="Reefer PTI & Plug Board" />;
  if (ptiQuery.error) {
    return <ErrorBanner message="Unable to load PTI checks." onRetry={() => void ptiQuery.refetch()} />;
  }

  const passCount = rows.filter((r) => r.result === 'pass').length;
  const failCount = rows.filter((r) => r.result === 'fail').length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold">Reefer PTI &amp; 12-Plug Board</h1>
          <p className="text-xs text-slate-500">
            Monitor reefer plug bays, pre-trip inspections, supply/return temperatures, alarms, and certificates
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowDrawer((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#E88B2A] px-3.5 py-2 text-xs font-semibold text-[#0A1628] shadow-sm hover:bg-[#d97d1e]"
        >
          {showDrawer ? <X className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
          {showDrawer ? 'Close Form' : 'Record PTI Check'}
        </button>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] font-medium text-slate-500">Reefers in Yard</div>
          <div className="font-mono-code mt-1 text-2xl font-bold">{reeferCount}</div>
        </div>
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] font-medium text-slate-500">PTI Passed</div>
          <div className="font-mono-code mt-1 text-2xl font-bold text-emerald-600">{passCount}</div>
        </div>
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] font-medium text-slate-500">PTI Failed</div>
          <div className="font-mono-code mt-1 text-2xl font-bold text-red-600">{failCount}</div>
        </div>
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] font-medium text-slate-500">Total Checks</div>
          <div className="font-mono-code mt-1 text-2xl font-bold">{rows.length}</div>
        </div>
      </div>

      {note && (
        <div className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-800">
          <span>{note}</span>
          <button type="button" onClick={() => setNote(null)} className="text-emerald-700 hover:underline">Dismiss</button>
        </div>
      )}

      {/* Record PTI Drawer */}
      {showDrawer && (
        <form
          onSubmit={handleRecord}
          className="grid grid-cols-1 gap-2.5 rounded-xl border border-[#E88B2A]/40 bg-white p-4 shadow-sm sm:grid-cols-2 lg:grid-cols-4 dark:border-slate-800 dark:bg-slate-900"
        >
          <select
            required
            value={visitId}
            onChange={(e) => setVisitId(e.target.value)}
            className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] bg-white px-2 text-xs dark:border-slate-700 dark:bg-slate-800"
          >
            <option value="">Select container</option>
            {sortedStock.map((b) => (
              <option key={b.visit_id} value={b.visit_id}>
                {formatContainerNo(b.container_no)} · {b.iso_code || b.type_group || '—'}
              </option>
            ))}
          </select>
          <input
            value={unitMake}
            onChange={(e) => setUnitMake(e.target.value)}
            placeholder="Unit make (e.g. Carrier / Thermo King)"
            className="h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
          />
          <div className="grid grid-cols-3 gap-1.5">
            <input
              type="number"
              step="0.1"
              value={setPoint}
              onChange={(e) => setSetPoint(e.target.value)}
              placeholder="Set °C"
              className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] px-2 text-xs dark:border-slate-700 dark:bg-slate-800"
            />
            <input
              type="number"
              step="0.1"
              value={supplyAir}
              onChange={(e) => setSupplyAir(e.target.value)}
              placeholder="Sup °C"
              className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] px-2 text-xs dark:border-slate-700 dark:bg-slate-800"
            />
            <input
              type="number"
              step="0.1"
              value={returnAir}
              onChange={(e) => setReturnAir(e.target.value)}
              placeholder="Ret °C"
              className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] px-2 text-xs dark:border-slate-700 dark:bg-slate-800"
            />
          </div>
          <select
            value={result}
            onChange={(e) => setResult(e.target.value as 'pass' | 'fail')}
            className="h-10 rounded-lg border border-[#E2DBD0] bg-white px-2 text-xs dark:border-slate-700 dark:bg-slate-800"
          >
            <option value="pass">Result: PASS</option>
            <option value="fail">Result: FAIL</option>
          </select>
          <input
            value={alarms}
            onChange={(e) => setAlarms(e.target.value)}
            placeholder="Alarms / fault codes (if any)"
            className="h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs sm:col-span-3 dark:border-slate-700 dark:bg-slate-800"
          />
          <button
            type="submit"
            className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg bg-[#E88B2A] px-4 text-xs font-semibold text-[#0A1628]"
          >
            <ThermometerSnowflake className="h-3.5 w-3.5" /> Save PTI Check
          </button>
        </form>
      )}

      {/* 12-Plug Board */}
      <div className="rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
            <Plug className="h-3.5 w-3.5 text-[#E88B2A]" /> 12-Plug Reefer Rack
          </div>
          <span className="font-mono-code text-[11px] text-slate-500">
            {latestByVisit.length} / 12 active
          </span>
        </div>
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
          {PLUG_SLOTS.map((plug, idx) => {
            const item = latestByVisit[idx];
            if (!item) {
              return (
                <button
                  key={plug}
                  type="button"
                  onClick={() => setShowDrawer(true)}
                  className="flex flex-col items-start justify-between rounded-lg border border-dashed border-[#E2DBD0] bg-[#FAF8F4] p-2.5 text-left transition hover:border-[#E88B2A] dark:border-slate-700 dark:bg-slate-800/40"
                >
                  <span className="font-mono-code text-[11px] font-bold text-slate-400">{plug}</span>
                  <span className="mt-2 text-[11px] font-medium text-slate-500">Free Plug</span>
                  <span className="mt-1 text-[10px] text-[#E88B2A]">+ Record PTI</span>
                </button>
              );
            }
            const st = stockByVisit.get(item.visit_id);
            return (
              <div
                key={plug}
                className={`flex flex-col justify-between rounded-lg border p-2.5 ${
                  item.result === 'pass'
                    ? 'border-emerald-200 bg-emerald-50/40 dark:border-emerald-900/50 dark:bg-emerald-950/20'
                    : 'border-red-200 bg-red-50/40 dark:border-red-900/50 dark:bg-red-950/20'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="font-mono-code text-[11px] font-bold text-slate-600 dark:text-slate-300">{plug}</span>
                  <StatusChip status={item.result} />
                </div>
                <div className="font-mono-code mt-1.5 text-xs font-bold">
                  {item.visit?.container?.number ? formatContainerNo(item.visit.container.number) : '—'}
                </div>
                <div className="font-mono-code text-[10px] text-slate-500">
                  {item.unit_make || '—'} · Set {item.set_point_c ?? '—'}°C
                </div>
                <div className="mt-2 flex items-center justify-between gap-1">
                  {st?.slot_code ? (
                    <Link
                      href={`/map?loc=${encodeURIComponent(st.slot_code)}`}
                      className="font-mono-code inline-flex items-center gap-0.5 text-[10px] text-slate-600 hover:text-[#E88B2A]"
                    >
                      <MapPin className="h-2.5 w-2.5" /> {st.slot_code}
                    </Link>
                  ) : (
                    <span className="text-[10px] text-slate-400">—</span>
                  )}
                  <a
                    href={`/api/docs/pti/${encodeURIComponent(item.id)}`}
                    target="_blank"
                    rel="noreferrer"
                    className="text-[10px] font-semibold text-[#0A1628] underline dark:text-slate-200"
                  >
                    Cert
                  </a>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          {(['all', 'pass', 'fail'] as const).map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => setResultFilter(f)}
              className={`rounded-full px-3 py-1 text-[11px] font-semibold uppercase ${
                resultFilter === f
                  ? 'bg-[#0A1628] text-white dark:bg-[#E88B2A] dark:text-[#0A1628]'
                  : 'border border-[#E2DBD0] bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
              }`}
            >
              {f}
            </button>
          ))}
        </div>
        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search container, unit make, cert..."
            className="h-9 w-full rounded-lg border border-[#E2DBD0] bg-white pr-3 pl-8 text-xs dark:border-slate-700 dark:bg-slate-900"
          />
        </div>
      </div>

      {/* PTI History Table */}
      <div className="overflow-hidden rounded-xl border border-[#E2DBD0] bg-white dark:border-slate-800 dark:bg-slate-900">
        {filtered.length === 0 ? (
          <EmptyTableState title="No PTI checks recorded yet" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E2DBD0] bg-slate-50 dark:border-slate-800 dark:bg-slate-800/70">
                <tr>
                  <th className="px-3 py-2 font-semibold">Container</th>
                  <th className="px-3 py-2 font-semibold">Unit Make</th>
                  <th className="px-3 py-2 font-semibold">Set / Sup / Ret (°C)</th>
                  <th className="px-3 py-2 font-semibold">Certificate</th>
                  <th className="px-3 py-2 font-semibold">Result</th>
                  <th className="px-3 py-2 font-semibold">Alarms</th>
                  <th className="px-3 py-2 font-semibold">Checked (IST)</th>
                  <th className="px-3 py-2 text-right font-semibold">Cert</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filtered.map((p) => (
                  <tr key={p.id}>
                    <td className="font-mono-code px-3 py-2 font-semibold">
                      {p.visit?.container?.number ? formatContainerNo(p.visit.container.number) : '—'}
                    </td>
                    <td className="px-3 py-2">{p.unit_make || '—'}</td>
                    <td className="font-mono-code px-3 py-2">
                      {p.set_point_c ?? '—'} / {p.supply_air_c ?? '—'} / {p.return_air_c ?? '—'}
                    </td>
                    <td className="font-mono-code px-3 py-2">{p.certificate_no ?? '—'}</td>
                    <td className="px-3 py-2"><StatusChip status={p.result} /></td>
                    <td className="px-3 py-2 text-slate-500">{p.alarms || '—'}</td>
                    <td className="font-mono-code px-3 py-2 text-slate-500">{formatIstDateTime(p.checked_at)}</td>
                    <td className="px-3 py-2 text-right">
                      <a
                        href={`/api/docs/pti/${encodeURIComponent(p.id)}`}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 rounded border border-[#E2DBD0] px-2 py-1 text-[11px] font-medium hover:border-[#E88B2A] dark:border-slate-700"
                      >
                        <FileText className="h-3 w-3" /> PDF
                      </a>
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
