'use client';

import { useMemo } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import {
  AlertCircle,
  ArrowRight,
  Clock,
  MapPin,
  Smartphone,
  Truck,
  Wrench,
} from 'lucide-react';
import { useDepotSession } from '@/components/providers';
import { EmptyTableState, ErrorBanner, PageSkeleton } from '@/components/ui/enterprise-states';
import { StatusChip } from '@/components/ui/status-chip';
import { useContinuityPacks, useDashboardData, useYardMapData } from '@/lib/data';
import { computeAttentionItems, formatEventSentence } from '@/lib/domain/attention';
import { formatIstTime } from '@/lib/domain/dates';
import { formatLineDisplayName } from '@/lib/domain/lines';
import { formatInrFromPaise, formatIndianDigits } from '@/lib/domain/money';

const YardLayoutSvg = dynamic(
  () => import('@/components/map/yard-layout-svg').then((m) => m.YardLayoutSvg),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-full w-full items-center justify-center text-xs text-slate-400">
        Loading yard footprint…
      </div>
    ),
  }
);

const MINI_MAP_LAYERS = {
  blockBadges: true,
  roadNames: true,
  oneWayArrows: true,
  truckRoute: false,
  dimensions: false,
  cameras: false,
  lightsFire: false,
  slotIds: false,
};

