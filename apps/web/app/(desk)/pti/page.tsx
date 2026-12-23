'use client';

import { useState, type FormEvent } from 'react';
import { ThermometerSnowflake } from 'lucide-react';
import { useDepotSession } from '@/components/providers';
import { EmptyTableState, ErrorBanner, PageSkeleton } from '@/components/ui/enterprise-states';
import { StatusChip } from '@/components/ui/status-chip';
import { useDailyStock, usePtiData } from '@/lib/data';
import { formatIstDateTime } from '@/lib/domain/dates';
import { formatContainerNo } from '@/lib/domain/iso6346';
import { syncSend } from '@/lib/sync';

export default function ReeferPtiPage() {
  const { activeDepotId } = useDepotSession();
  const ptiQuery = usePtiData(activeDepotId);
  const stockQuery = useDailyStock(activeDepotId);

  const [visitId, setVisitId] = useState('');
  const [unitMake, setUnitMake] = useState('Carrier');
  const [setPoint, setSetPoint] = useState('-18');
  const [supplyAir, setSupplyAir] = useState('-17.8');
  const [returnAir, setReturnAir] = useState('-17.2');
  const [alarms, setAlarms] = useState('');
  const [result, setResult] = useState<'pass' | 'fail'>('pass');
  const [note, setNote] = useState<string | null>(null);

  async function handleRecord(e: FormEvent) {
    e.preventDefault();
    if (!activeDepotId || !visitId) return;
    await syncSend(
      'pti.record',
      {
        visit_id: visitId,
        unit_make: unitMake.trim(),
        set_point_c: Number(setPoint),
        supply_air_c: Number(supplyAir),
        return_air_c: Number(returnAir),
        alarms: alarms.trim(),
        result,
      },
      { depotId: activeDepotId }
    );
    setVisitId('');
    setAlarms('');
    setNote('PTI check saved on device — certificate & charge generated on sync.');
  }

  if (ptiQuery.isLoading) return <PageSkeleton title="Reefer PTI" />;
  if (ptiQuery.error) {
    return <ErrorBanner message="Unable to load PTI checks." onRetry={() => void ptiQuery.refetch()} />;
  }

  const rows = ptiQuery.data ?? [];
  const stock = stockQuery.data ?? [];

  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-display text-2xl font-bold">Reefer PTI</h1>
        <p className="text-xs text-slate-500">Record pre-trip inspections, supply/return air temps, alarms, and pass/fail certificates</p>
      </div>

      {note && <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800">{note}</div>}

      <form onSubmit={handleRecord} className="grid grid-cols-1 gap-2.5 rounded-xl border border-[#E2DBD0] bg-white p-4 sm:grid-cols-2 lg:grid-cols-4 dark:border-slate-800 dark:bg-slate-900">
        <select required value={visitId} onChange={(e) => setVisitId(e.target.value)} className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] bg-white px-2 text-xs dark:border-slate-700 dark:bg-slate-800">
          <option value="">Select reefer container</option>
          {stock.map((b) => (
            <option key={b.visit_id} value={b.visit_id}>{formatContainerNo(b.container_no)}</option>
          ))}
        </select>
        <input value={unitMake} onChange={(e) => setUnitMake(e.target.value)} placeholder="Unit make" className="h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800" />
        <div className="grid grid-cols-3 gap-1.5">
          <input value={setPoint} onChange={(e) => setSetPoint(e.target.value)} placeholder="Set °C" className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] px-2 text-xs dark:border-slate-700 dark:bg-slate-800" />
          <input value={supplyAir} onChange={(e) => setSupplyAir(e.target.value)} placeholder="Sup °C" className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] px-2 text-xs dark:border-slate-700 dark:bg-slate-800" />
          <input value={returnAir} onChange={(e) => setReturnAir(e.target.value)} placeholder="Ret °C" className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] px-2 text-xs dark:border-slate-700 dark:bg-slate-800" />
        </div>
        <select value={result} onChange={(e) => setResult(e.target.value as 'pass' | 'fail')} className="h-10 rounded-lg border border-[#E2DBD0] bg-white px-2 text-xs dark:border-slate-700 dark:bg-slate-800">
          <option value="pass">Result: PASS</option>
          <option value="fail">Result: FAIL</option>
        </select>
        <input value={alarms} onChange={(e) => setAlarms(e.target.value)} placeholder="Alarms (if any)" className="h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs sm:col-span-3 dark:border-slate-700 dark:bg-slate-800" />
        <button type="submit" className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg bg-[#E88B2A] px-4 text-xs font-semibold text-[#0A1628]">
          <ThermometerSnowflake className="h-3.5 w-3.5" /> Record PTI
        </button>
      </form>

      <div className="overflow-hidden rounded-xl border border-[#E2DBD0] bg-white dark:border-slate-800 dark:bg-slate-900">
        {rows.length === 0 ? (
          <EmptyTableState title="No PTI checks recorded yet" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E2DBD0] bg-slate-50 dark:border-slate-800 dark:bg-slate-800/70">
                <tr>
                  <th className="px-3 py-2 font-semibold">Container</th>
                  <th className="px-3 py-2 font-semibold">Unit / Temps</th>
                  <th className="px-3 py-2 font-semibold">Certificate</th>
                  <th className="px-3 py-2 font-semibold">Result</th>
                  <th className="px-3 py-2 font-semibold">Alarms</th>
                  <th className="px-3 py-2 font-semibold">Checked (IST)</th>
                  <th className="px-3 py-2 text-right font-semibold">Cert</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {rows.map((p) => (
                  <tr key={p.id}>
                    <td className="font-mono-code px-3 py-2 font-semibold">
                      {p.visit?.container?.number ? formatContainerNo(p.visit.container.number) : '—'}
                    </td>
                    <td className="font-mono-code px-3 py-2">
                      {p.unit_make || '—'} · Set {p.set_point_c ?? '—'}°C / Sup {p.supply_air_c ?? '—'}°C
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
                        className="rounded border border-[#E2DBD0] px-2 py-1 text-[11px] font-medium hover:border-[#E88B2A] dark:border-slate-700"
                      >
                        PDF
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
