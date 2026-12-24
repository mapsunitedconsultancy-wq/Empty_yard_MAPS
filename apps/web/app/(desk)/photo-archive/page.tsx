'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Archive, Download, RefreshCw } from 'lucide-react';
import { useDepotSession } from '@/components/providers';
import { EmptyTableState, ErrorBanner, PageSkeleton } from '@/components/ui/enterprise-states';
import { LocationChip } from '@/components/ui/location-chip';
import { StatusChip } from '@/components/ui/status-chip';
import { usePhotoArchiveData } from '@/lib/data';
import { formatIstDateTime } from '@/lib/domain/dates';
import { formatContainerNo } from '@/lib/domain/iso6346';
import { syncSend } from '@/lib/sync';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function PhotoArchivePage() {
  const { activeDepotId } = useDepotSession();
  const archiveQuery = usePhotoArchiveData(activeDepotId);
  const [note, setNote] = useState<string | null>(null);
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  async function handleRebuild(visitId: string) {
    if (!activeDepotId) return;
    setNote(null);
    const cmdId = await syncSend(
      'photo_archive.rebuild',
      { visit_id: visitId },
      { depotId: activeDepotId }
    );
    setNote(`Server ZIP rebuild requested (${cmdId.slice(0, 8)}...) — queued in photo_zip_jobs.`);
  }

  async function handleBulkExport() {
    if (!activeDepotId) return;
    setNote(null);
    const cmdId = await syncSend(
      'photo_export.request',
      {
        filters: { from: fromDate || null, to: toDate || null },
        estimated_photo_count: 0,
      },
      { depotId: activeDepotId }
    );
    setNote(`Bulk ZIP export queued on server (${cmdId.slice(0, 8)}...) — exports auto-expire after 7 days.`);
  }

  if (archiveQuery.isLoading) return <PageSkeleton title="Photo Archive" />;
  if (archiveQuery.error) {
    return (
      <ErrorBanner
        message="Unable to load photo archives."
        onRetry={() => void archiveQuery.refetch()}
      />
    );
  }

  const archives = archiveQuery.data?.archives ?? [];
  const exportsList = archiveQuery.data?.exports ?? [];
  const pending = archiveQuery.data?.pendingPhotos ?? [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold">Photo Archive &amp; Bulk ZIP</h1>
          <p className="text-xs text-slate-500">
            Server-built versioned visit ZIPs (private <code className="font-mono-code">records</code> bucket) &amp; 7-day bulk exports (private <code className="font-mono-code">exports</code> bucket). Never zipped in browser.
          </p>
        </div>
        <Link
          href="/surveyor"
          className="rounded-lg border border-[#E2DBD0] bg-white px-3 py-1.5 text-xs font-semibold hover:border-[#E88B2A] dark:border-slate-700 dark:bg-slate-900"
        >
          Open Surveyor App
        </Link>
      </div>

      {note && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800">
          {note}
        </div>
      )}

      {/* Bulk Export Request Card */}
      <div className="flex flex-wrap items-end gap-3 rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-600">From Date</label>
          <input
            type="date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            className="h-9 rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-600">To Date</label>
          <input
            type="date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            className="h-9 rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
          />
        </div>
        <button
          type="button"
          onClick={() => void handleBulkExport()}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#E88B2A] px-4 text-xs font-semibold text-[#0A1628] hover:opacity-95"
        >
          <Archive className="h-3.5 w-3.5" /> Request Bulk ZIP Export
        </button>
      </div>

      {/* Pending Quick Survey Photos */}
      <div className="overflow-hidden rounded-xl border border-[#E2DBD0] bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="border-b border-[#E2DBD0] px-4 py-3 text-sm font-semibold dark:border-slate-800">
          Pending Quick Survey Photos ({pending.length})
        </div>
        {pending.length === 0 ? (
          <EmptyTableState title="No pending photos" description="Every Quick Survey has completed all 8 standard angles." />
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
                      <Link href={`/containers/${encodeURIComponent(p.container_no)}`} className="font-mono-code font-semibold hover:text-[#E88B2A]">
                        {formatContainerNo(p.container_no)}
                      </Link>
                    </td>
                    <td className="px-3 py-2"><LocationChip slotCode={p.slot_code} tier={p.tier} /></td>
                    <td className="font-mono-code px-3 py-2">{p.photo_count}/8</td>
                    <td className="font-mono-code px-3 py-2 text-slate-500">{formatIstDateTime(p.photos_due_at)}</td>
                    <td className="px-3 py-2"><StatusChip status={p.is_overdue ? 'Overdue' : 'Pending'} /></td>
                    <td className="px-3 py-2 text-right">
                      <a
                        href={`/api/docs/container-bundle/${encodeURIComponent(p.visit_id)}`}
                        download
                        title="Download reports + submitted photos as ZIP"
                        className="inline-flex items-center gap-1 rounded border border-[#E2DBD0] bg-white px-2 py-1 text-[11px] font-semibold hover:border-[#E88B2A] dark:border-slate-700 dark:bg-slate-800"
                      >
                        <Download className="h-3 w-3" /> ZIP
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Per-Visit Archives */}
      <div className="overflow-hidden rounded-xl border border-[#E2DBD0] bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="border-b border-[#E2DBD0] px-4 py-3 text-sm font-semibold dark:border-slate-800">
          Visit Photo Archives ({archives.length})
        </div>
        {archives.length === 0 ? (
          <EmptyTableState
            title="No archive ZIPs built yet"
            description="Archives are generated automatically on Gate Out by the photo-zip Edge Function worker."
          />
        ) : (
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
                    <td className="font-mono-code px-3 py-2 font-semibold">{formatContainerNo(a.container_no)}</td>
                    <td className="font-mono-code px-3 py-2">v{a.version}</td>
                    <td className="font-mono-code px-3 py-2">{a.photo_count}</td>
                    <td className="font-mono-code px-3 py-2">{formatBytes(a.bytes)}</td>
                    <td className="font-mono-code px-3 py-2 text-slate-500">{formatIstDateTime(a.made_at)}</td>
                    <td className="px-3 py-2 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <a
                          href={`/api/docs/container-bundle/${encodeURIComponent(a.visit_id)}`}
                          download
                          title="Download 3 reports + all submitted photos as ZIP"
                          className="inline-flex items-center gap-1 rounded border border-[#E88B2A]/60 bg-[#E88B2A]/10 px-2 py-1 text-[11px] font-semibold text-[#0A1628] hover:bg-[#E88B2A]/20 dark:text-[#E88B2A]"
                        >
                          <Download className="h-3 w-3" /> Bundle
                        </a>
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
        )}
      </div>

      {/* Bulk Export Jobs */}
      <div className="overflow-hidden rounded-xl border border-[#E2DBD0] bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="border-b border-[#E2DBD0] px-4 py-3 text-sm font-semibold dark:border-slate-800">
          Bulk Export Jobs ({exportsList.length})
        </div>
        {exportsList.length === 0 ? (
          <EmptyTableState title="No bulk exports requested yet" />
        ) : (
          <div className="divide-y divide-slate-100 text-xs dark:divide-slate-800">
            {exportsList.map((ex) => (
              <div key={ex.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                <div>
                  <div className="font-mono-code font-semibold">{ex.id.slice(0, 8)}</div>
                  <div className="text-[11px] text-slate-500">
                    {ex.visit_count} visit(s) · {ex.photo_count} photo(s) · Expires {formatIstDateTime(ex.expires_at)}
                  </div>
                </div>
                <StatusChip status={ex.status} />
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
