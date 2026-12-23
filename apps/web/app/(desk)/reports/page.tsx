'use client';

import { useState, type FormEvent } from 'react';
import { CalendarClock, Download, Play, Save } from 'lucide-react';
import { useDepotSession } from '@/components/providers';
import { EmptyTableState, ErrorBanner, PageSkeleton } from '@/components/ui/enterprise-states';
import { GradeChip, StatusChip } from '@/components/ui/status-chip';
import { useGateMasters, useReportsData } from '@/lib/data';
import { formatIstDate, formatIstDateTime } from '@/lib/domain/dates';
import { formatContainerNo } from '@/lib/domain/iso6346';
import { formatInrFromPaise } from '@/lib/domain/money';
import { syncSend } from '@/lib/sync';

type ReportTab = 'stock' | 'gate' | 'lolo' | 'dwell' | 'mnr' | 'gstr1' | 'schedules';

function downloadCsv(filename: string, headers: string[], rows: Array<Array<string | number | null | undefined>>) {
  const escapeCell = (v: string | number | null | undefined) => {
    const s = String(v ?? '');
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [headers.map(escapeCell).join(','), ...rows.map((r) => r.map(escapeCell).join(','))].join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export default function ReportsPage() {
  const { activeDepotId } = useDepotSession();
  const reportsQuery = useReportsData(activeDepotId);
  const mastersQuery = useGateMasters(activeDepotId);

  const [tab, setTab] = useState<ReportTab>('stock');
  const [templateCode, setTemplateCode] = useState('daily_stock');
  const [partyId, setPartyId] = useState('');
  const [scheduleCron, setScheduleCron] = useState('0 1 * * *');
  const [recipients, setRecipients] = useState('');
  const [savedName, setSavedName] = useState('');
  const [note, setNote] = useState<string | null>(null);

  if (reportsQuery.error) {
    return (
      <ErrorBanner
        message="Unable to load report views."
        onRetry={() => void reportsQuery.refetch()}
      />
    );
  }
  if (reportsQuery.isLoading || !reportsQuery.data) return <PageSkeleton title="Line Reports & Schedules" />;

  const data = reportsQuery.data;
  const parties = mastersQuery.data?.parties ?? [];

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
    setNote(`Report run queued for ${tmpl} — the report worker will generate Excel & PDF exports.`);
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
        template_code: templateCode,
        ...(partyId ? { party_id: partyId } : {}),
        schedule_cron: scheduleCron.trim() || '0 1 * * *',
        recipients: recipientList,
        active: true,
      },
      { depotId: activeDepotId }
    );
    setRecipients('');
    setNote('Report schedule saved on device.');
  }

  async function handleSaveCustom(e: FormEvent) {
    e.preventDefault();
    if (!activeDepotId || !savedName.trim()) return;
    await syncSend(
      'report.save_custom',
      {
        name: savedName.trim(),
        ...(partyId ? { party_id: partyId } : {}),
        config: { tab, template_code: templateCode },
      },
      { depotId: activeDepotId }
    );
    setSavedName('');
    setNote('Custom report view saved.');
  }

  function handleExportCurrent() {
    if (tab === 'stock') {
      downloadCsv(
        'daily-stock.csv',
        ['Container', 'ISO', 'Size', 'Line', 'Slot', 'Tier', 'Status', 'Grade', 'Dwell Days'],
        data.dailyStock.map((r) => [
          r.container_no, r.iso_code, r.size_ft, r.owner_name, r.slot_code, r.tier, r.status, r.grade, r.dwell_days_ist,
        ])
      );
    } else if (tab === 'gate') {
      downloadCsv(
        'daily-gate.csv',
        ['Date IST', 'Direction', 'Gate', 'Container', 'Line', 'Truck', 'Driver', 'Gate Pass', 'EIR'],
        data.dailyGate.map((r) => [
          r.tx_date_ist, r.direction, r.gate, r.container_no, r.owner_name, r.truck_no, r.driver_name, r.gate_pass_no, r.eir_no,
        ])
      );
    } else if (tab === 'lolo') {
      downloadCsv(
        'lolo-register.csv',
        ['Date IST', 'Container', 'Charge', 'Qty', 'Rate Paise', 'Taxable Paise', 'SAC', 'GST %', 'Bill To', 'Status'],
        data.loloRegister.map((r) => [
          r.charge_date_ist, r.container_no, r.charge_code, r.qty, r.rate_paise, r.taxable_paise, r.sac, r.gst_pct, r.bill_to_party_name ?? r.bill_to, r.status,
        ])
      );
    } else if (tab === 'dwell') {
      downloadCsv(
        'ageing-dwell.csv',
        ['Line', '0-7 Days', '8-15 Days', '16-30 Days', '31-60 Days', '61+ Days', 'Total'],
        data.ageingDwell.map((r) => [r.owner_name, r.b0_7, r.b8_15, r.b16_30, r.b31_60, r.b61_plus, r.total_boxes])
      );
    } else if (tab === 'mnr') {
      downloadCsv(
        'damage-mnr.csv',
        ['Estimate', 'Container', 'Party', 'Estimate Status', 'Total Paise', 'Approved Paise', 'Repair Status'],
        data.damageMnr.map((r) => [
          r.estimate_no, r.container_no, r.party_name, r.estimate_status, r.total_paise, r.approved_paise, r.repair_status,
        ])
      );
    } else if (tab === 'gstr1') {
      downloadCsv(
        'gstr1-extract.csv',
        ['Section', 'FY', 'Invoice No', 'Date IST', 'Recipient', 'GSTIN', 'POS', 'SAC', 'Taxable Paise', 'CGST', 'SGST', 'IGST', 'IRN'],
        data.gstr1.map((r) => [
          r.gstr1_section, r.fy, r.invoice_no, r.invoice_date_ist, r.recipient_name, r.recipient_gstin, r.place_of_supply, r.sac, r.taxable_paise, r.cgst_paise, r.sgst_paise, r.igst_paise, r.irn,
        ])
      );
    }
  }

  const tabs: Array<{ key: ReportTab; label: string; count: number }> = [
    { key: 'stock', label: 'Daily Stock', count: data.dailyStock.length },
    { key: 'gate', label: 'Daily Gate', count: data.dailyGate.length },
    { key: 'lolo', label: 'LOLO Register', count: data.loloRegister.length },
    { key: 'dwell', label: 'Dwell Ageing', count: data.ageingDwell.length },
    { key: 'mnr', label: 'Damage & M&R', count: data.damageMnr.length },
    { key: 'gstr1', label: 'GSTR-1', count: data.gstr1.length },
    { key: 'schedules', label: 'Schedules & Runs', count: data.schedules.length },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold">Line Reports &amp; Registers</h1>
          <p className="text-xs text-slate-500">
            Live SQL registers for daily stock, gate moves, LOLO, dwell ageing, M&amp;R, and GSTR-1 with scheduled delivery
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {tab !== 'schedules' && (
            <button
              type="button"
              onClick={handleExportCurrent}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#E2DBD0] bg-white px-3 text-xs font-semibold hover:border-[#E88B2A] dark:border-slate-700 dark:bg-slate-900"
            >
              <Download className="h-3.5 w-3.5" /> Export CSV
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              const map: Record<ReportTab, string> = {
                stock: 'daily_stock',
                gate: 'daily_gate',
                lolo: 'lolo_register',
                dwell: 'ageing_dwell',
                mnr: 'damage_mnr',
                gstr1: 'gstr1',
                schedules: templateCode,
              };
              void handleRunNow(map[tab], partyId || null);
            }}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#E88B2A] px-3.5 text-xs font-semibold text-[#0A1628] hover:bg-[#d67d20]"
          >
            <Play className="h-3.5 w-3.5" /> Queue Report Job
          </button>
        </div>
      </div>

      {note && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200">
          {note}
        </div>
      )}

      <div className="flex flex-wrap gap-1.5">
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            className={
              tab === t.key
                ? 'rounded-lg bg-[#0A1628] px-3 py-1.5 text-xs font-semibold text-white'
                : 'rounded-lg border border-[#E2DBD0] bg-white px-3 py-1.5 text-xs text-slate-700 hover:border-[#E88B2A] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
            }
          >
            {t.label} <span className="font-mono-code opacity-75">({t.count})</span>
          </button>
        ))}
      </div>

      {tab === 'stock' && (
        <div className="overflow-hidden rounded-xl border border-[#E2DBD0] bg-white dark:border-slate-800 dark:bg-slate-900">
          {data.dailyStock.length === 0 ? (
            <EmptyTableState title="No containers in yard stock" />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#E2DBD0] bg-slate-50 dark:border-slate-800 dark:bg-slate-800/70">
                  <tr>
                    <th className="px-3 py-2 font-semibold">Container</th>
                    <th className="px-3 py-2 font-semibold">Size / Type</th>
                    <th className="px-3 py-2 font-semibold">Line</th>
                    <th className="px-3 py-2 font-semibold">Location</th>
                    <th className="px-3 py-2 font-semibold">Grade</th>
                    <th className="px-3 py-2 font-semibold">Status</th>
                    <th className="px-3 py-2 font-semibold">In Date (IST)</th>
                    <th className="px-3 py-2 text-right font-semibold">Dwell (d)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {data.dailyStock.map((r) => (
                    <tr key={r.visit_id}>
                      <td className="font-mono-code px-3 py-2 font-semibold">{formatContainerNo(r.container_no)}</td>
                      <td className="font-mono-code px-3 py-2">{r.iso_code ?? '—'}</td>
                      <td className="px-3 py-2">{r.owner_name ?? '—'}</td>
                      <td className="font-mono-code px-3 py-2">{r.slot_code ? `${r.slot_code}-${r.tier ?? 1}` : '—'}</td>
                      <td className="px-3 py-2"><GradeChip grade={r.grade} /></td>
                      <td className="px-3 py-2"><StatusChip status={r.status} /></td>
                      <td className="font-mono-code px-3 py-2 text-slate-500">{formatIstDate(r.in_date_ist)}</td>
                      <td className="font-mono-code px-3 py-2 text-right tabular-nums">{r.dwell_days_ist}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {tab === 'gate' && (
        <div className="overflow-hidden rounded-xl border border-[#E2DBD0] bg-white dark:border-slate-800 dark:bg-slate-900">
          {data.dailyGate.length === 0 ? (
            <EmptyTableState title="No gate transactions recorded" />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#E2DBD0] bg-slate-50 dark:border-slate-800 dark:bg-slate-800/70">
                  <tr>
                    <th className="px-3 py-2 font-semibold">Occurred (IST)</th>
                    <th className="px-3 py-2 font-semibold">Dir</th>
                    <th className="px-3 py-2 font-semibold">Container</th>
                    <th className="px-3 py-2 font-semibold">Line</th>
                    <th className="px-3 py-2 font-semibold">Truck / Driver</th>
                    <th className="px-3 py-2 font-semibold">Gate Pass</th>
                    <th className="px-3 py-2 font-semibold">EIR</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {data.dailyGate.map((r) => (
                    <tr key={r.gate_transaction_id}>
                      <td className="font-mono-code px-3 py-2 text-slate-500">{formatIstDateTime(r.occurred_at)}</td>
                      <td className="px-3 py-2 uppercase"><StatusChip status={r.direction} /></td>
                      <td className="font-mono-code px-3 py-2 font-semibold">{formatContainerNo(r.container_no)}</td>
                      <td className="px-3 py-2">{r.owner_name ?? '—'}</td>
                      <td className="px-3 py-2">{r.truck_no ?? '—'} · {r.driver_name ?? '—'}</td>
                      <td className="font-mono-code px-3 py-2">{r.gate_pass_no ?? '—'}</td>
                      <td className="font-mono-code px-3 py-2">{r.eir_no ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {tab === 'lolo' && (
        <div className="overflow-hidden rounded-xl border border-[#E2DBD0] bg-white dark:border-slate-800 dark:bg-slate-900">
          {data.loloRegister.length === 0 ? (
            <EmptyTableState title="No LOLO charges recorded" />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#E2DBD0] bg-slate-50 dark:border-slate-800 dark:bg-slate-800/70">
                  <tr>
                    <th className="px-3 py-2 font-semibold">Date (IST)</th>
                    <th className="px-3 py-2 font-semibold">Container</th>
                    <th className="px-3 py-2 font-semibold">Charge</th>
                    <th className="px-3 py-2 font-semibold">Bill To</th>
                    <th className="px-3 py-2 text-right font-semibold">Taxable</th>
                    <th className="px-3 py-2 font-semibold">SAC / GST</th>
                    <th className="px-3 py-2 font-semibold">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {data.loloRegister.map((r) => (
                    <tr key={r.charge_id}>
                      <td className="font-mono-code px-3 py-2 text-slate-500">{formatIstDate(r.charge_date_ist)}</td>
                      <td className="font-mono-code px-3 py-2 font-semibold">{formatContainerNo(r.container_no)}</td>
                      <td className="font-mono-code px-3 py-2">{r.charge_code}</td>
                      <td className="px-3 py-2">{r.bill_to_party_name ?? r.bill_to}</td>
                      <td className="font-mono-code px-3 py-2 text-right font-semibold tabular-nums">
                        {formatInrFromPaise(r.taxable_paise)}
                      </td>
                      <td className="font-mono-code px-3 py-2">{r.sac} · {r.gst_pct}%</td>
                      <td className="px-3 py-2"><StatusChip status={r.status} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {tab === 'dwell' && (
        <div className="overflow-hidden rounded-xl border border-[#E2DBD0] bg-white dark:border-slate-800 dark:bg-slate-900">
          {data.ageingDwell.length === 0 ? (
            <EmptyTableState title="No dwell ageing rows" />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#E2DBD0] bg-slate-50 dark:border-slate-800 dark:bg-slate-800/70">
                  <tr>
                    <th className="px-3 py-2 font-semibold">Shipping Line</th>
                    <th className="px-3 py-2 text-right font-semibold">1–7 d</th>
                    <th className="px-3 py-2 text-right font-semibold">8–15 d</th>
                    <th className="px-3 py-2 text-right font-semibold">16–30 d</th>
                    <th className="px-3 py-2 text-right font-semibold">31–60 d</th>
                    <th className="px-3 py-2 text-right font-semibold">61+ d</th>
                    <th className="px-3 py-2 text-right font-semibold">Total Boxes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {data.ageingDwell.map((r) => (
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
      )}

      {tab === 'mnr' && (
        <div className="overflow-hidden rounded-xl border border-[#E2DBD0] bg-white dark:border-slate-800 dark:bg-slate-900">
          {data.damageMnr.length === 0 ? (
            <EmptyTableState title="No M&R estimates or repairs yet" />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#E2DBD0] bg-slate-50 dark:border-slate-800 dark:bg-slate-800/70">
                  <tr>
                    <th className="px-3 py-2 font-semibold">Estimate</th>
                    <th className="px-3 py-2 font-semibold">Container</th>
                    <th className="px-3 py-2 font-semibold">Party</th>
                    <th className="px-3 py-2 text-right font-semibold">Total</th>
                    <th className="px-3 py-2 text-right font-semibold">Approved</th>
                    <th className="px-3 py-2 font-semibold">Estimate Status</th>
                    <th className="px-3 py-2 font-semibold">Repair Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {data.damageMnr.map((r) => (
                    <tr key={r.estimate_id}>
                      <td className="font-mono-code px-3 py-2 font-semibold">{r.estimate_no}</td>
                      <td className="font-mono-code px-3 py-2">{formatContainerNo(r.container_no)}</td>
                      <td className="px-3 py-2">{r.party_name ?? '—'}</td>
                      <td className="font-mono-code px-3 py-2 text-right tabular-nums">{formatInrFromPaise(r.total_paise)}</td>
                      <td className="font-mono-code px-3 py-2 text-right tabular-nums">{formatInrFromPaise(r.approved_paise)}</td>
                      <td className="px-3 py-2"><StatusChip status={r.estimate_status} /></td>
                      <td className="px-3 py-2">{r.repair_status ? <StatusChip status={r.repair_status} /> : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {tab === 'gstr1' && (
        <div className="overflow-hidden rounded-xl border border-[#E2DBD0] bg-white dark:border-slate-800 dark:bg-slate-900">
          {data.gstr1.length === 0 ? (
            <EmptyTableState title="No finalised tax invoices or credit notes yet" />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#E2DBD0] bg-slate-50 dark:border-slate-800 dark:bg-slate-800/70">
                  <tr>
                    <th className="px-3 py-2 font-semibold">Section</th>
                    <th className="px-3 py-2 font-semibold">Invoice</th>
                    <th className="px-3 py-2 font-semibold">Recipient / GSTIN</th>
                    <th className="px-3 py-2 font-semibold">SAC</th>
                    <th className="px-3 py-2 text-right font-semibold">Taxable</th>
                    <th className="px-3 py-2 text-right font-semibold">CGST / SGST</th>
                    <th className="px-3 py-2 text-right font-semibold">IGST</th>
                    <th className="px-3 py-2 font-semibold">IRN</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {data.gstr1.map((r, i) => (
                    <tr key={`${r.invoice_id}-${i}`}>
                      <td className="font-mono-code px-3 py-2 font-semibold">{r.gstr1_section}</td>
                      <td className="font-mono-code px-3 py-2">
                        <div>{r.invoice_no ?? '—'}</div>
                        <div className="text-[10px] text-slate-500">{formatIstDate(r.invoice_date_ist)}</div>
                      </td>
                      <td className="px-3 py-2">
                        <div>{r.recipient_name}</div>
                        <div className="font-mono-code text-[10px] text-slate-500">{r.recipient_gstin ?? '—'} · POS {r.place_of_supply}</div>
                      </td>
                      <td className="font-mono-code px-3 py-2">{r.sac ?? '—'}</td>
                      <td className="font-mono-code px-3 py-2 text-right tabular-nums">{formatInrFromPaise(r.taxable_paise ?? 0)}</td>
                      <td className="font-mono-code px-3 py-2 text-right tabular-nums">
                        {formatInrFromPaise(r.cgst_paise ?? 0)} / {formatInrFromPaise(r.sgst_paise ?? 0)}
                      </td>
                      <td className="font-mono-code px-3 py-2 text-right tabular-nums">{formatInrFromPaise(r.igst_paise ?? 0)}</td>
                      <td className="font-mono-code px-3 py-2 text-[11px]">{r.irn ? `${r.irn.slice(0, 10)}…` : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {tab === 'schedules' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <form onSubmit={handleSchedule} className="space-y-3 rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
              <div className="text-sm font-semibold">Schedule Recurring Report</div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <select value={templateCode} onChange={(e) => setTemplateCode(e.target.value)} className="h-10 rounded-lg border border-[#E2DBD0] bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800">
                  <option value="daily_stock">daily_stock</option>
                  <option value="daily_gate">daily_gate</option>
                  <option value="lolo_register">lolo_register</option>
                  <option value="ageing_dwell">ageing_dwell</option>
                  <option value="damage_mnr">damage_mnr</option>
                  <option value="gstr1">gstr1</option>
                </select>
                <select value={partyId} onChange={(e) => setPartyId(e.target.value)} className="h-10 rounded-lg border border-[#E2DBD0] bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800">
                  <option value="">All lines / depot-wide</option>
                  {parties.map((p) => (
                    <option key={p.id} value={p.id}>{p.short_name ?? p.name}</option>
                  ))}
                </select>
                <input value={scheduleCron} onChange={(e) => setScheduleCron(e.target.value)} placeholder="Cron (e.g. 0 1 * * *)" className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800" />
                <input value={recipients} onChange={(e) => setRecipients(e.target.value)} placeholder="Emails comma-separated" className="h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800" />
              </div>
              <button type="submit" className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-lg bg-[#0A1628] px-4 text-xs font-semibold text-white">
                <CalendarClock className="h-3.5 w-3.5" /> Save Schedule
              </button>
            </form>

            <form onSubmit={handleSaveCustom} className="space-y-3 rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
              <div className="text-sm font-semibold">Save Custom View Preset</div>
              <input required value={savedName} onChange={(e) => setSavedName(e.target.value)} placeholder="Preset name (e.g. MSC High-Dwell Stock)" className="h-10 w-full rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800" />
              <div className="text-[11px] text-slate-500">
                Saves template <code className="font-mono-code">{templateCode}</code> with the selected party filter.
              </div>
              <button type="submit" className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-lg border border-[#E2DBD0] bg-white px-4 text-xs font-semibold hover:border-[#E88B2A] dark:border-slate-700 dark:bg-slate-800">
                <Save className="h-3.5 w-3.5" /> Save Preset ({data.savedReports.length})
              </button>
            </form>
          </div>

          <div className="overflow-hidden rounded-xl border border-[#E2DBD0] bg-white dark:border-slate-800 dark:bg-slate-900">
            <div className="border-b border-[#E2DBD0] px-4 py-3 text-sm font-semibold dark:border-slate-800">
              Active Schedules ({data.schedules.length})
            </div>
            {data.schedules.length === 0 ? (
              <EmptyTableState title="No report schedules configured" />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#E2DBD0] bg-slate-50 dark:border-slate-800 dark:bg-slate-800/70">
                    <tr>
                      <th className="px-3 py-2 font-semibold">Template</th>
                      <th className="px-3 py-2 font-semibold">Line</th>
                      <th className="px-3 py-2 font-semibold">Cron</th>
                      <th className="px-3 py-2 font-semibold">Recipients</th>
                      <th className="px-3 py-2 font-semibold">Status</th>
                      <th className="px-3 py-2 text-right font-semibold">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {data.schedules.map((s) => (
                      <tr key={s.id}>
                        <td className="font-mono-code px-3 py-2 font-semibold">{s.template_code}</td>
                        <td className="px-3 py-2">{s.party?.short_name ?? s.party?.name ?? 'All'}</td>
                        <td className="font-mono-code px-3 py-2">{s.schedule_cron}</td>
                        <td className="px-3 py-2 text-slate-500">{Array.isArray(s.recipients) ? s.recipients.join(', ') || '—' : '—'}</td>
                        <td className="px-3 py-2"><StatusChip status={s.active ? 'active' : 'cancelled'} /></td>
                        <td className="px-3 py-2 text-right">
                          <button type="button" onClick={() => void handleRunNow(s.template_code, s.party_id, s.id)} className="rounded bg-[#0A1628] px-2.5 py-1 text-[11px] font-semibold text-white">
                            Resend
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="overflow-hidden rounded-xl border border-[#E2DBD0] bg-white dark:border-slate-800 dark:bg-slate-900">
            <div className="border-b border-[#E2DBD0] px-4 py-3 text-sm font-semibold dark:border-slate-800">
              Recent Report Runs ({data.runs.length})
            </div>
            {data.runs.length === 0 ? (
              <EmptyTableState title="No report runs yet" />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#E2DBD0] bg-slate-50 dark:border-slate-800 dark:bg-slate-800/70">
                    <tr>
                      <th className="px-3 py-2 font-semibold">Template</th>
                      <th className="px-3 py-2 font-semibold">Party</th>
                      <th className="px-3 py-2 font-semibold">Rows</th>
                      <th className="px-3 py-2 font-semibold">Status</th>
                      <th className="px-3 py-2 font-semibold">Ran At (IST)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {data.runs.map((r) => (
                      <tr key={r.id}>
                        <td className="font-mono-code px-3 py-2 font-semibold">{r.template_code}</td>
                        <td className="px-3 py-2">{r.party?.short_name ?? r.party?.name ?? 'All'}</td>
                        <td className="font-mono-code px-3 py-2">{r.row_count ?? '—'}</td>
                        <td className="px-3 py-2"><StatusChip status={r.status} /></td>
                        <td className="font-mono-code px-3 py-2 text-slate-500">{formatIstDateTime(r.ran_at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
