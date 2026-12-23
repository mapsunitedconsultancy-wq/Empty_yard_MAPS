'use client';

import { useMemo } from 'react';
import { useDepotSession } from '@/components/providers';
import { EmptyTableState, ErrorBanner, PageSkeleton } from '@/components/ui/enterprise-states';
import { useReportsData } from '@/lib/data';
import { formatInrFromPaise } from '@/lib/domain/money';

export default function MisPage() {
  const { activeDepotId } = useDepotSession();
  const reportsQuery = useReportsData(activeDepotId);

  const summary = useMemo(() => {
    const d = reportsQuery.data;
    if (!d) return null;

    let teuTotal = 0;
    const byLine = new Map<string, { boxes: number; teu: number }>();
    const byGrade = new Map<string, number>();

    for (const s of d.dailyStock) {
      const teu = Number(s.teu ?? (s.size_ft === 20 ? 1 : 2));
      teuTotal += teu;
      const line = s.owner_name ?? 'Unassigned';
      const cur = byLine.get(line) ?? { boxes: 0, teu: 0 };
      byLine.set(line, { boxes: cur.boxes + 1, teu: cur.teu + teu });
      const grade = s.grade ?? 'Unassigned';
      byGrade.set(grade, (byGrade.get(grade) ?? 0) + 1);
    }

    const loloPaise = d.loloRegister.reduce((sum, r) => sum + BigInt(r.taxable_paise), 0n);
    const mnrApprovedPaise = d.damageMnr.reduce((sum, r) => sum + BigInt(r.approved_paise), 0n);
    const gstrTaxablePaise = d.gstr1.reduce((sum, r) => sum + BigInt(r.taxable_paise ?? 0), 0n);
    const gateIn = d.dailyGate.filter((g) => g.direction === 'in').length;
    const gateOut = d.dailyGate.filter((g) => g.direction === 'out').length;

    return {
      totalBoxes: d.dailyStock.length,
      teuTotal,
      gateIn,
      gateOut,
      loloPaise,
      mnrApprovedPaise,
      gstrTaxablePaise,
      lineBreakdown: Array.from(byLine.entries()).sort((a, b) => b[1].boxes - a[1].boxes),
      gradeBreakdown: Array.from(byGrade.entries()).sort((a, b) => b[1] - a[1]),
      dwell: d.ageingDwell,
    };
  }, [reportsQuery.data]);

  if (reportsQuery.isLoading) return <PageSkeleton title="MIS Executive Summary" />;
  if (reportsQuery.error || !summary) {
    return (
      <ErrorBanner
        message="Unable to load MIS metrics."
        onRetry={() => void reportsQuery.refetch()}
      />
    );
  }

  const maxLineBoxes = Math.max(1, ...summary.lineBreakdown.map(([, v]) => v.boxes));

  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-display text-2xl font-bold">MIS Summary</h1>
        <p className="text-xs text-slate-500">
          Real-time depot management summary computed directly from live Postgres reporting views
        </p>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] text-slate-500">Stock Boxes</div>
          <div className="font-mono-code mt-1 text-xl font-bold tabular-nums">{summary.totalBoxes}</div>
        </div>
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] text-slate-500">Stock TEU</div>
          <div className="font-mono-code mt-1 text-xl font-bold tabular-nums">{summary.teuTotal.toFixed(1)}</div>
        </div>
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] text-slate-500">Recent Gate In / Out</div>
          <div className="font-mono-code mt-1 text-xl font-bold tabular-nums">
            {summary.gateIn} / {summary.gateOut}
          </div>
        </div>
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] text-slate-500">LOLO Taxable</div>
          <div className="font-mono-code mt-1 text-lg font-bold tabular-nums">
            {formatInrFromPaise(summary.loloPaise, { showDecimals: false })}
          </div>
        </div>
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] text-slate-500">M&amp;R Approved</div>
          <div className="font-mono-code mt-1 text-lg font-bold tabular-nums">
            {formatInrFromPaise(summary.mnrApprovedPaise, { showDecimals: false })}
          </div>
        </div>
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] text-slate-500">GSTR-1 Taxable</div>
          <div className="font-mono-code mt-1 text-lg font-bold tabular-nums text-[#E88B2A]">
            {formatInrFromPaise(summary.gstrTaxablePaise, { showDecimals: false })}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <h2 className="mb-3 text-sm font-semibold">Inventory Share by Shipping Line</h2>
          {summary.lineBreakdown.length === 0 ? (
            <EmptyTableState title="No inventory in yard" />
          ) : (
            <div className="space-y-2.5">
              {summary.lineBreakdown.map(([line, v]) => (
                <div key={line} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="truncate font-medium">{line}</span>
                    <span className="font-mono-code tabular-nums text-slate-600 dark:text-slate-300">
                      {v.boxes} boxes · {v.teu.toFixed(1)} TEU
                    </span>
                  </div>
                  <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                    <div
                      className="h-full rounded-full bg-[#E88B2A]"
                      style={{ width: `${Math.round((v.boxes / maxLineBoxes) * 100)}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <h2 className="mb-3 text-sm font-semibold">Grade Mix</h2>
          {summary.gradeBreakdown.length === 0 ? (
            <EmptyTableState title="No graded boxes yet" />
          ) : (
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              {summary.gradeBreakdown.map(([grade, count]) => (
                <div
                  key={grade}
                  className="rounded-xl border border-[#E2DBD0] bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-800/60"
                >
                  <div className="text-[11px] font-medium text-slate-500">{grade}</div>
                  <div className="font-mono-code mt-1 text-xl font-bold tabular-nums">{count}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border border-[#E2DBD0] bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="border-b border-[#E2DBD0] px-4 py-3 text-sm font-semibold dark:border-slate-800">
          Dwell Ageing Matrix by Line
        </div>
        {summary.dwell.length === 0 ? (
          <EmptyTableState title="No dwell ageing data" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E2DBD0] bg-slate-50 dark:border-slate-800 dark:bg-slate-800/70">
                <tr>
                  <th className="px-3 py-2 font-semibold">Line</th>
                  <th className="px-3 py-2 text-right font-semibold">1–7 d</th>
                  <th className="px-3 py-2 text-right font-semibold">8–15 d</th>
                  <th className="px-3 py-2 text-right font-semibold">16–30 d</th>
                  <th className="px-3 py-2 text-right font-semibold">31–60 d</th>
                  <th className="px-3 py-2 text-right font-semibold">61+ d</th>
                  <th className="px-3 py-2 text-right font-semibold">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {summary.dwell.map((r) => (
                  <tr key={r.owner_party_id ?? r.owner_name}>
                    <td className="px-3 py-2 font-medium">{r.owner_name}</td>
                    <td className="font-mono-code px-3 py-2 text-right tabular-nums">{r.b0_7}</td>
                    <td className="font-mono-code px-3 py-2 text-right tabular-nums">{r.b8_15}</td>
                    <td className="font-mono-code px-3 py-2 text-right tabular-nums">{r.b16_30}</td>
                    <td className="font-mono-code px-3 py-2 text-right tabular-nums text-amber-700 dark:text-amber-300">{r.b31_60}</td>
                    <td className="font-mono-code px-3 py-2 text-right tabular-nums text-red-700 dark:text-red-300">{r.b61_plus}</td>
                    <td className="font-mono-code px-3 py-2 text-right font-semibold tabular-nums">{r.total_boxes}</td>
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
