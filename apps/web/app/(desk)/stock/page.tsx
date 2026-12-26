'use client';

import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Download, FileText, Grid3X3, Map as MapIcon, Search, Table as TableIcon } from 'lucide-react';
import { useDepotSession } from '@/components/providers';
import {
  EmptyTableState,
  ErrorBanner,
  PageSkeleton,
  SimplePagination,
} from '@/components/ui/enterprise-states';
import { LocationChip } from '@/components/ui/location-chip';
import { GradeChip, StatusChip } from '@/components/ui/status-chip';
import { ZipDownloadButton } from '@/components/ui/zip-download-button';
import { useDailyStock } from '@/lib/data';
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

function StockContent() {
  const searchParams = useSearchParams();
  const { activeDepotId } = useDepotSession();
  const stockQuery = useDailyStock(activeDepotId);
  const inputRef = useRef<HTMLInputElement>(null);

  const [view, setView] = useState<'table' | 'board'>('table');
  const [search, setSearch] = useState(searchParams.get('q') ?? '');
  const [debounced, setDebounced] = useState(search);
  const [lineFilter, setLineFilter] = useState('');
  const [sizeFilter, setSizeFilter] = useState('');
  const [gradeFilter, setGradeFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [blockFilter, setBlockFilter] = useState('');
  const [dwellFilter, setDwellFilter] = useState('');
  const [photoFilter, setPhotoFilter] = useState(searchParams.get('photo') ?? '');
  const [selectedNos, setSelectedNos] = useState<Set<string>>(new Set());
  const [page, setPage] = useState(1);

  useEffect(() => {
    const p = searchParams.get('photo') ?? '';
    setPhotoFilter(p);
    setPage(1);
  }, [searchParams]);

  useEffect(() => {
    if (searchParams.get('mode') === 'find') {
      setTimeout(() => inputRef.current?.focus(), 60);
    }
  }, [searchParams]);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(search), 150);
    return () => clearTimeout(t);
  }, [search]);

  const rows = useMemo(() => stockQuery.data ?? [], [stockQuery.data]);

  const filterOptions = useMemo(() => {
    const lines = Array.from(new Set(rows.map((r) => r.owner_name).filter(Boolean))).sort() as string[];
    const statuses = Array.from(new Set(rows.map((r) => r.status))).sort();
    const blocks = Array.from(new Set(rows.map((r) => r.block_code).filter(Boolean))).sort() as string[];
    return { lines, statuses, blocks };
  }, [rows]);

  const filtered = useMemo(() => {
    const q = debounced.trim().toUpperCase().replace(/\s+/g, '');
    return rows.filter((r) => {
      if (q) {
        const hay = `${r.container_no} ${r.slot_code ?? ''} ${r.owner_name ?? ''}`.toUpperCase().replace(/\s+/g, '');
        if (!hay.includes(q)) return false;
      }
      if (lineFilter && r.owner_name !== lineFilter) return false;
      if (sizeFilter && String(r.size_ft ?? '') !== sizeFilter) return false;
      if (gradeFilter && r.grade !== gradeFilter) return false;
      if (statusFilter && r.status !== statusFilter) return false;
      if (blockFilter && r.block_code !== blockFilter) return false;
      if (dwellFilter === '30+' && r.dwell_days_ist < 30) return false;
      if (dwellFilter === '60+' && r.dwell_days_ist < 60) return false;
      if (photoFilter === 'pending') {
        if (r.photo_status !== 'pending' && r.photo_status !== 'partial') return false;
      } else if (photoFilter && r.photo_status !== photoFilter) {
        return false;
      }
      return true;
    });
  }, [rows, debounced, lineFilter, sizeFilter, gradeFilter, statusFilter, blockFilter, dwellFilter, photoFilter]);

  const pageSize = 25;
  const safePage = Math.min(page, Math.max(1, Math.ceil(filtered.length / pageSize)));
  const pageRows = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);

  const stockBoard = useMemo(() => {
    const map = new Map<string, { name: string; s20: number; s40: number; s45: number; rf: number; total: number }>();
    for (const r of filtered) {
      const name = r.owner_name ?? 'Unassigned';
      const cur = map.get(name) ?? { name, s20: 0, s40: 0, s45: 0, rf: 0, total: 0 };
      if (r.type_group === 'RF') cur.rf += 1;
      else if (r.size_ft === 45) cur.s45 += 1;
      else if (r.size_ft === 40) cur.s40 += 1;
      else cur.s20 += 1;
      cur.total += 1;
      map.set(name, cur);
    }
    return Array.from(map.values()).sort((a, b) => b.total - a.total);
  }, [filtered]);

  const handleExport = () => {
    downloadCsvUtf8(
      'MAPS_ECY_Empty_Stock.csv',
      ['Container', 'ISO', 'Size', 'Line', 'Grade', 'Cleanliness', 'Status', 'Slot', 'Tier', 'Photos', 'Gate In (IST)', 'Dwell Days'],
      filtered.map((r) => [
        r.container_no,
        r.iso_code ?? '',
        r.size_ft ?? '',
        r.owner_name ?? '',
        r.grade ?? '',
        r.cleanliness ?? '',
        r.status,
        r.slot_code ?? '',
        r.tier ?? '',
        r.photo_status,
        formatIstDateTime(r.in_at),
        r.dwell_days_ist,
      ])
    );
  };

  if (stockQuery.isLoading) {
    return <PageSkeleton title="Empty Stock" />;
  }

  if (stockQuery.error) {
    return (
      <ErrorBanner
        message="Unable to load live empty stock from the database."
        onRetry={() => void stockQuery.refetch()}
      />
    );
  }

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold">Empty Stock</h1>
          <p className="text-xs text-slate-500">
            Live container inventory across lines, grades, cleanliness, photo status, and yard blocks
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-slate-300/60 bg-slate-200/80 p-0.5 dark:border-slate-700 dark:bg-slate-800">
            <button
              type="button"
              onClick={() => setView('table')}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-medium ${
                view === 'table' ? 'bg-white shadow-xs dark:bg-slate-900' : 'text-slate-500'
              }`}
            >
              <TableIcon className="h-3.5 w-3.5" /> Table
            </button>
            <button
              type="button"
              onClick={() => setView('board')}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-medium ${
                view === 'board' ? 'bg-white shadow-xs dark:bg-slate-900' : 'text-slate-500'
              }`}
            >
              <Grid3X3 className="h-3.5 w-3.5" /> Stock board
            </button>
            <Link
              href="/map"
              className="inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-medium text-slate-500 hover:text-[#0A1628]"
            >
              <MapIcon className="h-3.5 w-3.5" /> Map
            </Link>
          </div>
          <button
            type="button"
            onClick={handleExport}
            disabled={filtered.length === 0}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium hover:border-[#E88B2A] disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900"
          >
            <Download className="h-3.5 w-3.5" /> CSV
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#E2DBD0] bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex min-w-[220px] flex-1 items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-800">
          <Search className="h-3.5 w-3.5 text-slate-400" />
          <input
            ref={inputRef}
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Container no, slot ID, or shipping line..."
            className="w-full bg-transparent text-xs outline-none"
          />
        </div>
        <select value={lineFilter} onChange={(e) => { setLineFilter(e.target.value); setPage(1); }} className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800">
          <option value="">All Lines</option>
          {filterOptions.lines.map((l) => <option key={l} value={l}>{l}</option>)}
        </select>
        <select value={sizeFilter} onChange={(e) => { setSizeFilter(e.target.value); setPage(1); }} className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800">
          <option value="">All Sizes</option>
          <option value="20">20 ft</option>
          <option value="40">40 ft</option>
          <option value="45">45 ft</option>
        </select>
        <select value={gradeFilter} onChange={(e) => { setGradeFilter(e.target.value); setPage(1); }} className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800">
          <option value="">All Grades</option>
          <option value="A">Grade A</option>
          <option value="B">Grade B</option>
          <option value="C">Grade C</option>
          <option value="D">Grade D</option>
        </select>
        <select value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }} className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800">
          <option value="">All Statuses</option>
          {filterOptions.statuses.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
        <select value={blockFilter} onChange={(e) => { setBlockFilter(e.target.value); setPage(1); }} className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800">
          <option value="">All Blocks</option>
          {filterOptions.blocks.map((b) => <option key={b} value={b}>Block {b}</option>)}
        </select>
        <select value={dwellFilter} onChange={(e) => { setDwellFilter(e.target.value); setPage(1); }} className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800">
          <option value="">Any Dwell</option>
          <option value="30+">30+ days</option>
          <option value="60+">60+ days</option>
        </select>
        <select value={photoFilter} onChange={(e) => { setPhotoFilter(e.target.value); setPage(1); }} className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800">
          <option value="">All Photos</option>
          <option value="pending">Pending</option>
          <option value="partial">Partial</option>
          <option value="complete">Complete</option>
          <option value="added_later">Added later</option>
        </select>
      </div>

      {/* Content */}
      {selectedNos.size > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E88B2A]/60 bg-amber-50/90 px-4 py-2.5 text-xs dark:border-amber-700 dark:bg-amber-950/40">
          <span className="font-semibold text-[#0A1628] dark:text-amber-100">
            {selectedNos.size} container(s) selected
          </span>
          <div className="flex items-center gap-2">
            <Link
              href={`/release-orders?tab=letters&new=1&containers=${encodeURIComponent(Array.from(selectedNos).join(','))}`}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#E88B2A] px-3 text-xs font-semibold text-[#0A1628] hover:opacity-95"
            >
              <FileText className="h-3.5 w-3.5" /> Make release letter
            </Link>
            <button
              type="button"
              onClick={() => setSelectedNos(new Set())}
              className="rounded-lg border border-[#E2DBD0] bg-white px-2.5 py-1 text-xs font-medium hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900"
            >
              Clear
            </button>
          </div>
        </div>
      )}

      {view === 'board' ? (
        <div className="overflow-x-auto rounded-xl border border-[#E2DBD0] bg-white dark:border-slate-800 dark:bg-slate-900">
          {stockBoard.length === 0 ? (
            <EmptyTableState title="No containers in yard" description="Containers will appear here after Gate In completes." />
          ) : (
            <table className="w-full text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-800">
                <tr>
                  <th className="p-2.5 text-left">Line / Lessor</th>
                  <th className="p-2.5 text-right">20 ft</th>
                  <th className="p-2.5 text-right">40 ft</th>
                  <th className="p-2.5 text-right">45 ft</th>
                  <th className="p-2.5 text-right">Reefer</th>
                  <th className="p-2.5 text-right">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {stockBoard.map((row) => (
                  <tr key={row.name} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="p-2.5 font-semibold">{row.name}</td>
                    <td className="font-mono-code p-2.5 text-right tabular-nums">{row.s20}</td>
                    <td className="font-mono-code p-2.5 text-right tabular-nums">{row.s40}</td>
                    <td className="font-mono-code p-2.5 text-right tabular-nums">{row.s45}</td>
                    <td className="font-mono-code p-2.5 text-right tabular-nums">{row.rf}</td>
                    <td className="font-mono-code p-2.5 text-right font-bold tabular-nums">{row.total}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-[#E2DBD0] bg-white dark:border-slate-800 dark:bg-slate-900">
          {filtered.length === 0 ? (
            <EmptyTableState
              title="No matching containers"
              description={
                rows.length === 0
                  ? 'Your yard currently has zero open container visits.'
                  : 'Clear or adjust your filters to see matching containers.'
              }
              actionLabel={rows.length > 0 ? 'Clear filters' : undefined}
              onAction={
                rows.length > 0
                  ? () => {
                      setSearch('');
                      setLineFilter('');
                      setSizeFilter('');
                      setGradeFilter('');
                      setStatusFilter('');
                      setBlockFilter('');
                      setDwellFilter('');
                      setPhotoFilter('');
                    }
                  : undefined
              }
            />
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#E2DBD0] bg-slate-50 dark:border-slate-800 dark:bg-slate-800/70">
                    <tr>
                      <th className="w-9 px-3 py-2">
                        <input
                          type="checkbox"
                          aria-label="Select page containers"
                          checked={
                            pageRows.length > 0 &&
                            pageRows.every((r) => selectedNos.has(r.container_no))
                          }
                          onChange={(e) => {
                            const next = new Set(selectedNos);
                            for (const r of pageRows) {
                              if (e.target.checked) next.add(r.container_no);
                              else next.delete(r.container_no);
                            }
                            setSelectedNos(next);
                          }}
                        />
                      </th>
                      <th className="px-3 py-2 font-semibold">Container</th>
                      <th className="px-3 py-2 font-semibold">ISO</th>
                      <th className="px-3 py-2 font-semibold">Line</th>
                      <th className="px-3 py-2 font-semibold">Grade</th>
                      <th className="px-3 py-2 font-semibold">Status</th>
                      <th className="px-3 py-2 font-semibold">Location</th>
                      <th className="px-3 py-2 font-semibold">Photos</th>
                      <th className="px-3 py-2 font-semibold">Gate In (IST)</th>
                      <th className="px-3 py-2 text-right font-semibold">Dwell</th>
                      <th className="px-3 py-2 text-right font-semibold">Bundle</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {pageRows.map((r) => (
                      <tr key={r.visit_id} className="hover:bg-amber-50/40 dark:hover:bg-slate-800/40">
                        <td className="px-3 py-2">
                          <input
                            type="checkbox"
                            aria-label={`Select ${r.container_no}`}
                            checked={selectedNos.has(r.container_no)}
                            onChange={(e) => {
                              const next = new Set(selectedNos);
                              if (e.target.checked) next.add(r.container_no);
                              else next.delete(r.container_no);
                              setSelectedNos(next);
                            }}
                          />
                        </td>
                        <td className="px-3 py-2">
                          <Link
                            href={`/containers/${encodeURIComponent(r.container_no)}`}
                            className="font-mono-code font-semibold text-[#0A1628] hover:text-[#E88B2A] hover:underline dark:text-slate-100"
                          >
                            {formatContainerNo(r.container_no)}
                          </Link>
                        </td>
                        <td className="font-mono-code px-3 py-2 text-slate-600 dark:text-slate-300">
                          {r.iso_code ?? '—'}
                        </td>
                        <td className="px-3 py-2">{r.owner_name ?? '—'}</td>
                        <td className="px-3 py-2">
                          <GradeChip grade={r.grade} />
                        </td>
                        <td className="px-3 py-2">
                          <StatusChip status={r.status} />
                        </td>
                        <td className="px-3 py-2">
                          <LocationChip slotCode={r.slot_code} tier={r.tier} />
                        </td>
                        <td className="px-3 py-2">
                          <StatusChip status={r.photo_status} />
                        </td>
                        <td className="font-mono-code whitespace-nowrap px-3 py-2 text-slate-600 dark:text-slate-300">
                          {formatIstDateTime(r.in_at)}
                        </td>
                        <td className="font-mono-code px-3 py-2 text-right tabular-nums">
                          {r.dwell_days_ist}d
                        </td>
                        <td className="px-3 py-2 text-right">
                          <ZipDownloadButton
                            url={`/api/docs/container-bundle/${encodeURIComponent(r.visit_id)}`}
                            fallbackFilename={`${r.container_no}_reports_and_photos.zip`}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <SimplePagination
                totalItems={filtered.length}
                page={safePage}
                pageSize={pageSize}
                onPageChange={setPage}
                itemLabel="containers"
              />
            </>
          )}
        </div>
      )}
    </div>
  );
}

export default function EmptyStockPage() {
  return (
    <Suspense fallback={<PageSkeleton title="Empty Stock" />}>
      <StockContent />
    </Suspense>
  );
}
