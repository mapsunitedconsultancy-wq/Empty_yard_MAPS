'use client';

import { useMemo } from 'react';
import { Activity, AlertTriangle, Camera, Clock, Wallet } from 'lucide-react';
import { useDepotSession } from '@/components/providers';
import { EmptyTableState, ErrorBanner, PageSkeleton } from '@/components/ui/enterprise-states';
import { useIntelligenceData } from '@/lib/data';
import { formatContainerNo } from '@/lib/domain/iso6346';
import { formatInrFromPaise } from '@/lib/domain/money';

export default function IntelligencePage() {
  const { activeDepotId } = useDepotSession();
  const q = useIntelligenceData(activeDepotId);

  const insights = useMemo(() => {
    const d = q.data;
    if (!d) return null;

    const longDwell = d.stock
      .filter((s) => s.dwell_days_ist > 30)
      .sort((a, b) => b.dwell_days_ist - a.dwell_days_ist)
      .slice(0, 20);
    const overduePhotos = d.pendingPhotos.filter((p) => p.is_overdue).length;
    const pendingEstimates = d.mnr.filter((m) => m.estimate_status === 'sent' || m.estimate_status === 'draft').length;
    const arTotal = d.arRows.reduce((sum, r) => sum + BigInt(r.total_due_paise), 0n);
    const ar90Plus = d.arRows.reduce((sum, r) => sum + BigInt(r.d90_plus_paise), 0n);

    const avgDwell =
      d.stock.length > 0
        ? d.stock.reduce((sum, s) => sum + s.dwell_days_ist, 0) / d.stock.length
        : 0;

    return {
      totalBoxes: d.stock.length,
      avgDwell,
      longDwell,
      overduePhotos,
      pendingPhotosTotal: d.pendingPhotos.length,
      pendingEstimates,
      arTotal,
      ar90Plus,
      recentGateCount: d.gateMoves.length,
    };
  }, [q.data]);

  if (q.isLoading) return <PageSkeleton title="Depot Signals & KPIs" />;
  if (q.error || !insights) {
    return <ErrorBanner message="Unable to compute depot operational signals." onRetry={() => void q.refetch()} />;
  }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-display text-2xl font-bold">Operational Signals (SQL KPIs)</h1>
        <p className="text-xs text-slate-500">
          Deterministic Postgres metrics highlighting long-dwell stock, overdue photos, pending estimates, and aged receivables (no external AI calls)
        </p>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500">
            <Clock className="h-3.5 w-3.5 text-[#E88B2A]" /> Avg Dwell Days
          </div>
          <div className="font-mono-code mt-1 text-2xl font-bold tabular-nums">
            {insights.avgDwell.toFixed(1)}d
          </div>
          <div className="mt-1 text-[11px] text-slate-500">{insights.longDwell.length} boxes &gt; 30 days</div>
        </div>

        <div className="rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500">
            <Camera className="h-3.5 w-3.5 text-amber-600" /> Quick Survey Photos Pending
          </div>
          <div className="font-mono-code mt-1 text-2xl font-bold tabular-nums">
            {insights.pendingPhotosTotal}
          </div>
          <div className="mt-1 text-[11px] text-red-600">{insights.overduePhotos} overdue</div>
        </div>

        <div className="rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500">
            <Activity className="h-3.5 w-3.5 text-teal-600" /> Pending Estimates
          </div>
          <div className="font-mono-code mt-1 text-2xl font-bold tabular-nums">
            {insights.pendingEstimates}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">Draft or awaiting line decision</div>
        </div>

        <div className="rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500">
            <Wallet className="h-3.5 w-3.5 text-red-600" /> 90+ Day Receivables
          </div>
          <div className="font-mono-code mt-1 text-2xl font-bold tabular-nums text-red-700 dark:text-red-300">
            {formatInrFromPaise(insights.ar90Plus, { showDecimals: false })}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            of {formatInrFromPaise(insights.arTotal, { showDecimals: false })} total due
          </div>
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border border-[#E2DBD0] bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-2 border-b border-[#E2DBD0] px-4 py-3 text-sm font-semibold dark:border-slate-800">
          <AlertTriangle className="h-4 w-4 text-amber-600" />
          Long-Dwell Containers (&gt; 30 Days in Yard)
        </div>
        {insights.longDwell.length === 0 ? (
          <EmptyTableState title="No long-dwell exceptions" description="All empty containers currently in yard are at or under 30 days dwell." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E2DBD0] bg-slate-50 dark:border-slate-800 dark:bg-slate-800/70">
                <tr>
                  <th className="px-3 py-2 font-semibold">Container</th>
                  <th className="px-3 py-2 font-semibold">Line</th>
                  <th className="px-3 py-2 font-semibold">Location</th>
                  <th className="px-3 py-2 font-semibold">Status</th>
                  <th className="px-3 py-2 text-right font-semibold">Dwell (Days)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {insights.longDwell.map((b) => (
                  <tr key={b.visit_id}>
                    <td className="font-mono-code px-3 py-2 font-semibold">{formatContainerNo(b.container_no)}</td>
                    <td className="px-3 py-2">{b.owner_name ?? '—'}</td>
                    <td className="font-mono-code px-3 py-2">{b.slot_code ? `${b.slot_code}-${b.tier ?? 1}` : '—'}</td>
                    <td className="px-3 py-2">{b.status}</td>
                    <td className="font-mono-code px-3 py-2 text-right font-bold tabular-nums text-red-700 dark:text-red-300">
                      {b.dwell_days_ist}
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
