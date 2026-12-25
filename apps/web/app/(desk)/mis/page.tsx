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
    const byLine = new Map<
      string,
      {
        boxes: number;
        teu: number;
        dwellSum: number;
        dmgCount: number;
        gradeA: number;
        gradeB: number;
        gradeC: number;
        mnrPaise: bigint;
        loloPaise: bigint;
      }
    >();

    const ensureLine = (line: string) => {
      let cur = byLine.get(line);
      if (!cur) {
        cur = {
          boxes: 0,
          teu: 0,
          dwellSum: 0,
          dmgCount: 0,
          gradeA: 0,
          gradeB: 0,
          gradeC: 0,
          mnrPaise: 0n,
          loloPaise: 0n,
        };
        byLine.set(line, cur);
      }
      return cur;
    };

    for (const s of d.dailyStock) {
      const teu = Number(s.teu ?? (s.size_ft === 20 ? 1 : 2));
      teuTotal += teu;
      const line = s.owner_name ?? 'Unassigned';
      const cur = ensureLine(line);
      cur.boxes += 1;
      cur.teu += teu;
      cur.dwellSum += Number(s.dwell_days_ist ?? 0);
      if (s.grade === 'A') cur.gradeA += 1;
      else if (s.grade === 'B') cur.gradeB += 1;
      else if (s.grade === 'C' || s.grade === 'D') {
        cur.gradeC += 1;
        cur.dmgCount += 1;
      }
    }

    for (const m of d.damageMnr) {
      const line = m.party_name ?? 'Unassigned';
      ensureLine(line).mnrPaise += BigInt(m.approved_paise ?? 0);
    }
    for (const l of d.loloRegister) {
      const line = l.bill_to_party_name ?? 'Unassigned';
      ensureLine(line).loloPaise += BigInt(l.taxable_paise ?? 0);
    }

    const approvedEstCount = d.damageMnr.filter(
      (m) => m.estimate_status === 'approved' || m.repair_status === 'completed'
    ).length;
    const loloPaise = d.loloRegister.reduce((sum, r) => sum + BigInt(r.taxable_paise), 0n);
    const gstrTaxablePaise = d.gstr1.reduce((sum, r) => sum + BigInt(r.taxable_paise ?? 0), 0n);

    const scorecard = Array.from(byLine.entries())
      .map(([line, v]) => ({
        line,
        boxes: v.boxes,
        teu: v.teu,
        avgDwell: v.boxes > 0 ? Math.round(v.dwellSum / v.boxes) : 0,
        dmgPct: v.boxes > 0 ? Math.round((v.dmgCount / v.boxes) * 100) : 0,
        gradeSplit: `${v.gradeA} / ${v.gradeB} / ${v.gradeC}`,
        mnrPaise: v.mnrPaise,
        loloPaise: v.loloPaise,
      }))
      .sort((a, b) => b.boxes - a.boxes);

    return {
      totalBoxes: d.dailyStock.length,
      teuTotal,
      approvedEstCount,
      totalEstCount: d.damageMnr.length,
      loloPaise,
      gstrTaxablePaise,
      scorecard,
      dwell: d.ageingDwell,
    };
  }, [reportsQuery.data]);

  if (reportsQuery.isLoading) return <PageSkeleton title="MIS & Depot Analytics" />;
  if (reportsQuery.error || !summary) {
    return (
      <ErrorBanner
        message="Unable to load MIS metrics."
        onRetry={() => void reportsQuery.refetch()}
      />
    );
  }

  const maxLineBoxes = Math.max(1, ...summary.scorecard.map((s) => s.boxes));

  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-display text-2xl font-bold">MIS &amp; Depot Analytics</h1>
        <p className="text-xs text-slate-500">
          Executive throughput, line KPI scorecard &amp; dwell ageing computed directly from Supabase reporting views
        </p>
      </div>

      {/* Top 4 Executive KPI Cards matching AI Studio MisAnalyticsPage */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs text-slate-500">Active Yard Stock</div>
          <div className="font-display mt-1 text-2xl font-bold tabular-nums">
            {summary.totalBoxes}{' '}
            <span className="font-mono-code text-xs font-normal text-slate-500">
              ({summary.teuTotal.toFixed(1)} TEU)
            </span>
          </div>
        </div>
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs text-slate-500">M&amp;R Estimates Approved</div>
          <div className="font-display mt-1 text-2xl font-bold tabular-nums">
            {summary.approvedEstCount} / {summary.totalEstCount}
          </div>
        </div>
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs text-slate-500">LOLO Taxable Total</div>
          <div className="font-display mt-1 text-2xl font-bold tabular-nums">
            {formatInrFromPaise(summary.loloPaise, { showDecimals: false })}
          </div>
        </div>
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs text-slate-500">GSTR-1 Taxable Revenue</div>
          <div className="font-display mt-1 text-2xl font-bold tabular-nums text-[#E88B2A]">
            {formatInrFromPaise(summary.gstrTaxablePaise, { showDecimals: false })}
          </div>
        </div>
      </div>

      {/* Line KPI Scorecard matching AI Studio */}
      <div className="overflow-x-auto rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-3 text-sm font-semibold">Line KPI Scorecard</div>
        {summary.scorecard.length === 0 ? (
          <EmptyTableState title="No active inventory or billing data yet" />
        ) : (
          <table className="w-full text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800">
              <tr>
                <th className="p-2.5 text-left">Shipping Line</th>
                <th className="p-2.5 text-right">In Yard</th>
                <th className="p-2.5 text-right">TEU</th>
                <th className="p-2.5 text-right">Avg Dwell</th>
                <th className="p-2.5 text-right">Damage %</th>
                <th className="p-2.5 text-center">Grade A / B / C</th>
                <th className="p-2.5 text-right">M&amp;R Approved</th>
                <th className="p-2.5 text-right">LOLO Taxable</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {summary.scorecard.map((r) => (
                <tr key={r.line} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <td className="p-2.5 font-semibold">{r.line}</td>
                  <td className="font-mono-code p-2.5 text-right tabular-nums">{r.boxes}</td>
                  <td className="font-mono-code p-2.5 text-right tabular-nums">{r.teu.toFixed(1)}</td>
                  <td className="font-mono-code p-2.5 text-right tabular-nums">{r.avgDwell} d</td>
                  <td className="font-mono-code p-2.5 text-right tabular-nums">{r.dmgPct}%</td>
                  <td className="font-mono-code p-2.5 text-center tabular-nums">{r.gradeSplit}</td>
                  <td className="font-mono-code p-2.5 text-right tabular-nums">
                    {formatInrFromPaise(r.mnrPaise, { showDecimals: false })}
                  </td>
                  <td className="font-mono-code p-2.5 text-right font-bold tabular-nums">
                    {formatInrFromPaise(r.loloPaise, { showDecimals: false })}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Inventory Share & Dwell Ageing Matrix */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <h2 className="mb-3 text-sm font-semibold">Inventory Share by Shipping Line</h2>
          {summary.scorecard.length === 0 ? (
            <EmptyTableState title="No inventory in yard" />
          ) : (
            <div className="space-y-2.5">
              {summary.scorecard.map((s) => (
                <div key={s.line} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="truncate font-medium">{s.line}</span>
                    <span className="font-mono-code tabular-nums text-slate-600 dark:text-slate-300">
                      {s.boxes} boxes · {s.teu.toFixed(1)} TEU
                    </span>
                  </div>
                  <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                    <div
                      className="h-full rounded-full bg-[#E88B2A]"
                      style={{ width: `${Math.round((s.boxes / maxLineBoxes) * 100)}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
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
                    <th className="px-3 py-2 text-right font-semibold">0–7d</th>
                    <th className="px-3 py-2 text-right font-semibold">8–15d</th>
                    <th className="px-3 py-2 text-right font-semibold">16–30d</th>
                    <th className="px-3 py-2 text-right font-semibold">31–60d</th>
                    <th className="px-3 py-2 text-right font-semibold">61+d</th>
                    <th className="px-3 py-2 text-right font-semibold">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {summary.dwell.map((row) => (
                    <tr key={row.owner_name}>
                      <td className="px-3 py-2 font-medium">{row.owner_name}</td>
                      <td className="font-mono-code px-3 py-2 text-right tabular-nums">{row.b0_7}</td>
                      <td className="font-mono-code px-3 py-2 text-right tabular-nums">{row.b8_15}</td>
                      <td className="font-mono-code px-3 py-2 text-right tabular-nums">{row.b16_30}</td>
                      <td className="font-mono-code px-3 py-2 text-right tabular-nums">{row.b31_60}</td>
                      <td className="font-mono-code px-3 py-2 text-right font-semibold tabular-nums text-red-600">
                        {row.b61_plus}
                      </td>
                      <td className="font-mono-code px-3 py-2 text-right font-bold tabular-nums">
                        {row.total_boxes}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