export default function DashboardPage() {
  const { activeDepotId, activeMembership } = useDepotSession();
  const canSeeBackup = ['depot_manager', 'gate_supervisor', 'company_admin', 'super_admin'].includes(
    activeMembership?.role ?? ''
  );
  const dashQuery = useDashboardData(activeDepotId);
  const packsQuery = useContinuityPacks(canSeeBackup ? activeDepotId : null);
  const mapQuery = useYardMapData(dashQuery.data ? activeDepotId : null);
  const latestPack = packsQuery.data?.[0] ?? null;
  const latestPackDownload =
    latestPack && Array.isArray(latestPack.downloads) && latestPack.downloads.length > 0
      ? latestPack.downloads[latestPack.downloads.length - 1]
      : null;

  const metrics = useMemo(() => {
    const stock = dashQuery.data?.stock ?? [];
    const totalInYard = stock.length;
    const totalTeus = stock.reduce((s, r) => s + (Number(r.teu) || (r.size_ft === 40 ? 2 : 1)), 0);
    const capacity = dashQuery.data?.slotCapacity ?? 0;
    const utilPct = capacity > 0 ? Math.round((totalInYard / capacity) * 100) : 0;
    const gateToday = dashQuery.data?.gateToday ?? [];
    const gateInToday = gateToday.filter((g) => g.direction === 'in').length;
    const gateOutToday = gateToday.filter((g) => g.direction === 'out').length;
    const available = stock.filter((r) => r.status === 'Available');
    const availableA = available.filter((r) => r.grade === 'A').length;
    const availableB = available.filter((r) => r.grade === 'B').length;
    const mrCount = stock.filter((r) =>
      ['Awaiting estimate', 'Estimate sent', 'Under repair', 'Awaiting re-inspection'].includes(r.status)
    ).length;
    const pendingPhotos = dashQuery.data?.pendingPhotos ?? [];
    const overduePhotos = pendingPhotos.filter((p) => p.is_overdue).length;

    return {
      totalInYard,
      totalTeus,
      capacity,
      utilPct,
      gateInToday,
      gateOutToday,
      availableCount: available.length,
      availableA,
      availableB,
      mrCount,
      awaitingApprovalCount: dashQuery.data?.estimatesAwaiting.length ?? 0,
      pendingPhotoCount: pendingPhotos.length,
      overduePhotos,
      monthRevenuePaise: dashQuery.data?.monthRevenuePaise ?? 0n,
      todayLoloCount: dashQuery.data?.todayLoloCount ?? 0,
      todayLoloPaise: dashQuery.data?.todayLoloPaise ?? 0n,
    };
  }, [dashQuery.data]);

  const attentionItems = useMemo(
    () => computeAttentionItems(dashQuery.data),
    [dashQuery.data]
  );

  const lineStock = useMemo(() => {
    const map = new Map<string, { name: string; s20: number; s40: number; total: number }>();
    for (const row of dashQuery.data?.stock ?? []) {
      const name = row.owner_name ? formatLineDisplayName(row.owner_name) : 'Unassigned';
      const cur = map.get(name) ?? { name, s20: 0, s40: 0, total: 0 };
      if (row.size_ft === 40 || row.size_ft === 45) cur.s40 += 1;
      else cur.s20 += 1;
      cur.total += 1;
      map.set(name, cur);
    }
    return Array.from(map.values()).sort((a, b) => b.total - a.total).slice(0, 7);
  }, [dashQuery.data?.stock]);

  const dwellBuckets = useMemo(() => {
    const stock = dashQuery.data?.stock ?? [];
    const defs = [
      { label: '1–7d', min: 1, max: 7, color: '#3E5C8A' },
      { label: '8–15d', min: 8, max: 15, color: '#3E5C8A' },
      { label: '16–30d', min: 16, max: 30, color: '#3E5C8A' },
      { label: '31–60d', min: 31, max: 60, color: '#D99A2B' },
      { label: '60+d', min: 61, max: 99999, color: '#9C4A3C' },
    ];
    return defs.map((d) => ({
      ...d,
      count: stock.filter((r) => r.dwell_days_ist >= d.min && r.dwell_days_ist <= d.max).length,
    }));
  }, [dashQuery.data?.stock]);

  if (dashQuery.isLoading) {
    return <PageSkeleton title="Dashboard" />;
  }

  if (dashQuery.error) {
    return (
      <ErrorBanner
        message="Unable to load depot dashboard metrics. Check your connection and try again."
        onRetry={() => void dashQuery.refetch()}
      />
    );
  }

  const maxLine = Math.max(...lineStock.map((l) => l.total), 1);
  const maxDwell = Math.max(...dwellBuckets.map((b) => b.count), 1);

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#0A1628] dark:text-white">
            Depot Operations Dashboard
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {activeMembership?.depot?.name ?? 'Depot'}
            {mapQuery.data?.layout ? ` · ${mapQuery.data.layout.name}` : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="rounded-lg border border-[#E3E5E9] bg-white px-3 py-1.5 text-xs font-semibold tabular-nums dark:border-slate-700 dark:bg-slate-900">
            LOLO today: {metrics.todayLoloCount} lifts · {formatInrFromPaise(metrics.todayLoloPaise, { showDecimals: false })}
          </div>
          <Link
            href="/map"
            className="rounded-lg border border-[#E3E5E9] bg-white px-3 py-1.5 text-xs font-semibold hover:border-[#E88B2A] dark:border-slate-700 dark:bg-slate-900"
          >
            Open Yard Map
          </Link>
          <Link
            href="/stock"
            className="rounded-lg bg-[#E88B2A] px-3 py-1.5 text-xs font-semibold text-[#0A1628] hover:opacity-95"
          >
            Empty Stock
          </Link>
        </div>
      </div>

      {/* Row 1: 6 Equal-Height KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        <Link href="/stock" className="rounded-xl border border-[#E3E5E9] bg-white p-4 transition-colors hover:border-[#E88B2A] dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs text-slate-500 dark:text-slate-400">Empties in yard</div>
          <div className="font-display mt-1 text-2xl font-bold tabular-nums">{formatIndianDigits(String(metrics.totalInYard))}</div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">{formatIndianDigits(String(Math.round(metrics.totalTeus)))} TEUs</div>
        </Link>

        <Link href="/map" className="rounded-xl border border-[#E3E5E9] bg-white p-4 transition-colors hover:border-[#E88B2A] dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs text-slate-500 dark:text-slate-400">Yard utilisation</div>
          <div className="font-display mt-1 text-2xl font-bold tabular-nums">{metrics.utilPct}%</div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">
            {Math.max(0, metrics.capacity - metrics.totalInYard)} free · {metrics.capacity} cap
          </div>
        </Link>

        <div className="rounded-xl border border-[#E3E5E9] bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs text-slate-500 dark:text-slate-400">Gate moves today</div>
          <div className="font-display mt-1 text-2xl font-bold tabular-nums">
            {metrics.gateInToday} / {metrics.gateOutToday}
          </div>
          <div className="mt-1 text-xs text-slate-500">In / Out (IST)</div>
        </div>

        <Link href="/stock" className="rounded-xl border border-[#E3E5E9] bg-white p-4 transition-colors hover:border-[#E88B2A] dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs text-slate-500 dark:text-slate-400">Available for release</div>
          <div className="font-display mt-1 text-2xl font-bold text-emerald-700 tabular-nums dark:text-emerald-400">
            {metrics.availableCount}
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">
            Grade A: {metrics.availableA} · B: {metrics.availableB}
          </div>
        </Link>

        <div className="rounded-xl border border-[#E3E5E9] bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs text-slate-500 dark:text-slate-400">In M&amp;R pipeline</div>
          <div className="font-display mt-1 text-2xl font-bold text-amber-700 tabular-nums dark:text-amber-400">
            {metrics.mrCount}
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">
            {metrics.awaitingApprovalCount} awaiting approval
          </div>
        </div>

        <div className="rounded-xl border border-[#E3E5E9] bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs text-slate-500 dark:text-slate-400">Revenue this month</div>
          <div className="font-display mt-1 text-2xl font-bold tabular-nums">
            {formatInrFromPaise(metrics.monthRevenuePaise, { showDecimals: false })}
          </div>
          <div className="mt-1 text-xs text-slate-500">Final tax invoices (net)</div>
        </div>
      </div>

      {/* Backup pack reminder tile (Depot Manager / Gate Supervisor / Admins) */}
      {canSeeBackup && (
        <div
          className={
            latestPack?.last_downloaded_at
              ? 'flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5 dark:border-emerald-800 dark:bg-emerald-950/30'
              : 'flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50/70 p-3.5 dark:border-amber-800 dark:bg-amber-950/30'
          }
        >
          <div>
            <div
              className={
                latestPack?.last_downloaded_at
                  ? 'text-xs font-semibold text-emerald-900 dark:text-emerald-200'
                  : 'text-xs font-semibold text-amber-900 dark:text-amber-200'
              }
            >
              {latestPack
                ? latestPack.last_downloaded_at
                  ? `Backup pack ready · downloaded${latestPackDownload?.name ? ` by ${latestPackDownload.name}` : ''} at ${formatIstTime(latestPack.last_downloaded_at)} IST`
                  : "Today's backup pack not downloaded yet"
                : 'No backup pack created yet'}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-300">
              Keep the latest Excel workbook &amp; paper forms ZIP on the gate PC for outages or maintenance.
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {latestPack && (
              <a
                href={`/api/continuity/download/${latestPack.id}`}
                className="rounded-lg bg-[#E88B2A] px-2.5 py-1 text-xs font-semibold text-[#0A1628]"
              >
                Download backup pack
              </a>
            )}
            <Link
              href="/backup"
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-[#0A1628] dark:border-slate-700 dark:bg-slate-900 dark:text-white"
            >
              Backup &amp; Import
            </Link>
          </div>
        </div>
      )}

      {/* Pending Quick Survey Photos strip */}
      {metrics.pendingPhotoCount > 0 && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50/70 p-3.5 dark:border-amber-800 dark:bg-amber-950/30">
          <div>
            <div className="text-xs font-semibold text-amber-900 dark:text-amber-200">
              Photos pending: {metrics.pendingPhotoCount}
              {metrics.overduePhotos > 0 ? ` (${metrics.overduePhotos} overdue)` : ''}
            </div>
            <div className="mt-0.5 text-[11px] text-amber-800/80 dark:text-amber-300/80">
              Quick Surveys waiting for yard photos · Pending photos never block Gate In or Gate Out.
            </div>
          </div>
          <Link
            href="/stock?photo=pending"
            className="shrink-0 rounded-lg bg-[#E88B2A] px-2.5 py-1 text-xs font-semibold text-[#0A1628]"
          >
            Review
          </Link>
        </div>
      )}

      {/* Row 2: Mini Yard Map + Needs Attention */}
      <div className="grid grid-cols-1 items-stretch gap-4 lg:grid-cols-12">
        <div className="flex flex-col rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900 lg:col-span-7">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold">
                {mapQuery.data?.layout ? `Live Yard Footprint (${mapQuery.data.blocks.length} Blocks)` : 'Live Yard Footprint'}
              </h2>
              <div className="text-xs text-slate-500">
                {mapQuery.data?.layout
                  ? `${mapQuery.data.layout.plot_w_m ?? '—'} m × ${mapQuery.data.layout.plot_l_m ?? '—'} m · Max ${mapQuery.data.layout.default_max_tiers} tier(s)`
                  : 'No active layout yet'}
              </div>
            </div>
            <Link href="/map" className="inline-flex items-center gap-1 text-xs font-semibold text-[#E88B2A] hover:underline">
              Expand Map <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
          <div className="relative h-[380px] w-full overflow-hidden rounded-lg border border-slate-100 bg-[#F1EFEA] dark:border-slate-800">
            {mapQuery.data?.layout ? (
              <>
                <YardLayoutSvg
                  layout={mapQuery.data.layout}
                  blocks={mapQuery.data.blocks}
                  features={mapQuery.data.features}
                  areas={mapQuery.data.areas}
                  slots={mapQuery.data.slots}
                  colorBy="Status"
                  layers={MINI_MAP_LAYERS}
                  flipped={false}
                  effScale={4}
                  zoomPct={100}
                  mini
                  standaloneSvg
                />
                <div className="pointer-events-none absolute right-2 top-2 inline-flex h-5 items-center rounded border border-[#E3E5E9] bg-white/95 px-2 text-[10px] font-bold text-[#0A1628] shadow-xs">
                  N ←
                </div>
              </>
            ) : (
              <EmptyTableState
                title="No active yard layout"
                description="Import and activate a yard layout JSON to render live slots here."
              />
            )}
          </div>
        </div>

        <div className="flex flex-col rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900 lg:col-span-5">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold">Needs Attention</h2>
            <span className="text-xs text-slate-500">{attentionItems.length} active alert(s)</span>
          </div>
          {attentionItems.length === 0 ? (
            <EmptyTableState
              title="All clear"
              description="No pending approvals, overdue Quick Survey photos, or failed PTI checks."
            />
          ) : (
            <div className="flex-1 space-y-2">
              {attentionItems.map((it) => (
                <Link
                  key={it.id}
                  href={it.href}
                  className="flex items-start justify-between gap-2 rounded-lg border border-slate-100 p-2.5 transition-colors hover:border-[#E88B2A] dark:border-slate-800"
                >
                  <div className="flex min-w-0 items-start gap-2.5">
                    {it.severity === 'critical' ? (
                      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                    ) : it.severity === 'warning' ? (
                      <Clock className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                    ) : (
                      <Smartphone className="mt-0.5 h-4 w-4 shrink-0 text-sky-600" />
                    )}
                    <div className="min-w-0">
                      <div className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {it.title}
                      </div>
                      <div className="truncate text-[11px] text-slate-500">{it.detail}</div>
                    </div>
                  </div>
                  <StatusChip status={it.severity === 'critical' ? 'Fail' : it.severity === 'warning' ? 'Waiting' : 'Active'} />
                </Link>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Row 3: Charts & Live Feeds */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900 lg:col-span-4">
          <div className="mb-3 text-xs font-semibold">Line-Wise Stock (20ft vs 40ft)</div>
          {lineStock.length === 0 ? (
            <p className="py-6 text-center text-xs text-slate-400">No containers currently in yard.</p>
          ) : (
            <div className="space-y-2">
              {lineStock.map((l) => (
                <div key={l.name} className="text-[11px]">
                  <div className="mb-0.5 flex justify-between gap-2">
                    <span className="truncate font-medium">{l.name}</span>
                    <span className="font-mono-code tabular-nums">{l.total}</span>
                  </div>
                  <div className="flex h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                    <div style={{ width: `${(l.s20 / maxLine) * 100}%`, backgroundColor: '#3E5C8A' }} />
                    <div style={{ width: `${(l.s40 / maxLine) * 100}%`, backgroundColor: '#2C7A72' }} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900 lg:col-span-3">
          <div className="mb-3 text-xs font-semibold">Dwell Age Distribution</div>
          <div className="flex h-36 items-end justify-between gap-2 pt-4">
            {dwellBuckets.map((b) => {
              const pct = b.count === 0 ? 4 : Math.max(12, Math.round((b.count / maxDwell) * 100));
              return (
                <div key={b.label} className="flex h-full flex-1 flex-col items-center justify-end gap-1">
                  <span className="font-mono-code text-[10px] text-slate-600 tabular-nums dark:text-slate-300">
                    {b.count}
                  </span>
                  <div className="flex h-20 w-full items-end">
                    <div className="w-full rounded-t" style={{ height: `${pct}%`, backgroundColor: b.color }} />
                  </div>
                  <span className="text-[10px] text-slate-500">{b.label}</span>
                </div>
              );
            })}
          </div>
        </div>

        <div className="rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900 lg:col-span-5">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-xs font-semibold">Live Operations Feed</h2>
            <span className="text-[11px] text-slate-500">Latest depot events</span>
          </div>
          {(dashQuery.data?.events ?? []).length === 0 ? (
            <p className="py-6 text-center text-xs text-slate-400">No events recorded yet.</p>
          ) : (
            <div className="max-h-56 space-y-2 overflow-y-auto pr-1">
              {(dashQuery.data?.events ?? []).map((ev) => (
                <div
                  key={ev.seq}
                  className="flex items-center gap-3 rounded-lg border border-slate-100 p-2 dark:border-slate-800"
                >
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded bg-slate-100 text-slate-500 dark:bg-slate-800">
                    {ev.type.startsWith('estimate') || ev.type.startsWith('repair') ? (
                      <Wrench className="h-3.5 w-3.5" />
                    ) : (
                      <Truck className="h-3.5 w-3.5" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-semibold">{formatEventSentence(ev)}</div>
                    <div className="font-mono-code truncate text-[11px] text-slate-500">
                      {formatIstTime(ev.occurred_at)} IST
                    </div>
                  </div>
                  <span className="font-mono-code shrink-0 text-[10px] text-slate-400">
                    {formatIstTime(ev.occurred_at)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Row 4: Release Order Progress & Equipment */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900 lg:col-span-7">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold">Release Order Progress</h2>
            <span className="text-xs text-slate-500">Open &amp; partial orders</span>
          </div>
          {(dashQuery.data?.releaseOrders ?? []).length === 0 ? (
            <p className="py-6 text-center text-xs text-slate-400">No active release orders.</p>
          ) : (
            <div className="space-y-3">
              {(dashQuery.data?.releaseOrders ?? []).map((ro) => {
                const totalQty = ro.lines.reduce((s, l) => s + l.qty, 0);
                const issuedQty = ro.lines.reduce((s, l) => s + l.issued, 0);
                const pct = totalQty > 0 ? Math.round((issuedQty / totalQty) * 100) : 0;
                return (
                  <div key={ro.id} className="space-y-1">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-mono-code inline-flex items-center gap-1 font-semibold">
                        <MapPin className="h-3 w-3 text-[#E88B2A]" />
                        {ro.number}
                      </span>
                      <span className="font-mono-code text-slate-600 tabular-nums dark:text-slate-300">
                        {issuedQty} / {totalQty} out
                      </span>
                    </div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                      <div className="h-full rounded-full bg-[#2C7A72]" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900 lg:col-span-5">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold">Equipment Fleet</h2>
            <span className="text-xs text-slate-500">From master table</span>
          </div>
          {(dashQuery.data?.equipment ?? []).length === 0 ? (
            <p className="py-6 text-center text-xs text-slate-400">No equipment registered.</p>
          ) : (
            <div className="space-y-2">
              {(dashQuery.data?.equipment ?? []).map((eq) => (
                <div
                  key={eq.id}
                  className="flex items-center justify-between border-b border-slate-100 py-1.5 text-xs last:border-0 dark:border-slate-800"
                >
                  <div>
                    <span className="font-mono-code font-bold">{eq.code}</span>
                    <span className="ml-2 text-slate-500">{eq.kind}</span>
                  </div>
                  <StatusChip status={eq.active ? 'Active' : 'Inactive'} />
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
