'use client';

import { useState, type FormEvent } from 'react';
import { CheckCircle2, Droplets, XCircle } from 'lucide-react';
import { useDepotSession } from '@/components/providers';
import { EmptyTableState, ErrorBanner, PageSkeleton } from '@/components/ui/enterprise-states';
import { GradeChip, StatusChip } from '@/components/ui/status-chip';
import { useDailyStock, useWashData } from '@/lib/data';
import { formatIstDateTime } from '@/lib/domain/dates';
import { formatContainerNo } from '@/lib/domain/iso6346';
import { formatInrFromPaise } from '@/lib/domain/money';
import { syncSend } from '@/lib/sync';

export default function WashingPage() {
  const { activeDepotId } = useDepotSession();
  const washQuery = useWashData(activeDepotId);
  const stockQuery = useDailyStock(activeDepotId);

  const [visitId, setVisitId] = useState('');
  const [washType, setWashType] = useState('WATER');
  const [note, setNote] = useState<string | null>(null);

  async function handleStart(e: FormEvent) {
    e.preventDefault();
    if (!activeDepotId || !visitId) return;
    await syncSend('wash.start', { visit_id: visitId, wash_type_code: washType }, { depotId: activeDepotId });
    setVisitId('');
    setNote('Wash job started on device — syncing.');
  }

  async function handleDone(id: string) {
    if (!activeDepotId) return;
    await syncSend('wash.done', { wash_job_id: id }, { depotId: activeDepotId });
    setNote('Wash completion queued (auto-issues CC certificate & grade upgrade).');
  }

  async function handleCancel(id: string) {
    if (!activeDepotId) return;
    await syncSend('wash.cancel', { wash_job_id: id }, { depotId: activeDepotId });
    setNote('Wash cancellation queued.');
  }

  if (washQuery.isLoading) return <PageSkeleton title="Washing & Cleaning" />;
  if (washQuery.error) {
    return <ErrorBanner message="Unable to load wash bay data." onRetry={() => void washQuery.refetch()} />;
  }

  const jobs = washQuery.data?.jobs ?? [];
  const types = washQuery.data?.washTypes ?? [];
  const eligible = (stockQuery.data ?? []).filter((b) =>
    ['Awaiting wash', 'Surveyed', 'Available', 'In stack'].includes(b.status)
  );

  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-display text-2xl font-bold">Washing &amp; Cleaning</h1>
        <p className="text-xs text-slate-500">
          Start washing jobs, issue cleaning certificates (CC-), and upgrade container grades automatically
        </p>
      </div>

      {note && <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800">{note}</div>}

      <form onSubmit={handleStart} className="grid grid-cols-1 gap-2.5 rounded-xl border border-[#E2DBD0] bg-white p-4 sm:grid-cols-3 dark:border-slate-800 dark:bg-slate-900">
        <select required value={visitId} onChange={(e) => setVisitId(e.target.value)} className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800">
          <option value="">Select container for wash</option>
          {eligible.map((b) => (
            <option key={b.visit_id} value={b.visit_id}>
              {formatContainerNo(b.container_no)} · Grade {b.grade ?? '—'} ({b.status})
            </option>
          ))}
        </select>
        <select value={washType} onChange={(e) => setWashType(e.target.value)} className="h-10 rounded-lg border border-[#E2DBD0] bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800">
          {types.length === 0 ? (
            <option value="WATER">Water wash</option>
          ) : (
            types.map((t) => (
              <option key={t.code} value={t.code}>
                {t.name} ({formatInrFromPaise(t.default_rate_paise, { showDecimals: false })}){t.upgrades_grade ? ` → Grade ${t.upgrades_grade}` : ''}
              </option>
            ))
          )}
        </select>
        <button type="submit" className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg bg-[#E88B2A] px-4 text-xs font-semibold text-[#0A1628]">
          <Droplets className="h-3.5 w-3.5" /> Start Wash
        </button>
      </form>

      <div className="overflow-hidden rounded-xl border border-[#E2DBD0] bg-white dark:border-slate-800 dark:bg-slate-900">
        {jobs.length === 0 ? (
          <EmptyTableState title="No wash jobs yet" description="Start a wash job above to track cleaning bay progress." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E2DBD0] bg-slate-50 dark:border-slate-800 dark:bg-slate-800/70">
                <tr>
                  <th className="px-3 py-2 font-semibold">Container</th>
                  <th className="px-3 py-2 font-semibold">Wash Type</th>
                  <th className="px-3 py-2 font-semibold">Grade</th>
                  <th className="px-3 py-2 font-semibold">Certificate</th>
                  <th className="px-3 py-2 font-semibold">Status</th>
                  <th className="px-3 py-2 font-semibold">Started (IST)</th>
                  <th className="px-3 py-2 text-right font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {jobs.map((j) => (
                  <tr key={j.id}>
                    <td className="font-mono-code px-3 py-2 font-semibold">
                      {j.visit?.container?.number ? formatContainerNo(j.visit.container.number) : '—'}
                    </td>
                    <td className="px-3 py-2">{j.wash_type_code}</td>
                    <td className="px-3 py-2">
                      <span className="inline-flex items-center gap-1">
                        <GradeChip grade={j.before_grade} />
                        {j.after_grade && j.after_grade !== j.before_grade && (
                          <>→ <GradeChip grade={j.after_grade} /></>
                        )}
                      </span>
                    </td>
                    <td className="font-mono-code px-3 py-2">{j.certificate_no ?? '—'}</td>
                    <td className="px-3 py-2"><StatusChip status={j.status} /></td>
                    <td className="font-mono-code px-3 py-2 text-slate-500">{formatIstDateTime(j.started_at)}</td>
                    <td className="px-3 py-2 text-right">
                      {j.status === 'in_wash' ? (
                        <div className="inline-flex items-center gap-1.5">
                          <button type="button" onClick={() => void handleDone(j.id)} className="inline-flex items-center gap-1 rounded bg-[#E88B2A] px-2.5 py-1 text-[11px] font-semibold text-[#0A1628]">
                            <CheckCircle2 className="h-3 w-3" /> Complete
                          </button>
                          <button type="button" onClick={() => void handleCancel(j.id)} className="inline-flex items-center gap-1 rounded border border-red-200 px-2 py-1 text-[11px] text-red-700">
                            <XCircle className="h-3 w-3" /> Cancel
                          </button>
                        </div>
                      ) : j.status === 'done' ? (
                        <a
                          href={`/api/docs/cleaning-cert/${encodeURIComponent(j.id)}`}
                          target="_blank"
                          rel="noreferrer"
                          className="rounded border border-[#E2DBD0] px-2 py-1 text-[11px] font-medium hover:border-[#E88B2A] dark:border-slate-700"
                        >
                          Cert PDF
                        </a>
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
