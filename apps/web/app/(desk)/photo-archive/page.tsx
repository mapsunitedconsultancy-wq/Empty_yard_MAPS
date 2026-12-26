'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { AlertCircle, Archive, CheckCircle2, Download, RefreshCw, Search } from 'lucide-react';
import { useDepotSession } from '@/components/providers';
import { EmptyTableState, ErrorBanner, PageSkeleton } from '@/components/ui/enterprise-states';
import { LocationChip } from '@/components/ui/location-chip';
import { GradeChip, StatusChip } from '@/components/ui/status-chip';
import { ZipDownloadButton } from '@/components/ui/zip-download-button';
import { usePhotoArchiveData } from '@/lib/data';
import { formatIstDateTime } from '@/lib/domain/dates';
import { formatContainerNo } from '@/lib/domain/iso6346';
import { syncSend } from '@/lib/sync';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function DocPill({ label, ready }: { label: string; ready: boolean }) {
  return (
    <span
      className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
        ready
          ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
          : 'border-slate-200 bg-slate-50 text-slate-400 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-500'
      }`}
    >
      {label}
    </span>
  );
}

export default function PhotoArchivePage() {
  const { activeDepotId } = useDepotSession();
  const archiveQuery = usePhotoArchiveData(activeDepotId);
  const [note, setNote] = useState<string | null>(null);
  const [errorNote, setErrorNote] = useState<string | null>(null);
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [search, setSearch] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const visits = useMemo(
    () => (archiveQuery.data?.visits ?? []).filter((v) => Boolean(v.slot_code)),
    [archiveQuery.data?.visits]
  );
  const archives = archiveQuery.data?.archives ?? [];
  const exportsList = archiveQuery.data?.exports ?? [];
  const pending = useMemo(
    () => (archiveQuery.data?.pendingPhotos ?? []).filter((p) => Boolean(p.slot_code)),
    [archiveQuery.data?.pendingPhotos]
  );
  const warnings = archiveQuery.data?.warnings ?? [];

  const filteredVisits = useMemo(() => {
    const q = search.trim().toUpperCase().replace(/\s+/g, '');
    return visits.filter((v) => {
      if (q) {
        const hay = `${v.container_no} ${v.owner_name ?? ''} ${v.slot_code ?? ''} ${v.survey_number ?? ''}`
          .toUpperCase()
          .replace(/\s+/g, '');
        if (!hay.includes(q)) return false;
      }
      if (fromDate && v.in_at && v.in_at < `${fromDate}T00:00:00+05:30`) return false;
      if (toDate && v.in_at && v.in_at > `${toDate}T23:59:59+05:30`) return false;
      return true;
    });
  }, [visits, search, fromDate, toDate]);

  const withPhotosCount = useMemo(
    () => visits.filter((v) => v.photo_count > 0).length,
    [visits]
  );

  function toggleVisitSelection(visitId: string) {
    setSelectedIds((prev) => {
      if (prev.includes(visitId)) return prev.filter((id) => id !== visitId);
      if (prev.length >= 15) {
        setErrorNote('Select up to 15 containers per instant bulk ZIP download.');
        return prev;
      }
      return [...prev, visitId];
    });
  }

  function toggleSelectVisible() {
    const visibleIds = filteredVisits.slice(0, 15).map((v) => v.visit_id);
    const allSelected =
      visibleIds.length > 0 && visibleIds.every((id) => selectedIds.includes(id));
    setSelectedIds(allSelected ? [] : visibleIds);
  }

  async function handleRebuild(visitId: string) {
    if (!activeDepotId) return;
    setNote(null);
    setErrorNote(null);
    const cmdId = await syncSend(
      'photo_archive.rebuild',
      { visit_id: visitId },
      { depotId: activeDepotId }
    );
    setNote(`Server ZIP rebuild requested (${cmdId.slice(0, 8)}...) — queued in photo_zip_jobs.`);
  }

  async function handleQueueBulkExport() {
    if (!activeDepotId) return;
    setNote(null);
    setErrorNote(null);
    const cmdId = await syncSend(
      'photo_export.request',
      {
        filters: { from: fromDate || null, to: toDate || null },
        estimated_photo_count: 0,
      },
      { depotId: activeDepotId }
    );
    setNote(
      `Background ZIP export queued (${cmdId.slice(0, 8)}...). Tip: use "Download Instant ZIP" for immediate download without waiting for the worker.`
    );
  }

  if (archiveQuery.isLoading) return <PageSkeleton title="Photo Archive" />;
  if (archiveQuery.error) {
    return (
      <ErrorBanner
        message="Unable to load container photo & report archives."
        onRetry={() => void archiveQuery.refetch()}
      />
    );
  }

  const bulkBody =
    selectedIds.length > 0
      ? { depotId: activeDepotId, visitIds: selectedIds }
      : {
          depotId: activeDepotId,
          ...(fromDate ? { from: fromDate } : {}),
          ...(toDate ? { to: toDate } : {}),
        };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold">Photo Archive &amp; ZIP Bundles</h1>
          <p className="text-xs text-slate-500">
            Download any container&apos;s <strong className="text-slate-700 dark:text-slate-300">3 PDF reports (Survey, Gate Pass, EIR)</strong> plus <strong className="text-slate-700 dark:text-slate-300">all submitted photos (up to 8 angles)</strong> directly as a ZIP — works immediately for open and closed visits.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void archiveQuery.refetch()}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#E2DBD0] bg-white px-3 text-xs font-semibold hover:border-[#E88B2A] dark:border-slate-700 dark:bg-slate-900"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </button>
          <Link
            href="/surveyor"
            className="inline-flex h-9 items-center rounded-lg border border-[#E2DBD0] bg-white px-3 text-xs font-semibold hover:border-[#E88B2A] dark:border-slate-700 dark:bg-slate-900"
          >
            Open Surveyor App
          </Link>
        </div>
      </div>

      {/* Summary Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] text-slate-500">Container Visits</div>
          <div className="font-mono-code mt-0.5 text-xl font-bold">{visits.length}</div>
        </div>
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] text-slate-500">Visits with Photos</div>
          <div className="font-mono-code mt-0.5 text-xl font-bold text-emerald-600">{withPhotosCount}</div>
        </div>
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] text-slate-500">Pending Quick Surveys</div>
          <div className="font-mono-code mt-0.5 text-xl font-bold text-amber-600">{pending.length}</div>
        </div>
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] text-slate-500">Worker Archives Built</div>
          <div className="font-mono-code mt-0.5 text-xl font-bold">{archives.length}</div>
        </div>
      </div>

      {note && (
        <div className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{note}</span>
        </div>
      )}

      {errorNote && (
        <div className="flex items-start justify-between gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800">
          <span className="flex items-start gap-2">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{errorNote}</span>
          </span>
          <button
            type="button"
            onClick={() => setErrorNote(null)}
            className="text-[11px] font-semibold underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {warnings.length > 0 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-[11px] text-amber-900">
          <strong>Note:</strong> Some background archive views could not be loaded ({warnings.join(' · ')}). Instant container ZIP downloads below still work directly.
        </div>
      )}

      {/* Bulk Download / Filter Card */}
      <div className="flex flex-wrap items-end gap-3 rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="min-w-[180px] flex-1">
          <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
            Search Container / Line / Slot
          </label>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search container, line, or slot..."
              className="h-9 w-full rounded-lg border border-[#E2DBD0] pl-8 pr-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
            />
          </div>
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
            From Date
          </label>
          <input
            type="date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            className="h-9 rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
            To Date
          </label>
          <input
            type="date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            className="h-9 rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
          />
        </div>
        <ZipDownloadButton
          url="/api/docs/bulk-bundle"
          method="POST"
          body={bulkBody}
          disabled={!activeDepotId || filteredVisits.length === 0}
          label={
            selectedIds.length > 0
              ? `Download Selected ZIP (${selectedIds.length})`
              : 'Download Instant Bulk ZIP (up to 15)'
          }
          title="Download 3 reports + all submitted photos for selected or filtered containers immediately"
          onError={(msg) => setErrorNote(msg)}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#E88B2A] px-4 text-xs font-semibold text-[#0A1628] transition hover:opacity-95 disabled:opacity-50"
        />
        <button
          type="button"
          onClick={() => void handleQueueBulkExport()}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#E2DBD0] bg-white px-3 text-xs font-semibold hover:border-[#E88B2A] dark:border-slate-700 dark:bg-slate-800"
        >
          <Archive className="h-3.5 w-3.5" /> Queue Worker Export
        </button>
      </div>

      {/* Primary Table: All Container Visits with Instant Bundle ZIP Download */}
      <div className="overflow-hidden rounded-xl border border-[#E2DBD0] bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2DBD0] px-4 py-3 dark:border-slate-800">
          <div>
            <h2 className="text-sm font-semibold">
              All Container Reports &amp; Photo Bundles ({filteredVisits.length})
            </h2>
            <p className="text-[11px] text-slate-500">
              Every container visit includes Survey Report PDF, Gate Pass PDF, EIR PDF, and all submitted photos.
            </p>
          </div>
          {selectedIds.length > 0 && (
            <button
              type="button"
              onClick={() => setSelectedIds([])}
              className="text-xs font-semibold text-[#E88B2A] hover:underline"
            >
              Clear selection ({selectedIds.length})
            </button>
          )}
        </div>
        {filteredVisits.length === 0 ? (
          <EmptyTableState
            title="No matching containers"
            description="Containers appear here immediately after Gate In or survey submission."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-800">
                <tr>
                  <th className="w-9 px-3 py-2">
                    <input
                      type="checkbox"
                      aria-label="Select first 15 containers"
                      checked={
                        filteredVisits.length > 0 &&
                        filteredVisits
                          .slice(0, 15)
                          .every((v) => selectedIds.includes(v.visit_id))
                      }
                      onChange={toggleSelectVisible}
                    />
                  </th>
                  <th className="px-3 py-2 font-semibold">Container</th>
                  <th className="px-3 py-2 font-semibold">Line</th>
                  <th className="px-3 py-2 font-semibold">Status / Grade</th>
                  <th className="px-3 py-2 font-semibold">Location</th>
                  <th className="px-3 py-2 font-semibold">Reports Ready</th>
                  <th className="px-3 py-2 font-semibold">Photos</th>
                  <th className="px-3 py-2 font-semibold">Gate In (IST)</th>
                  <th className="px-3 py-2 text-right font-semibold">Download</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredVisits.map((v) => (
                  <tr key={v.visit_id} className="hover:bg-amber-50/40 dark:hover:bg-slate-800/40">
                    <td className="px-3 py-2">
                      <input
                        type="checkbox"
                        aria-label={`Select ${v.container_no}`}
                        checked={selectedIds.includes(v.visit_id)}
                        onChange={() => toggleVisitSelection(v.visit_id)}
                      />
                    </td>
                    <td className="px-3 py-2">
                      <Link
                        href={`/containers/${encodeURIComponent(v.container_no)}`}
                        className="font-mono-code font-semibold text-[#0A1628] hover:text-[#E88B2A] hover:underline dark:text-slate-100"
                      >
                        {formatContainerNo(v.container_no)}
                      </Link>
                      {v.iso_code && (
                        <div className="font-mono-code text-[10px] text-slate-400">{v.iso_code}</div>
                      )}
                    </td>
                    <td className="px-3 py-2">{v.owner_name ?? '—'}</td>
                    <td className="px-3 py-2">
                      <div className="flex flex-wrap items-center gap-1">
                        <StatusChip status={v.status} />
                        {v.grade && <GradeChip grade={v.grade} />}
                      </div>
                    </td>
                    <td className="px-3 py-2">
                      <LocationChip slotCode={v.slot_code} tier={v.tier} />
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex flex-wrap gap-1">
                        <DocPill label="SRV" ready={v.has_survey} />
                        <DocPill label="GP" ready={v.has_gate_pass} />
                        <DocPill label="EIR" ready={v.has_eir} />
                      </div>
                    </td>
                    <td className="font-mono-code whitespace-nowrap px-3 py-2">
                      <span
                        className={
                          v.photo_count >= 8
                            ? 'font-semibold text-emerald-600'
                            : v.photo_count > 0
                              ? 'font-semibold text-amber-600'
                              : 'text-slate-400'
                        }
                      >
                        {v.photo_count}/8
                      </span>
                    </td>
                    <td className="font-mono-code whitespace-nowrap px-3 py-2 text-slate-500">
                      {v.in_at ? formatIstDateTime(v.in_at) : '—'}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <ZipDownloadButton
                        url={`/api/docs/container-bundle/${encodeURIComponent(v.visit_id)}`}
                        fallbackFilename={`${v.container_no}_reports_and_photos.zip`}
                        label="Download ZIP"
                        onError={(msg) => setErrorNote(msg)}
                        className="inline-flex items-center gap-1 rounded-md bg-[#0A1628] px-2.5 py-1.5 text-[11px] font-semibold text-white transition hover:bg-[#16263F] disabled:opacity-50 dark:bg-[#E88B2A] dark:text-[#0A1628]"
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Pending Quick Survey Photos */}
      <div className="overflow-hidden rounded-xl border border-[#E2DBD0] bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="border-b border-[#E2DBD0] px-4 py-3 text-sm font-semibold dark:border-slate-800">
          Pending Quick Survey Photos ({pending.length})
        </div>
        {pending.length === 0 ? (
          <EmptyTableState
            title="No pending photos"
            description="Every Quick Survey has completed all 8 standard angles."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-800">
                <tr>
                  <th className="px-3 py-2 font-semibold">Container</th>
                  <th className="px-3 py-2 font-semibold">Location</th>
                  <th className="px-3 py-2 font-semibold">Count</th>
                  <th className="px-3 py-2 font-semibold">Due (IST)</th>
                  <th className="px-3 py-2 font-semibold">Status</th>
                  <th className="px-3 py-2 text-right font-semibold">Bundle</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {pending.map((p) => (
                  <tr key={p.visit_id}>
                    <td className="px-3 py-2">
                      <Link
                        href={`/containers/${encodeURIComponent(p.container_no)}`}
                        className="font-mono-code font-semibold hover:text-[#E88B2A]"
                      >
                        {formatContainerNo(p.container_no)}
                      </Link>
                    </td>
                    <td className="px-3 py-2">
                      <LocationChip slotCode={p.slot_code} tier={p.tier} />
                    </td>
                    <td className="font-mono-code px-3 py-2">{p.photo_count}/8</td>
                    <td className="font-mono-code px-3 py-2 text-slate-500">
                      {formatIstDateTime(p.photos_due_at)}
                    </td>
                    <td className="px-3 py-2">
                      <StatusChip status={p.is_overdue ? 'Overdue' : 'Pending'} />
                    </td>
                    <td className="px-3 py-2 text-right">
                      <ZipDownloadButton
                        url={`/api/docs/container-bundle/${encodeURIComponent(p.visit_id)}`}
                        fallbackFilename={`${p.container_no}_reports_and_photos.zip`}
                        onError={(msg) => setErrorNote(msg)}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Per-Visit Background Archives (Gate Out worker) */}
      {archives.length > 0 && (
        <div className="overflow-hidden rounded-xl border border-[#E2DBD0] bg-white dark:border-slate-800 dark:bg-slate-900">
          <div className="border-b border-[#E2DBD0] px-4 py-3 text-sm font-semibold dark:border-slate-800">
            Stored Worker Archives ({archives.length})
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-800">
                <tr>
                  <th className="px-3 py-2 font-semibold">Container</th>
                  <th className="px-3 py-2 font-semibold">Version</th>
                  <th className="px-3 py-2 font-semibold">Photos</th>
                  <th className="px-3 py-2 font-semibold">Size</th>
                  <th className="px-3 py-2 font-semibold">Made (IST)</th>
                  <th className="px-3 py-2 text-right font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {archives.map((a) => (
                  <tr key={a.id}>
                    <td className="font-mono-code px-3 py-2 font-semibold">
                      {formatContainerNo(a.container_no)}
                    </td>
                    <td className="font-mono-code px-3 py-2">v{a.version}</td>
                    <td className="font-mono-code px-3 py-2">{a.photo_count}</td>
                    <td className="font-mono-code px-3 py-2">{formatBytes(a.bytes)}</td>
                    <td className="font-mono-code px-3 py-2 text-slate-500">
                      {formatIstDateTime(a.made_at)}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <ZipDownloadButton
                          url={`/api/docs/container-bundle/${encodeURIComponent(a.visit_id)}`}
                          fallbackFilename={`${a.container_no}_reports_and_photos.zip`}
                          label="Bundle"
                          onError={(msg) => setErrorNote(msg)}
                          className="inline-flex items-center gap-1 rounded border border-[#E88B2A]/60 bg-[#E88B2A]/10 px-2 py-1 text-[11px] font-semibold text-[#0A1628] hover:bg-[#E88B2A]/20 dark:text-[#E88B2A]"
                        />
                        {a.signed_url && (
                          <a
                            href={a.signed_url}
                            className="inline-flex items-center gap-1 rounded border border-[#E2DBD0] bg-white px-2 py-1 text-[11px] font-semibold hover:border-[#E88B2A]"
                          >
                            <Download className="h-3 w-3" /> Photos
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleRebuild(a.visit_id)}
                          className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-[11px] hover:border-[#E88B2A]"
                        >
                          <RefreshCw className="h-3 w-3" /> Rebuild
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Bulk Worker Export Jobs (with signed download links when ready) */}
      {exportsList.length > 0 && (
        <div className="overflow-hidden rounded-xl border border-[#E2DBD0] bg-white dark:border-slate-800 dark:bg-slate-900">
          <div className="border-b border-[#E2DBD0] px-4 py-3 text-sm font-semibold dark:border-slate-800">
            Queued Worker Export Jobs ({exportsList.length})
          </div>
          <div className="divide-y divide-slate-100 text-xs dark:divide-slate-800">
            {exportsList.map((ex) => (
              <div
                key={ex.id}
                className="flex flex-wrap items-center justify-between gap-2 px-4 py-3"
              >
                <div>
                  <div className="font-mono-code font-semibold">{ex.id.slice(0, 8)}</div>
                  <div className="text-[11px] text-slate-500">
                    {ex.visit_count} visit(s) · {ex.photo_count} photo(s) · Expires{' '}
                    {formatIstDateTime(ex.expires_at)}
                    {ex.error ? ` · ${ex.error}` : ''}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {ex.parts.map((pt, idx) =>
                    pt.signed_url ? (
                      <a
                        key={`${ex.id}-${idx}`}
                        href={pt.signed_url}
                        className="inline-flex items-center gap-1 rounded border border-[#E2DBD0] bg-white px-2 py-1 text-[11px] font-semibold hover:border-[#E88B2A]"
                      >
                        <Download className="h-3 w-3" /> {pt.label ?? `Part ${idx + 1}`}
                      </a>
                    ) : null
                  )}
                  <StatusChip status={ex.status} />
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
