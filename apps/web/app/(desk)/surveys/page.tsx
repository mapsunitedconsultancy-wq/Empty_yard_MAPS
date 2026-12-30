'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Camera,
  Download,
  FileText,
  MapPin,
  Printer,
  Search,
} from 'lucide-react';
import { useDepotSession } from '@/components/providers';
import {
  EmptyTableState,
  ErrorBanner,
  PageSkeleton,
  SimplePagination,
} from '@/components/ui/enterprise-states';
import { GradeChip, StatusChip } from '@/components/ui/status-chip';
import { ZipDownloadButton } from '@/components/ui/zip-download-button';
import { useSurveysList } from '@/lib/data';
import { formatIstDateTime } from '@/lib/domain/dates';
import { formatContainerNo } from '@/lib/domain/iso6346';

function downloadCsvUtf8(filename: string, headers: string[], rows: (string | number)[][]) {
  const esc = (v: string | number) => {
    const s = String(v ?? '');
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [headers.map(esc).join(','), ...rows.map((r) => r.map(esc).join(','))].join('\n');
  const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function formatKindLabel(kind: string): string {
  if (kind === 'gate_in') return 'Gate-In';
  if (kind === 'gate_out') return 'Gate-Out';
  if (kind === 'reinspection') return 'Re-inspection';
  if (kind === 'pti') return 'PTI';
  return kind;
}

export default function SurveysPage() {
  const { activeDepotId } = useDepotSession();
  const svQuery = useSurveysList(activeDepotId);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [kindFilter, setKindFilter] = useState('');
  const [modeFilter, setModeFilter] = useState<'all' | 'full' | 'quick'>('all');
  const [page, setPage] = useState(1);
  const [zipErr, setZipErr] = useState<string | null>(null);
  const pageSize = 25;

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedSearch(search), 200);
    return () => window.clearTimeout(t);
  }, [search]);

  const rows = useMemo(() => svQuery.data ?? [], [svQuery.data]);
  const filtered = useMemo(() => {
    const q = debouncedSearch.trim().toUpperCase().replace(/\s+/g, '');
    return rows.filter((s) => {
      const cNo = s.visit?.container?.number ?? s.pending_container_no ?? '';
      if (q) {
        const hay = `${cNo} ${s.number ?? ''} ${s.eir_no ?? ''} ${s.gate_pass_no ?? ''} ${s.surveyor_name ?? ''}`
          .toUpperCase()
          .replace(/\s+/g, '');
        if (!hay.includes(q)) return false;
      }
      if (kindFilter && s.kind !== kindFilter) return false;
      if (modeFilter !== 'all' && s.mode !== modeFilter) return false;
      return true;
    });
  }, [rows, debouncedSearch, kindFilter, modeFilter]);

  const safePage = Math.min(page, Math.max(1, Math.ceil(filtered.length / pageSize)));
  const pageRows = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);

  const handleExportExcel = () => {
    downloadCsvUtf8(
      'EIR_Surveys.csv',
      ['EIR No', 'Survey No', 'Gate Pass No', 'Container', 'Line', 'Type', 'Mode', 'Surveyor', 'Grade', 'Photos', 'Time (IST)'],
      filtered.map((s) => [
        s.eir_no ?? '',
        s.number ?? '',
        s.gate_pass_no ?? '',
        s.visit?.container?.number ?? s.pending_container_no ?? '',
        s.line_name ?? '',
        formatKindLabel(s.kind),
        s.mode.toUpperCase(),
        s.surveyor_name,
        s.grade,
        `${s.photo_count}/8`,
        formatIstDateTime(s.occurred_at),
      ])
    );
  };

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
            All gate-in, gate-out, re-inspection, and PTI survey records · Download ZIP, Gate Pass, EIR, Survey &amp; Charges PDFs
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportExcel}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium hover:border-[#E88B2A] dark:border-slate-700 dark:bg-slate-900"
          >
            <Download className="h-3.5 w-3.5" /> Export Excel
          </button>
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

      {zipErr && (
        <div className="flex items-center justify-between rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
          <span>{zipErr}</span>
          <button type="button" onClick={() => setZipErr(null)} className="font-semibold underline">
            Dismiss
          </button>
        </div>
      )}

      {/* AI Studio Filter Bar */}
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#E2DBD0] bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex min-w-[220px] flex-1 items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-800">
          <Search className="h-3.5 w-3.5 text-slate-400" />
          <input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Search EIR, survey, gate pass, container, surveyor..."
            className="w-full bg-transparent text-xs outline-none"
          />
        </div>
        <select
          value={kindFilter}
          onChange={(e) => {
            setKindFilter(e.target.value);
            setPage(1);
          }}
          className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
        >
          <option value="">All Survey Types</option>
          <option value="gate_in">Gate-In</option>
          <option value="gate_out">Gate-Out</option>
          <option value="reinspection">Re-inspection</option>
          <option value="pti">PTI</option>
        </select>
        <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-xs dark:border-slate-700 dark:bg-slate-800">
          {(['all', 'full', 'quick'] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => {
                setModeFilter(m);
                setPage(1);
              }}
              className={`rounded-md px-3 py-1 capitalize ${
                modeFilter === m
                  ? 'bg-white font-semibold shadow-xs dark:bg-slate-900'
                  : 'text-slate-500'
              }`}
            >
              {m}
            </button>
          ))}
        </div>
      </div>

      {/* AI Studio Table */}
      <div className="overflow-hidden rounded-xl border border-[#E2DBD0] bg-white dark:border-slate-800 dark:bg-slate-900">
        {pageRows.length === 0 ? (
          <EmptyTableState
            title="No EIR survey records match your search"
            description="Clear the search box or switch Survey Type back to All Survey Types."
            actionLabel="Clear Filters"
            onAction={() => {
              setSearch('');
              setDebouncedSearch('');
              setKindFilter('');
              setModeFilter('all');
              setPage(1);
            }}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead className="sticky top-0 h-9 border-b border-[#E2DBD0] bg-slate-50 text-left text-xs dark:border-slate-700 dark:bg-slate-800">
                <tr>
                  <th className="px-2.5 font-semibold">EIR / Survey No.</th>
                  <th className="px-2.5 font-semibold">Container</th>
                  <th className="px-2.5 font-semibold">Line</th>
                  <th className="px-2.5 font-semibold">Type</th>
                  <th className="px-2.5 font-semibold">Survey</th>
                  <th className="px-2.5 font-semibold">Surveyor</th>
                  <th className="px-2.5 font-semibold">Grade</th>
                  <th className="px-2.5 font-semibold">Photos</th>
                  <th className="px-2.5 font-semibold">Time (IST)</th>
                  <th className="px-2.5 text-right font-semibold">Prints &amp; Downloads</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs dark:divide-slate-800">
                {pageRows.map((s) => {
                  const cNo = s.visit?.container?.number ?? s.pending_container_no ?? '';
                  const pStatus = s.visit?.photo_status ?? 'pending';
                  const isOverdue =
                    pStatus === 'pending' &&
                    s.photos_due_at &&
                    new Date(s.photos_due_at).getTime() < Date.now();
                  const showCharges = s.kind === 'gate_out' || Boolean(s.out_at);

                  return (
                    <tr key={s.id} className="hover:bg-amber-50/40 dark:hover:bg-slate-800/50">
                      <td className="px-2.5 py-2.5">
                        <div className="font-mono-code font-bold text-[#0A1628] dark:text-slate-100">
                          {s.eir_no ?? s.number ?? '—'}
                        </div>
                        {s.eir_no && s.number && (
                          <div className="font-mono-code text-[10px] text-slate-400">
                            {s.number}
                          </div>
                        )}
                      </td>
                      <td className="px-2.5 py-2.5">
                        {cNo ? (
                          <Link
                            href={`/containers/${encodeURIComponent(cNo)}`}
                            className="font-mono-code font-semibold text-[#0A1628] hover:text-[#E88B2A] hover:underline dark:text-slate-100"
                          >
                            {formatContainerNo(cNo)}
                          </Link>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="px-2.5 py-2.5">{s.line_name ?? '—'}</td>
                      <td className="px-2.5 py-2.5 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center rounded border px-2 py-0.5 text-[11px] font-semibold ${
                            s.kind === 'gate_out'
                              ? 'border-sky-300 bg-sky-50 text-sky-900 dark:border-sky-700 dark:bg-sky-950/60 dark:text-sky-200'
                              : s.kind === 'gate_in'
                                ? 'border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-200'
                                : 'border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                          }`}
                        >
                          {formatKindLabel(s.kind)}
                        </span>
                      </td>
                      <td className="px-2.5 py-2.5 whitespace-nowrap">
                        <span
                          className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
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
                      <td className="px-2.5 py-2.5">{s.surveyor_name}</td>
                      <td className="px-2.5 py-2.5">
                        <GradeChip grade={s.grade} />
                      </td>
                      <td className="whitespace-nowrap px-2.5 py-2.5">
                        {s.photo_count >= 8 ? (
                          <span className="font-mono-code font-semibold text-emerald-700">
                            {s.photo_count}/8
                          </span>
                        ) : s.photo_count > 0 ? (
                          <span className="font-mono-code font-semibold text-amber-700">
                            {s.photo_count}/8
                          </span>
                        ) : isOverdue ? (
                          <StatusChip status="Overdue" />
                        ) : (
                          <StatusChip status={pStatus} />
                        )}
                      </td>
                      <td className="font-mono-code whitespace-nowrap px-2.5 py-2.5 text-slate-500">
                        {formatIstDateTime(s.occurred_at)}
                      </td>
                      <td className="space-x-1 whitespace-nowrap px-2.5 py-2.5 text-right">
                        {s.visit_id && (
                          <ZipDownloadButton
                            url={`/api/docs/container-bundle/${encodeURIComponent(s.visit_id)}`}
                            fallbackFilename={`${cNo || 'container'}_reports_and_photos.zip`}
                            label="ZIP"
                            onError={(m) => setZipErr(m)}
                            className="inline-flex items-center gap-1 rounded border border-[#E88B2A]/60 bg-[#E88B2A]/10 px-2 py-1 text-[11px] font-semibold text-[#0A1628] hover:bg-[#E88B2A]/20 dark:text-[#E88B2A]"
                          />
                        )}
                        {s.slot_code && (
                          <Link
                            href={`/map?locate=${encodeURIComponent(s.slot_code)}`}
                            title={`Locate ${s.slot_code} on Yard Map`}
                            className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] hover:border-[#E88B2A] dark:border-slate-700 dark:bg-slate-800"
                          >
                            <MapPin className="h-3 w-3 text-[#E88B2A]" /> Locate
                          </Link>
                        )}
                        {s.gate_pass_no ? (
                          <a
                            href={`/api/docs/gatepass/${encodeURIComponent(s.gate_pass_no)}?download=1`}
                            title={`Download Gate Pass ${s.gate_pass_no} (driver copy)`}
                            className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium hover:border-[#E88B2A] dark:border-slate-700 dark:bg-slate-800"
                          >
                            <Download className="h-3 w-3 text-[#E88B2A]" /> Gate Pass
                          </a>
                        ) : s.kind !== 'gate_out' && s.visit_id ? (
                          <Link
                            href={`/gate-in?visit=${encodeURIComponent(s.visit_id)}`}
                            title="Verify surveyor details and issue Gate Pass at Desk"
                            className="inline-flex items-center gap-1 rounded border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100"
                          >
                            Issue GP
                          </Link>
                        ) : null}
                        {s.eir_no ? (
                          <a
                            href={`/api/docs/eir/${encodeURIComponent(s.eir_no)}?download=1`}
                            title={`Download EIR ${s.eir_no} (yard copy)`}
                            className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium hover:border-[#E88B2A] dark:border-slate-700 dark:bg-slate-800"
                          >
                            <Printer className="h-3 w-3" /> EIR
                          </a>
                        ) : null}
                        {s.survey_id ? (
                          <a
                            href={`/api/docs/survey/${encodeURIComponent(s.survey_id)}?download=1`}
                            title="Download Survey Report PDF"
                            className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium hover:border-[#E88B2A] dark:border-slate-700 dark:bg-slate-800"
                          >
                            <FileText className="h-3 w-3 text-teal-600" /> Survey PDF
                          </a>
                        ) : null}
                        {showCharges && s.visit_id && (
                          <a
                            href={`/api/docs/charges-statement/${encodeURIComponent(s.visit_id)}?download=1`}
                            title="Download Container Charges Statement PDF"
                            className="inline-flex items-center gap-1 rounded border border-[#E88B2A]/60 bg-white px-2 py-1 text-[11px] font-semibold text-[#9A4E08] hover:bg-[#E88B2A]/10 dark:bg-slate-800 dark:text-amber-300"
                          >
                            <FileText className="h-3 w-3" /> Charges PDF
                          </a>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <SimplePagination
          totalItems={filtered.length}
          page={safePage}
          pageSize={pageSize}
          onPageChange={setPage}
          itemLabel="surveys"
        />
      </div>
    </div>
  );
}
