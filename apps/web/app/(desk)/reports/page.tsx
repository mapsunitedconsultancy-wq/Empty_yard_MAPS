'use client';

import { Suspense, useEffect, useMemo, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  FileText,
  Mail,
  MapPin,
  Play,
  Save,
} from 'lucide-react';
import { useDepotSession } from '@/components/providers';
import { EmptyTableState, ErrorBanner, PageSkeleton } from '@/components/ui/enterprise-states';
import { FullExcelDownloadButton } from '@/components/ui/full-excel-download-button';
import { GradeChip, StatusChip } from '@/components/ui/status-chip';
import { useGateMasters, useReportsData } from '@/lib/data';
import { formatIstDateTime } from '@/lib/domain/dates';
import { formatContainerNo } from '@/lib/domain/iso6346';
import { formatInrFromPaise } from '@/lib/domain/money';
import { syncSend } from '@/lib/sync';

const REPORT_TYPES = [
  { key: 'stock', template: 'daily_stock', label: '1. Daily Empty Stock & Inventory' },
  { key: 'gate_in', template: 'daily_gate', label: '2. Daily Gate-In Register' },
  { key: 'gate_out', template: 'daily_gate', label: '3. Daily Gate-Out Register' },
  { key: 'damage', template: 'damage_mnr', label: '4. Damage / Grade C & D Containers' },
  { key: 'mnr', template: 'damage_mnr', label: '5. M&R Estimates Register' },
  { key: 'dwell', template: 'ageing_dwell', label: '6. Dwell Ageing Analysis' },
  { key: 'gstr1', template: 'gstr1', label: '7. GSTR-1 Tax Invoice Extract' },
  { key: 'lolo', template: 'lolo_register', label: '8. LOLO Handling Register (Lift-off / Lift-on)' },
] as const;

type ReportKey = (typeof REPORT_TYPES)[number]['key'];

