'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeftRight,
  Camera,
  Download,
  Droplets,
  LogIn,
  LogOut,
  RefreshCw,
  ScrollText,
  Search,
  Smartphone,
  ThermometerSnowflake,
  Trash2,
  Monitor,
  AlertTriangle,
  Wrench,
} from 'lucide-react';
import { useDepotSession } from '@/components/providers';
import {
  EmptyTableState,
  ErrorBanner,
  PageSkeleton,
  SimplePagination,
} from '@/components/ui/enterprise-states';
import { useActivityLogs, type ActivityLogFeedItem } from '@/lib/data';
import { formatIstDateTime } from '@/lib/domain/dates';
import { formatContainerNo } from '@/lib/domain/iso6346';

function downloadLogsCsv(items: ActivityLogFeedItem[]) {
  const esc = (v: unknown) => {
    const s = String(v ?? '');
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const headers = [
    'Time (IST)',
    'Source',
    'Category',
    'Where',
    'Severity',
    'Action',
    'Container',
    'Photos',
    'Summary',
    'Actor',
    'Role',
    'Details',
  ];
  const lines = items.map((r) => [
    formatIstDateTime(r.occurred_at),
    r.sourceTable === 'activity_logs' ? 'Attempt/Audit Log' : 'Synced Event',
    r.action_category,
    r.surface,
    r.severity,
    r.action,
    r.container_no ? formatContainerNo(r.container_no) : '',
    r.photo_count || '',
    r.summary,
    r.actor_name,
    r.actor_role,
    JSON.stringify(r.detail ?? {}),
  ]);
  const csv = [headers.map(esc).join(','), ...lines.map((row) => row.map(esc).join(','))].join('\n');
  const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'MAPS_Activity_Logs.csv';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

type CategoryFilter =
  | 'all'
  | 'deletes'
  | 'drafts'
  | 'gate'
  | 'surveys'
  | 'workshop'
  | 'yard'
  | 'billing'
  | 'auth';

function matchesCategory(item: ActivityLogFeedItem, cat: CategoryFilter): boolean {
  if (cat === 'all') return true;
  const a = item.action.toLowerCase();
  if (cat === 'deletes') {
    return (
      item.severity === 'deleted' ||
      a.includes('delete') ||
      a.includes('cancel') ||
      a.includes('void') ||
      a.includes('reversed')
    );
  }
  if (cat === 'drafts') {
    return (
      item.sourceTable === 'activity_logs' &&
      (a.includes('draft') || a.includes('attempt') || a.includes('discard') || a.includes('photo.deleted'))
    );
  }
  if (cat === 'gate') {
    return item.action_category === 'gate' || a.includes('gate') || a.includes('truck.arrived');
  }
  if (cat === 'surveys') {
    return item.action_category === 'survey' || a.includes('survey') || a.includes('photo');
  }
  return item.action_category === cat;
}

function formatDetailPreview(detail: Record<string, unknown>): string {
  const parts: string[] = [];
  if (typeof detail.reason === 'string' && detail.reason.trim()) parts.push(`Reason: ${detail.reason}`);
  if (typeof detail.from === 'string' && typeof detail.to === 'string') {
    parts.push(`${detail.from} → ${detail.to}`);
  } else if (typeof detail.slot_code === 'string' && detail.slot_code.trim()) {
    parts.push(`Slot: ${detail.slot_code}`);
  }
  if (typeof detail.certificate_no === 'string' && detail.certificate_no.trim()) {
    parts.push(`Cert: ${detail.certificate_no}`);
  }
  if (typeof detail.after_grade === 'string' && detail.after_grade.trim()) {
    parts.push(`Grade: ${detail.after_grade}`);
  }
  if (typeof detail.result === 'string' && detail.result.trim()) {
    parts.push(`Result: ${detail.result.toUpperCase()}`);
  }
  if (typeof detail.method === 'string' && detail.method.trim()) {
    parts.push(`Method: ${detail.method.toUpperCase()}`);
  }
  if (typeof detail.gate_pass_no === 'string' && detail.gate_pass_no.trim()) parts.push(`GP: ${detail.gate_pass_no}`);
  if (typeof detail.eir_no === 'string' && detail.eir_no.trim()) parts.push(`EIR: ${detail.eir_no}`);
  if (typeof detail.survey_number === 'string' && detail.survey_number.trim()) parts.push(detail.survey_number);
  if (typeof detail.stage === 'string' && detail.stage.trim()) parts.push(detail.stage);
  if (typeof detail.note === 'string' && detail.note.trim()) parts.push(detail.note);
  return parts.join(' · ');
}

export default function ActivityLogsPage() {
  const { activeDepotId } = useDepotSession();
  const logsQuery = useActivityLogs(activeDepotId);

  const [search, setSearch] = useState('');
  const [surfaceFilter, setSurfaceFilter] = useState<'all' | 'desk' | 'surveyor' | 'handler' | 'system'>('all');
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('all');
  const [page, setPage] = useState(1);
  const pageSize = 40;

  const allItems = useMemo(() => logsQuery.data ?? [], [logsQuery.data]);

  const kpis = useMemo(() => {
    const deletes = allItems.filter((r) => matchesCategory(r, 'deletes')).length;
    const drafts = allItems.filter((r) => matchesCategory(r, 'drafts')).length;
    const surveyorCount = allItems.filter((r) => r.surface === 'surveyor').length;
    const deskCount = allItems.filter((r) => r.surface === 'desk').length;
    return { total: allItems.length, deletes, drafts, surveyorCount, deskCount };
  }, [allItems]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allItems.filter((r) => {
      if (surfaceFilter !== 'all' && r.surface !== surfaceFilter) return false;
      if (!matchesCategory(r, categoryFilter)) return false;
      if (!q) return true;
      const hay = `${r.container_no ?? ''} ${r.summary} ${r.action} ${r.actor_name} ${r.actor_role} ${JSON.stringify(r.detail ?? {})}`.toLowerCase();
      return hay.includes(q);
    });
  }, [allItems, search, surfaceFilter, categoryFilter]);

  const safePage = Math.min(page, Math.max(1, Math.ceil(filtered.length / pageSize)));
  const pageRows = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);

  if (logsQuery.isLoading) return <PageSkeleton title="Activity Logs" />;
  if (logsQuery.error) {
    return (
      <ErrorBanner
        message="Unable to load activity logs."
        onRetry={() => void logsQuery.refetch()}
      />
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display flex items-center gap-2 text-2xl font-bold text-[#0A1628] dark:text-white">
            <ScrollText className="h-6 w-6 text-[#E88B2A]" />
            Logs (All Actions &amp; Attempts)
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Every Gate-In/Out, survey, washing, M&amp;R repair, reefer PTI, yard move, billing update, login/logout, delete, and discarded draft from Desk and Surveyor — live from Supabase.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void logsQuery.refetch()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium hover:border-[#E88B2A] dark:border-slate-700 dark:bg-slate-900"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </button>
          <button
            type="button"
            disabled={filtered.length === 0}
            onClick={() => downloadLogsCsv(filtered)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#E88B2A] px-3 py-1.5 text-xs font-semibold text-[#0A1628] disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" /> Export CSV
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] text-slate-500">Total Logged Entries</div>
          <div className="font-mono-code mt-1 text-2xl font-bold">{kpis.total}</div>
        </div>
        <div className="rounded-xl border border-red-200 bg-red-50/60 p-3.5 dark:border-red-900 dark:bg-red-950/30">
          <div className="text-[11px] font-medium text-red-800 dark:text-red-300">Deletes &amp; Cancels</div>
          <div className="font-mono-code mt-1 text-2xl font-bold text-red-700 dark:text-red-300">
            {kpis.deletes}
          </div>
        </div>
        <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-3.5 dark:border-amber-800 dark:bg-amber-950/30">
          <div className="text-[11px] font-medium text-amber-900 dark:text-amber-300">Draft / Unsynced Attempts</div>
          <div className="font-mono-code mt-1 text-2xl font-bold text-amber-800 dark:text-amber-300">
            {kpis.drafts}
          </div>
        </div>
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] text-slate-500">Desk / Surveyor</div>
          <div className="font-mono-code mt-1 text-2xl font-bold">
            {kpis.deskCount} / {kpis.surveyorCount}
          </div>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#E2DBD0] bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex min-w-[220px] flex-1 items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-800">
          <Search className="h-3.5 w-3.5 text-slate-400" />
          <input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Search container no, user, deleted draft, reason..."
            className="w-full bg-transparent text-xs outline-none"
          />
        </div>

        <select
          value={surfaceFilter}
          onChange={(e) => {
            setSurfaceFilter(e.target.value as typeof surfaceFilter);
            setPage(1);
          }}
          className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
        >
          <option value="all">All Sources (Desk + Surveyor)</option>
          <option value="desk">Desk</option>
          <option value="surveyor">Surveyor Mobile</option>
          <option value="handler">Handler Tablet</option>
          <option value="system">System</option>
        </select>

        <div className="flex flex-wrap gap-1">
          {(
            [
              { key: 'all', label: 'All' },
              { key: 'workshop', label: 'Wash / M&R / PTI' },
              { key: 'yard', label: 'Yard Moves' },
              { key: 'gate', label: 'Gate-In / Out' },
              { key: 'surveys', label: 'Surveys & Photos' },
              { key: 'billing', label: 'Billing & Orders' },
              { key: 'auth', label: 'Login / Logout' },
              { key: 'deletes', label: 'Deletes & Cancels' },
              { key: 'drafts', label: 'Unsynced / Drafts' },
            ] as const
          ).map((c) => (
            <button
              key={c.key}
              type="button"
              onClick={() => {
                setCategoryFilter(c.key);
                setPage(1);
              }}
              className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                categoryFilter === c.key
                  ? 'bg-[#0A1628] text-white dark:bg-[#E88B2A] dark:text-[#0A1628]'
                  : 'border border-slate-200 bg-slate-50 text-slate-600 hover:border-[#E88B2A] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
              }`}
            >
              {c.label}
            </button>
          ))}
        </div>
      </div>

      {/* Unified Logs Table */}
      <div className="overflow-hidden rounded-xl border border-[#E2DBD0] bg-white dark:border-slate-800 dark:bg-slate-900">
        {pageRows.length === 0 ? (
          <EmptyTableState
            title="No log entries match these filters"
            description="Clear filters or wait for new Desk / Surveyor actions."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-left text-xs">
              <thead className="border-b border-[#E2DBD0] bg-slate-50 text-[11px] uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-800/70">
                <tr>
                  <th className="px-3 py-2.5">Time (IST)</th>
                  <th className="px-3 py-2.5">Where</th>
                  <th className="px-3 py-2.5">Type</th>
                  <th className="px-3 py-2.5">Container</th>
                  <th className="px-3 py-2.5">Activity / What Happened</th>
                  <th className="px-3 py-2.5">By</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {pageRows.map((row) => {
                  const detailText = formatDetailPreview(row.detail);
                  const isDraft =
                    row.sourceTable === 'activity_logs' &&
                    (row.action.includes('draft') || row.action.includes('attempt') || row.action.includes('photo.deleted'));

                  return (
                    <tr
                      key={row.id}
                      className={
                        row.severity === 'deleted'
                          ? 'bg-red-50/40 hover:bg-red-50/70 dark:bg-red-950/15 dark:hover:bg-red-950/25'
                          : isDraft
                            ? 'bg-amber-50/35 hover:bg-amber-50/70 dark:bg-amber-950/15'
                            : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/40'
                      }
                    >
                      <td className="font-mono-code whitespace-nowrap px-3 py-2.5 text-[11px] text-slate-500">
                        {formatIstDateTime(row.occurred_at)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5">
                        <span
                          className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[10px] font-semibold capitalize ${
                            row.surface === 'surveyor'
                              ? 'border-sky-200 bg-sky-50 text-sky-900 dark:border-sky-800 dark:bg-sky-950/40 dark:text-sky-200'
                              : row.surface === 'desk'
                                ? 'border-slate-200 bg-slate-100 text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                                : 'border-amber-200 bg-amber-50 text-amber-900'
                          }`}
                        >
                          {row.surface === 'surveyor' ? (
                            <Smartphone className="h-3 w-3" />
                          ) : (
                            <Monitor className="h-3 w-3" />
                          )}
                          {row.surface}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5">
                        {row.severity === 'deleted' ? (
                          <span className="inline-flex items-center gap-1 rounded border border-red-200 bg-red-100 px-2 py-0.5 text-[10px] font-bold text-red-800">
                            <Trash2 className="h-3 w-3" />
                            {isDraft ? 'Draft Deleted' : 'Deleted / Cancelled'}
                          </span>
                        ) : row.action_category === 'auth' ? (
                          row.action === 'auth.logout' ? (
                            <span className="inline-flex items-center gap-1 rounded border border-slate-300 bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-800">
                              <LogOut className="h-3 w-3" />
                              Logout
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[10px] font-bold text-indigo-800">
                              <LogIn className="h-3 w-3" />
                              {row.action === 'auth.pin_unlock' ? 'PIN Unlock' : 'Login'}
                            </span>
                          )
                        ) : row.severity === 'warning' || isDraft ? (
                          <span className="inline-flex items-center gap-1 rounded border border-amber-200 bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900">
                            <AlertTriangle className="h-3 w-3" />
                            {row.action_category === 'workshop' ? 'Alert' : 'Attempt'}
                          </span>
                        ) : row.action_category === 'workshop' ? (
                          <span className="inline-flex items-center gap-1 rounded border border-violet-200 bg-violet-50 px-2 py-0.5 text-[10px] font-semibold text-violet-800">
                            {row.action.startsWith('wash.') ? (
                              <Droplets className="h-3 w-3" />
                            ) : row.action.startsWith('pti.') ? (
                              <ThermometerSnowflake className="h-3 w-3" />
                            ) : (
                              <Wrench className="h-3 w-3" />
                            )}
                            {row.action.startsWith('wash.')
                              ? 'Washing'
                              : row.action.startsWith('pti.')
                                ? 'Reefer PTI'
                                : 'M&R / Repair'}
                          </span>
                        ) : row.action_category === 'yard' ? (
                          <span className="inline-flex items-center gap-1 rounded border border-cyan-200 bg-cyan-50 px-2 py-0.5 text-[10px] font-semibold text-cyan-800">
                            <ArrowLeftRight className="h-3 w-3" />
                            Yard
                          </span>
                        ) : (
                          <span className="inline-flex items-center rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-800">
                            Synced Event
                          </span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 font-mono-code font-semibold">
                        {row.container_no ? (
                          <Link
                            href={`/containers/${encodeURIComponent(row.container_no)}`}
                            className="text-[#0A1628] hover:text-[#E88B2A] hover:underline dark:text-slate-100"
                          >
                            {formatContainerNo(row.container_no)}
                          </Link>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="font-medium text-[#0A1628] dark:text-slate-100">
                          {row.summary}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[10px] text-slate-500">
                          {row.photo_count > 0 && (
                            <span className="inline-flex items-center gap-0.5 rounded bg-slate-100 px-1.5 py-0.5 font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                              <Camera className="h-2.5 w-2.5" /> {row.photo_count} photo{row.photo_count === 1 ? '' : 's'}
                            </span>
                          )}
                          {detailText && <span>{detailText}</span>}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5">
                        <div className="font-medium text-slate-800 dark:text-slate-100">
                          {row.actor_name}
                        </div>
                        <div className="font-mono-code text-[10px] text-slate-400">
                          {row.actor_role}
                        </div>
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
          itemLabel="log entries"
        />
      </div>
    </div>
  );
}
