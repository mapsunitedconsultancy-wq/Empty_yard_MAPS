'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { Camera, Search } from 'lucide-react';
import { useDepotSession } from '@/components/providers';
import { EmptyTableState, ErrorBanner, PageSkeleton } from '@/components/ui/enterprise-states';
import { GradeChip, StatusChip } from '@/components/ui/status-chip';
import { useSurveysList } from '@/lib/data';
import { formatIstDateTime } from '@/lib/domain/dates';
import { formatContainerNo } from '@/lib/domain/iso6346';

export default function SurveysPage() {
  const { activeDepotId } = useDepotSession();
  const svQuery = useSurveysList(activeDepotId);
  const [search, setSearch] = useState('');
  const [modeFilter, setModeFilter] = useState<'all' | 'full' | 'quick'>('all');

  const rows = useMemo(() => svQuery.data ?? [], [svQuery.data]);
  const filtered = useMemo(() => {
    const q = search.trim().toUpperCase().replace(/\s+/g, '');
    return rows.filter((s) => {
      const cNo = s.visit?.container?.number ?? s.pending_container_no ?? '';
      if (q && !cNo.toUpperCase().includes(q) && !(s.number ?? '').toUpperCase().includes(q)) return false;
      if (modeFilter !== 'all' && s.mode !== modeFilter) return false;
      return true;
    });
  }, [rows, search, modeFilter]);

  if (svQuery.isLoading) return <PageSkeleton title="EIR & Surveys" />;
  if (svQuery.error) {
    return (
      <ErrorBanner
        message="Unable to load surveys list."
        onRetry={() => void svQuery.refetch()}
      />
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold">EIR &amp; Surveys</h1>
          <p className="text-xs text-slate-500">
            Full and Quick Surveys recorded from desk or surveyor phones (offline-capable)
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link
            href="/surveyor"
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2DBD0] bg-white px-3 py-1.5 text-xs font-semibold hover:border-[#E88B2A] dark:border-slate-700 dark:bg-slate-900"
          >
            <Camera className="h-3.5 w-3.5 text-[#E88B2A]" /> Open Surveyor App
          </Link>
          <Link
            href="/photo-archive"
            className="rounded-lg bg-[#E88B2A] px-3 py-1.5 text-xs font-semibold text-[#0A1628]"
          >
            Photo Archive
          </Link>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#E2DBD0] bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex min-w-[220px] flex-1 items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-800">
          <Search className="h-3.5 w-3.5 text-slate-400" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Container no or survey number..."
            className="w-full bg-transparent text-xs outline-none"
          />
        </div>
        <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-xs dark:border-slate-700 dark:bg-slate-800">
          {(['all', 'full', 'quick'] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setModeFilter(m)}
              className={`rounded-md px-3 py-1 capitalize ${
                modeFilter === m ? 'bg-white font-semibold shadow-xs dark:bg-slate-900' : 'text-slate-500'
              }`}
            >
              {m}
            </button>
          ))}
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border border-[#E2DBD0] bg-white dark:border-slate-800 dark:bg-slate-900">
        {filtered.length === 0 ? (
          <EmptyTableState
            title="No surveys found"
            description="Submit a Full or Quick Survey from Gate In or the Surveyor App."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E2DBD0] bg-slate-50 dark:border-slate-800 dark:bg-slate-800/70">
                <tr>
                  <th className="px-3 py-2 font-semibold">Container</th>
                  <th className="px-3 py-2 font-semibold">Survey No</th>
                  <th className="px-3 py-2 font-semibold">Mode</th>
                  <th className="px-3 py-2 font-semibold">Grade</th>
                  <th className="px-3 py-2 font-semibold">Condition</th>
                  <th className="px-3 py-2 font-semibold">Photos</th>
                  <th className="px-3 py-2 font-semibold">Occurred (IST)</th>
                  <th className="px-3 py-2 text-right font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filtered.map((s) => {
                  const cNo = s.visit?.container?.number ?? s.pending_container_no ?? '';
                  return (
                    <tr key={s.id} className="hover:bg-amber-50/40 dark:hover:bg-slate-800/40">
                      <td className="px-3 py-2">
                        {cNo ? (
                          <Link
                            href={`/containers/${encodeURIComponent(cNo)}`}
                            className="font-mono-code font-semibold hover:text-[#E88B2A] hover:underline"
                          >
                            {formatContainerNo(cNo)}
                          </Link>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="font-mono-code px-3 py-2">{s.number ?? '—'}</td>
                      <td className="px-3 py-2">
                        <span
                          className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold uppercase ${
                            s.mode === 'quick'
                              ? 'border-amber-300 bg-amber-50 text-amber-800'
                              : 'border-slate-200 bg-slate-100 text-slate-700'
                          }`}
                        >
                          {s.mode}
                        </span>
                        {s.is_late_flagged && (
                          <span className="ml-1 rounded bg-red-50 px-1.5 py-0.5 text-[10px] font-semibold text-red-700">
                            Late
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2"><GradeChip grade={s.grade} /></td>
                      <td className="px-3 py-2 capitalize">{s.condition} · {s.cleanliness}</td>
                      <td className="px-3 py-2">
                        <StatusChip status={s.visit?.photo_status ?? 'pending'} />
                      </td>
                      <td className="font-mono-code px-3 py-2 text-slate-500">
                        {formatIstDateTime(s.occurred_at)}
                      </td>
                      <td className="px-3 py-2 text-right">
                        <a
                          href={`/api/docs/survey/${encodeURIComponent(s.id)}`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 rounded-md border border-[#E2DBD0] bg-white px-2 py-1 text-[11px] font-semibold text-[#0A1628] hover:border-[#E88B2A] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                        >
                          Report PDF
                        </a>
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