function downloadCsv(
  filename: string,
  headers: string[],
  rows: Array<Array<string | number | null | undefined>>
) {
  const escapeCell = (v: string | number | null | undefined) => {
    const s = String(v ?? '');
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [
    headers.map(escapeCell).join(','),
    ...rows.map((r) => r.map(escapeCell).join(',')),
  ].join('\r\n');
  const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function ReportsContent() {
  const searchParams = useSearchParams();
  const { activeDepotId, activeMembership, userEmail } = useDepotSession();
  const reportsQuery = useReportsData(activeDepotId);
  const mastersQuery = useGateMasters(activeDepotId);

  const initialReport: ReportKey =
    searchParams.get('report') === 'lolo' ? 'lolo' : 'stock';
  const [reportKey, setReportKey] = useState<ReportKey>(initialReport);
  const [selectedLineId, setSelectedLineId] = useState<string>('ALL');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [page, setPage] = useState(1);
  const [showSchedules, setShowSchedules] = useState(false);

  const [scheduleCron, setScheduleCron] = useState('0 18 * * *');
  const [recipients, setRecipients] = useState('');
  const [savedName, setSavedName] = useState('');
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    if (searchParams.get('report') === 'lolo') {
      setReportKey('lolo');
      setSelectedLineId('ALL');
      setPage(1);
    }
  }, [searchParams]);

  const data = reportsQuery.data;
  const parties = useMemo(() => mastersQuery.data?.parties ?? [], [mastersQuery.data?.parties]);
  const lines = useMemo(() => parties.filter((p) => p.kind === 'line'), [parties]);

  const selectedLineObj = lines.find((l) => l.id === selectedLineId) ?? null;
  const selectedLineName = selectedLineObj?.name ?? null;
  const activeReportMeta = REPORT_TYPES.find((r) => r.key === reportKey) ?? REPORT_TYPES[0];

  const reportData = useMemo(() => {
    if (!data) {
      return { headers: [] as string[], rows: [] as Array<Array<string | number>>, boxesForSummary: [] as typeof data extends undefined ? never : NonNullable<typeof data>['dailyStock'], loloRows: [] as NonNullable<typeof data>['loloRegister'] };
    }

    const matchOwnerName = (ownerName?: string | null) => {
      if (selectedLineId === 'ALL' || !selectedLineName) return true;
      return (ownerName ?? '').toLowerCase() === selectedLineName.toLowerCase();
    };
    const matchDate = (dStr?: string | null) => {
      if (!dStr) return true;
      const d = dStr.slice(0, 10);
      if (fromDate && d < fromDate) return false;
      if (toDate && d > toDate) return false;
      return true;
    };

    const filteredStock = data.dailyStock.filter(
      (b) => selectedLineId === 'ALL' || b.owner_party_id === selectedLineId || matchOwnerName(b.owner_name)
    );

    if (reportKey === 'stock') {
      return {
        headers: ['Container', 'ISO / Size', 'Line', 'Slot', 'Status', 'Grade', 'Photos', 'Dwell (IST)', 'Gate-In'],
        rows: filteredStock.map((r) => [
          formatContainerNo(r.container_no),
          `${r.iso_code ?? '—'} (${r.size_ft ?? 20}')`,
          r.owner_name ?? '—',
          r.slot_code ? `${r.slot_code}${r.tier ? `-${r.tier}` : ''}` : '—',
          r.status,
          r.grade ?? '—',
          r.photo_status ?? '—',
          `${r.dwell_days_ist}d`,
          formatIstDateTime(r.in_at).slice(0, 10),
        ]),
        boxesForSummary: filteredStock,
        loloRows: [],
      };
    }

    if (reportKey === 'gate_in' || reportKey === 'gate_out') {
      const dir = reportKey === 'gate_in' ? 'in' : 'out';
      const rows = data.dailyGate.filter(
        (g) => g.direction === dir && matchOwnerName(g.owner_name) && matchDate(g.tx_date_ist)
      );
      return {
        headers: ['Date / Time (IST)', 'Container', 'ISO', 'Line', 'Truck', 'Driver', 'Gate Pass', 'EIR'],
        rows: rows.map((g) => [
          formatIstDateTime(g.occurred_at),
          formatContainerNo(g.container_no),
          g.iso_code ?? '—',
          g.owner_name ?? '—',
          g.truck_no ?? '—',
          g.driver_name ?? '—',
          g.gate_pass_no ?? '—',
          g.eir_no ?? '—',
        ]),
        boxesForSummary: filteredStock,
        loloRows: [],
      };
    }

    if (reportKey === 'damage') {
      const dmgBoxes = filteredStock.filter((b) => b.grade === 'C' || b.grade === 'D');
      return {
        headers: ['Container', 'Size / ISO', 'Line', 'Grade', 'Slot', 'Dwell', 'Status'],
        rows: dmgBoxes.map((b) => [
          formatContainerNo(b.container_no),
          `${b.size_ft ?? 20}' (${b.iso_code ?? '—'})`,
          b.owner_name ?? '—',
          b.grade ?? '—',
          b.slot_code ? `${b.slot_code}${b.tier ? `-${b.tier}` : ''}` : '—',
          `${b.dwell_days_ist}d`,
          b.status,
        ]),
        boxesForSummary: dmgBoxes,
        loloRows: [],
      };
    }

    if (reportKey === 'mnr') {
      const mnr = data.damageMnr.filter((m) => matchOwnerName(m.party_name));
      return {
        headers: ['Estimate No', 'Container', 'ISO', 'Party', 'Est. Status', 'Quoted', 'Approved', 'Repair Status'],
        rows: mnr.map((m) => [
          m.estimate_no,
          formatContainerNo(m.container_no),
          m.iso_code ?? '—',
          m.party_name ?? '—',
          m.estimate_status,
          formatInrFromPaise(m.total_paise),
          formatInrFromPaise(m.approved_paise),
          m.repair_status ?? '—',
        ]),
        boxesForSummary: filteredStock,
        loloRows: [],
      };
    }

    if (reportKey === 'dwell') {
      const dwell = data.ageingDwell.filter((d) => matchOwnerName(d.owner_name));
      return {
        headers: ['Shipping Line', '0–7 Days', '8–15 Days', '16–30 Days', '31–60 Days', '61+ Days', 'Total Boxes'],
        rows: dwell.map((d) => [
          d.owner_name,
          d.b0_7,
          d.b8_15,
          d.b16_30,
          d.b31_60,
          d.b61_plus,
          d.total_boxes,
        ]),
        boxesForSummary: filteredStock,
        loloRows: [],
      };
    }

    if (reportKey === 'gstr1') {
      const gstr = data.gstr1.filter((g) => matchDate(g.invoice_date_ist));
      return {
        headers: ['Section', 'Invoice No', 'Date (IST)', 'Recipient', 'GSTIN', 'POS', 'SAC', 'Taxable', 'CGST', 'SGST', 'IGST', 'IRN'],
        rows: gstr.map((g) => [
          g.gstr1_section,
          g.invoice_no ?? 'Draft',
          g.invoice_date_ist ?? '—',
          g.recipient_name,
          g.recipient_gstin ?? '—',
          g.place_of_supply,
          g.sac ?? '996719',
          formatInrFromPaise(g.taxable_paise ?? 0),
          formatInrFromPaise(g.cgst_paise ?? 0),
          formatInrFromPaise(g.sgst_paise ?? 0),
          formatInrFromPaise(g.igst_paise ?? 0),
          g.irn ? `${g.irn.slice(0, 12)}…` : '—',
        ]),
        boxesForSummary: filteredStock,
        loloRows: [],
      };
    }

    // 8. LOLO Handling Register
    const loloRows = data.loloRegister.filter(
      (r) =>
        matchDate(r.charge_date_ist) &&
        (selectedLineId === 'ALL' || matchOwnerName(r.bill_to_party_name))
    );
    return {
      headers: ['Date (IST)', 'Container', 'ISO', 'Charge', 'Qty', 'Rate', 'Taxable', 'SAC', 'GST %', 'Bill To', 'Status'],
      rows: loloRows.map((r) => [
        r.charge_date_ist,
        formatContainerNo(r.container_no),
        r.iso_code ?? '—',
        r.charge_code === 'LIFT_OFF' ? 'Lift-off (In)' : r.charge_code === 'LIFT_ON' ? 'Lift-on (Out)' : r.charge_code,
        r.qty,
        formatInrFromPaise(r.rate_paise),
        formatInrFromPaise(r.taxable_paise),
        r.sac,
        `${r.gst_pct}%`,
        r.bill_to_party_name ?? r.bill_to,
        r.status,
      ]),
      boxesForSummary: filteredStock,
      loloRows,
    };
  }, [data, reportKey, selectedLineId, selectedLineName, fromDate, toDate]);

  const summaryByType = useMemo(() => {
    const map = new Map<string, number>();
    for (const b of reportData.boxesForSummary) {
      const key = b.iso_code ?? `${b.size_ft ?? 20}ft`;
      map.set(key, (map.get(key) ?? 0) + 1);
    }
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
  }, [reportData.boxesForSummary]);

  const summaryByGrade = useMemo(() => {
    const g = { A: 0, B: 0, C: 0, D: 0 };
    for (const b of reportData.boxesForSummary) {
      if (b.grade === 'A') g.A += 1;
      else if (b.grade === 'B') g.B += 1;
      else if (b.grade === 'C') g.C += 1;
      else if (b.grade === 'D') g.D += 1;
    }
    return g;
  }, [reportData.boxesForSummary]);

  if (reportsQuery.error) {
    return (
      <ErrorBanner
        message="Unable to load report views."
        onRetry={() => void reportsQuery.refetch()}
      />
    );
  }
  if (reportsQuery.isLoading || !data) {
    return <PageSkeleton title="Line & Depot Reports" />;
  }

  const PAGE_SIZE = 25;
  const totalPages = Math.max(1, Math.ceil(reportData.rows.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const startIdx = (safePage - 1) * PAGE_SIZE;
  const pageRows = reportData.rows.slice(startIdx, startIdx + PAGE_SIZE);
  const depotName = activeMembership?.depot?.name ?? 'MAPS Empty Yard';
  const lineDisplayName = selectedLineObj ? selectedLineObj.name : 'All Lines / Depot-wide';
  const generatedStamp = formatIstDateTime(new Date().toISOString());

  async function handleRunNow(tmpl: string, pId?: string | null, scheduleId?: string | null) {
    if (!activeDepotId) return;
    await syncSend(
      'report.resend',
      {
        template_code: tmpl,
        ...(pId ? { party_id: pId } : {}),
        ...(scheduleId ? { schedule_id: scheduleId } : {}),
      },
      { depotId: activeDepotId }
    );
    setNote(`Report run queued for ${tmpl} — Excel & PDF export will be generated.`);
  }

  async function handleQuickSchedule1800() {
    if (!activeDepotId) return;
    await syncSend(
      'report.schedule',
      {
        template_code: activeReportMeta.template,
        ...(selectedLineId !== 'ALL' ? { party_id: selectedLineId } : {}),
        schedule_cron: '0 18 * * *',
        recipients: userEmail ? [userEmail] : [],
        active: true,
      },
      { depotId: activeDepotId }
    );
    setNote(`Daily 18:00 schedule saved for ${lineDisplayName} (${activeReportMeta.label}).`);
  }

  async function handleSchedule(e: FormEvent) {
    e.preventDefault();
    if (!activeDepotId) return;
    const recipientList = recipients
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    await syncSend(
      'report.schedule',
      {
        template_code: activeReportMeta.template,
        ...(selectedLineId !== 'ALL' ? { party_id: selectedLineId } : {}),
        schedule_cron: scheduleCron.trim() || '0 18 * * *',
        recipients: recipientList,
        active: true,
      },
      { depotId: activeDepotId }
    );
    setRecipients('');
    setNote('Report schedule saved to Supabase outbox.');
  }

  async function handleSaveCustom(e: FormEvent) {
    e.preventDefault();
    if (!activeDepotId || !savedName.trim()) return;
    await syncSend(
      'report.save_custom',
      {
        name: savedName.trim(),
        ...(selectedLineId !== 'ALL' ? { party_id: selectedLineId } : {}),
        config: { reportKey, template_code: activeReportMeta.template },
      },
      { depotId: activeDepotId }
    );
    setSavedName('');
    setNote('Custom report view saved.');
  }

  const loloTaxableTotal = reportData.loloRows.reduce(
    (sum, r) => sum + BigInt(r.taxable_paise ?? 0),
    0n
  );

  return (
    <div className="space-y-4">
      {/* Header matching AI Studio LineReportsPage */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold">Line &amp; Depot Reports</h1>
          <p className="text-xs text-slate-500">
            Live Shipping Line Reports, LOLO Handling Register, Dwell Ageing &amp; GSTR-1 from Supabase
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <FullExcelDownloadButton
            depotId={activeDepotId}
            label="Full Data (.xlsx)"
            onSuccess={(filename) => setNote(`Downloaded full depot workbook: ${filename}`)}
            onError={(msg) => setNote(`Excel export error: ${msg}`)}
          />
          <button
            type="button"
            onClick={() => {
              downloadCsv(
                `${activeReportMeta.key}_${new Date().toISOString().slice(0, 10)}.csv`,
                reportData.headers,
                reportData.rows
              );
              setNote(`Exported ${reportData.rows.length} rows to Excel CSV.`);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium hover:border-[#E88B2A] dark:border-slate-700 dark:bg-slate-900"
          >
            <Download className="h-3.5 w-3.5" /> Export Excel
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0A1628] px-3 py-1.5 text-xs font-semibold text-white"
          >
            <FileText className="h-3.5 w-3.5" /> Print / PDF
          </button>
          <button
            type="button"
            onClick={() =>
              void handleRunNow(
                activeReportMeta.template,
                selectedLineId !== 'ALL' ? selectedLineId : null
              )
            }
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#E88B2A] px-3 py-1.5 text-xs font-semibold text-[#0A1628]"
          >
            <Mail className="h-3.5 w-3.5" /> Queue / Email Report
          </button>
        </div>
      </div>

      {note && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200">
          {note}
        </div>
      )}

      {/* AI Studio Filter Bar */}
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-[#E2DBD0] bg-white p-3 text-xs dark:border-slate-800 dark:bg-slate-900">
        <select
          value={selectedLineId}
          onChange={(e) => {
            setSelectedLineId(e.target.value);
            setPage(1);
          }}
          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-semibold dark:border-slate-700 dark:bg-slate-800"
        >
          <option value="ALL">All Lines / Depot-wide</option>
          {lines.map((l) => (
            <option key={l.id} value={l.id}>
              {l.short_name ? `${l.short_name} — ${l.name}` : l.name}
            </option>
          ))}
        </select>

        <select
          value={reportKey}
          onChange={(e) => {
            setReportKey(e.target.value as ReportKey);
            setPage(1);
          }}
          className="min-w-[240px] flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-800"
        >
          {REPORT_TYPES.map((rt) => (
            <option key={rt.key} value={rt.key}>
              {rt.label}
            </option>
          ))}
        </select>

        {(reportKey === 'lolo' || reportKey === 'gate_in' || reportKey === 'gate_out' || reportKey === 'gstr1') && (
          <div className="flex items-center gap-1.5">
            <input
              type="date"
              value={fromDate}
              onChange={(e) => {
                setFromDate(e.target.value);
                setPage(1);
              }}
              aria-label="Report from date"
              className="font-mono-code rounded-lg border border-slate-200 bg-white px-2 py-1.5 dark:border-slate-700 dark:bg-slate-800"
            />
            <span className="text-slate-400">to</span>
            <input
              type="date"
              value={toDate}
              onChange={(e) => {
                setToDate(e.target.value);
                setPage(1);
              }}
              aria-label="Report to date"
              className="font-mono-code rounded-lg border border-slate-200 bg-white px-2 py-1.5 dark:border-slate-700 dark:bg-slate-800"
            />
          </div>
        )}

        <button
          type="button"
          onClick={() => void handleQuickSchedule1800()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 font-medium hover:border-[#E88B2A] dark:border-slate-700"
        >
          <Clock className="h-3.5 w-3.5" /> Schedule Daily 18:00
        </button>

        <button
          type="button"
          onClick={() => setShowSchedules((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 font-medium hover:border-[#E88B2A] dark:border-slate-700"
        >
          <CalendarClock className="h-3.5 w-3.5" /> Schedules ({data.schedules.length})
        </button>
      </div>

      {/* Dark Navy Report Header Banner */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#0A1628] px-4 py-3 text-xs text-white">
        <div>
          <div className="text-sm font-bold text-[#E88B2A]">
            MAPS Empty Yard Pro · {depotName}
          </div>
          <div className="mt-0.5 text-slate-300">
            {activeReportMeta.label} · Line: <strong className="text-white">{lineDisplayName}</strong>
          </div>
        </div>
        <div className="font-mono-code text-right text-[11px] text-slate-300">
          <div>Generated: {generatedStamp} IST</div>
          <div>By: {userEmail ?? 'Desk'}</div>
        </div>
      </div>

      {/* Main Sticky-Header Report Table */}
      <div className="max-h-[540px] overflow-x-auto rounded-xl border border-[#E2DBD0] bg-white dark:border-slate-800 dark:bg-slate-900">
        {pageRows.length === 0 ? (
          <EmptyTableState
            title="No matching rows for this report filter"
            description="Switch Shipping Line to All Lines / Depot-wide or clear date filters."
            actionLabel="Show All Lines"
            onAction={() => {
              setSelectedLineId('ALL');
              setFromDate('');
              setToDate('');
              setPage(1);
            }}
          />
        ) : (
          <table className="w-full text-[13px]">
            <thead className="sticky top-0 h-9 border-b border-[#E2DBD0] bg-slate-50 dark:border-slate-700 dark:bg-slate-800">
              <tr>
                {reportData.headers.map((h) => (
                  <th key={h} className="whitespace-nowrap px-2.5 text-left font-semibold">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {pageRows.map((row, idx) => (
                <tr key={idx} className="h-10 hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  {row.map((cell, ci) => {
                    const str = String(cell ?? '');
                    const clean = str.replace(/\s+/g, '');
                    const isBoxId = /^[A-Z]{4}\d{7}$/.test(clean);
                    return (
                      <td
                        key={ci}
                        className="font-mono-code whitespace-nowrap px-2.5 text-xs tabular-nums"
                      >
                        {isBoxId ? (
                          <span className="inline-flex items-center gap-1.5">
                            <span>{str}</span>
                            <Link
                              href={`/map?locate=${encodeURIComponent(clean)}`}
                              title={`Locate ${str} on Yard Map`}
                              className="rounded border border-slate-200 p-0.5 hover:border-[#E88B2A] dark:border-slate-700"
                            >
                              <MapPin className="h-3 w-3 text-[#E88B2A]" />
                            </Link>
                          </span>
                        ) : reportData.headers[ci] === 'Grade' && ['A', 'B', 'C', 'D'].includes(str) ? (
                          <GradeChip grade={str} />
                        ) : reportData.headers[ci] === 'Status' || reportData.headers[ci] === 'Est. Status' ? (
                          <StatusChip status={str} />
                        ) : (
                          cell
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Bottom Summary Totals & Pagination */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E2DBD0] bg-white p-3.5 text-xs dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center gap-2">
          {reportKey === 'lolo' ? (
            <>
              <span className="font-semibold text-slate-600 dark:text-slate-300">LOLO Totals:</span>
              <span className="font-mono-code rounded bg-slate-100 px-2 py-0.5 font-semibold tabular-nums dark:bg-slate-800">
                Lift-off: {reportData.loloRows.filter((r) => r.charge_code === 'LIFT_OFF').length}
              </span>
              <span className="font-mono-code rounded bg-slate-100 px-2 py-0.5 font-semibold tabular-nums dark:bg-slate-800">
                Lift-on: {reportData.loloRows.filter((r) => r.charge_code === 'LIFT_ON').length}
              </span>
              <span className="font-mono-code rounded bg-amber-50 px-2 py-0.5 font-bold tabular-nums text-[#B5630F] dark:bg-amber-950/40 dark:text-[#E88B2A]">
                Taxable Total: {formatInrFromPaise(loloTaxableTotal)}
              </span>
            </>
          ) : (
            <>
              <span className="font-semibold text-slate-600 dark:text-slate-300">Summary Totals:</span>
              {summaryByType.slice(0, 5).map(([tp, count]) => (
                <span
                  key={tp}
                  className="font-mono-code rounded bg-slate-100 px-2 py-0.5 font-semibold tabular-nums dark:bg-slate-800"
                >
                  {tp}: {count}
                </span>
              ))}
              <span className="font-mono-code rounded bg-emerald-50 px-2 py-0.5 tabular-nums text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">
                Grade A: {summaryByGrade.A} · B: {summaryByGrade.B} · C: {summaryByGrade.C}
              </span>
            </>
          )}
        </div>

        <div className="flex items-center gap-2">
          <span className="font-mono-code tabular-nums text-slate-500">
            Showing {reportData.rows.length === 0 ? 0 : startIdx + 1}–
            {Math.min(startIdx + PAGE_SIZE, reportData.rows.length)} of {reportData.rows.length}
          </span>
          <button
            type="button"
            disabled={safePage <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            className="rounded border border-slate-300 p-1.5 disabled:opacity-40 dark:border-slate-700"
            aria-label="Previous report page"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={safePage >= totalPages}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            className="rounded border border-slate-300 p-1.5 disabled:opacity-40 dark:border-slate-700"
            aria-label="Next report page"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Collapsible Schedules & Custom Views */}
      {showSchedules && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <form
            onSubmit={handleSchedule}
            className="space-y-3 rounded-xl border border-[#E2DBD0] bg-white p-4 text-xs dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="font-semibold">Schedule Automated Report ({activeReportMeta.label})</div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <input
                value={scheduleCron}
                onChange={(e) => setScheduleCron(e.target.value)}
                placeholder="0 18 * * *"
                className="font-mono-code h-9 rounded-lg border border-slate-300 px-2.5 dark:border-slate-700 dark:bg-slate-800"
              />
              <input
                value={recipients}
                onChange={(e) => setRecipients(e.target.value)}
                placeholder="recipient@company.com"
                className="h-9 rounded-lg border border-slate-300 px-2.5 dark:border-slate-700 dark:bg-slate-800"
              />
            </div>
            <button
              type="submit"
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#0A1628] px-3.5 font-semibold text-white"
            >
              <CalendarClock className="h-3.5 w-3.5" /> Save Schedule
            </button>

            <div className="space-y-1.5 pt-2">
              {data.schedules.map((s) => (
                <div
                  key={s.id}
                  className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 dark:border-slate-700"
                >
                  <div>
                    <div className="font-semibold">{s.template_code}</div>
                    <div className="font-mono-code text-[11px] text-slate-500">
                      {s.schedule_cron} · {s.party?.short_name ?? s.party?.name ?? 'All Lines'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleRunNow(s.template_code, s.party_id, s.id)}
                    className="inline-flex items-center gap-1 rounded border border-slate-300 px-2 py-1 text-[11px] font-semibold hover:border-[#E88B2A]"
                  >
                    <Play className="h-3 w-3" /> Run
                  </button>
                </div>
              ))}
            </div>
          </form>

          <form
            onSubmit={handleSaveCustom}
            className="space-y-3 rounded-xl border border-[#E2DBD0] bg-white p-4 text-xs dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="font-semibold">Save Custom Report View</div>
            <div className="flex gap-2">
              <input
                value={savedName}
                onChange={(e) => setSavedName(e.target.value)}
                placeholder="e.g. Daily Morning Stock"
                className="h-9 flex-1 rounded-lg border border-slate-300 px-2.5 dark:border-slate-700 dark:bg-slate-800"
              />
              <button
                type="submit"
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#E88B2A] px-3.5 font-semibold text-[#0A1628]"
              >
                <Save className="h-3.5 w-3.5" /> Save
              </button>
            </div>
            <div className="space-y-1.5 pt-2">
              {data.savedReports.map((sr) => (
                <div
                  key={sr.id}
                  className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 dark:border-slate-700"
                >
                  <span className="font-semibold">{sr.name}</span>
                  <span className="font-mono-code text-[11px] text-slate-500">
                    {formatIstDateTime(sr.created_at)}
                  </span>
                </div>
              ))}
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

export default function ReportsPage() {
  return (
    <Suspense fallback={<PageSkeleton title="Line & Depot Reports" />}>
      <ReportsContent />
    </Suspense>
  );
}
