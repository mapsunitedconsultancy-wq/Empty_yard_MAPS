'use client';

import { useState, type FormEvent } from 'react';
import { CheckCircle2, Play, Plus, Send, Wrench } from 'lucide-react';
import { useDepotSession } from '@/components/providers';
import { EmptyTableState, ErrorBanner, PageSkeleton } from '@/components/ui/enterprise-states';
import { StatusChip } from '@/components/ui/status-chip';
import { useDailyStock, useMrData } from '@/lib/data';
import { formatContainerNo } from '@/lib/domain/iso6346';
import { formatInrFromPaise } from '@/lib/domain/money';
import { syncSend } from '@/lib/sync';

export default function MrEstimatesPage() {
  const { activeDepotId } = useDepotSession();
  const mrQuery = useMrData(activeDepotId);
  const stockQuery = useDailyStock(activeDepotId);

  const [visitId, setVisitId] = useState('');
  const [locCode, setLocCode] = useState('LS1N');
  const [labourRupees, setLabourRupees] = useState('600');
  const [materialRupees, setMaterialRupees] = useState('400');
  const [payer, setPayer] = useState<'line' | 'party' | 'lessor' | 'lessee'>('line');
  const [note, setNote] = useState<string | null>(null);

  async function handleCreateEstimate(e: FormEvent) {
    e.preventDefault();
    if (!activeDepotId || !visitId) return;
    await syncSend(
      'estimate.create',
      {
        visit_id: visitId,
        lines: [
          {
            location_code: locCode.trim().toUpperCase(),
            labour_paise: Math.round((Number(labourRupees) || 0) * 100),
            material_paise: Math.round((Number(materialRupees) || 0) * 100),
            payer,
          },
        ],
      },
      { depotId: activeDepotId }
    );
    setVisitId('');
    setNote('M&R Estimate draft saved on device.');
  }

  async function runEstimateCmd(type: 'estimate.send' | 'estimate.decide' | 'repair.start', estimateId: string, extra?: Record<string, unknown>) {
    if (!activeDepotId) return;
    await syncSend(type, { estimate_id: estimateId, ...extra }, { depotId: activeDepotId });
    setNote(`${type} queued on device.`);
  }

  async function handleRepairDone(repairJobId: string) {
    if (!activeDepotId) return;
    await syncSend('repair.done', { repair_job_id: repairJobId }, { depotId: activeDepotId });
    setNote('Repair completion queued — charges grouped by payer.');
  }

  if (mrQuery.isLoading) return <PageSkeleton title="M&R Estimates & Repairs" />;
  if (mrQuery.error) {
    return <ErrorBanner message="Unable to load M&R estimates." onRetry={() => void mrQuery.refetch()} />;
  }

  const estimates = mrQuery.data?.estimates ?? [];
  const repairs = mrQuery.data?.repairs ?? [];
  const stock = stockQuery.data ?? [];

  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-display text-2xl font-bold">M&amp;R (Estimates &amp; Repairs)</h1>
        <p className="text-xs text-slate-500">
          Create estimates, auto-approve under contract limits, record line decisions, and track repair jobs
        </p>
      </div>

      {note && <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800">{note}</div>}

      <form onSubmit={handleCreateEstimate} className="grid grid-cols-1 gap-2.5 rounded-xl border border-[#E2DBD0] bg-white p-4 sm:grid-cols-2 lg:grid-cols-6 dark:border-slate-800 dark:bg-slate-900">
        <select required value={visitId} onChange={(e) => setVisitId(e.target.value)} className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] bg-white px-2 text-xs dark:border-slate-700 dark:bg-slate-800">
          <option value="">Select container</option>
          {stock.map((b) => (
            <option key={b.visit_id} value={b.visit_id}>{formatContainerNo(b.container_no)}</option>
          ))}
        </select>
        <input value={locCode} onChange={(e) => setLocCode(e.target.value)} placeholder="Location code (LS1N)" className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800" />
        <input type="number" min={0} value={labourRupees} onChange={(e) => setLabourRupees(e.target.value)} placeholder="Labour (₹)" className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800" />
        <input type="number" min={0} value={materialRupees} onChange={(e) => setMaterialRupees(e.target.value)} placeholder="Material (₹)" className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800" />
        <select value={payer} onChange={(e) => setPayer(e.target.value as 'line' | 'party' | 'lessor' | 'lessee')} className="h-10 rounded-lg border border-[#E2DBD0] bg-white px-2 text-xs dark:border-slate-700 dark:bg-slate-800">
          <option value="line">Payer: Shipping Line</option>
          <option value="party">Payer: Party</option>
          <option value="lessor">Payer: Lessor</option>
          <option value="lessee">Payer: Lessee</option>
        </select>
        <button type="submit" className="inline-flex h-10 items-center justify-center gap-1 rounded-lg bg-[#E88B2A] px-3 text-xs font-semibold text-[#0A1628]">
          <Plus className="h-3.5 w-3.5" /> Draft Estimate
        </button>
      </form>

      <div className="overflow-hidden rounded-xl border border-[#E2DBD0] bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="border-b border-[#E2DBD0] px-4 py-3 text-sm font-semibold dark:border-slate-800">
          Estimates ({estimates.length})
        </div>
        {estimates.length === 0 ? (
          <EmptyTableState title="No estimates created yet" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E2DBD0] bg-slate-50 dark:border-slate-800 dark:bg-slate-800/70">
                <tr>
                  <th className="px-3 py-2 font-semibold">Estimate</th>
                  <th className="px-3 py-2 font-semibold">Container</th>
                  <th className="px-3 py-2 font-semibold">Line</th>
                  <th className="px-3 py-2 text-right font-semibold">Total</th>
                  <th className="px-3 py-2 font-semibold">Status</th>
                  <th className="px-3 py-2 text-right font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {estimates.map((est) => {
                  const activeRepair = repairs.find((r) => r.estimate_id === est.id && r.status === 'under_repair');
                  return (
                    <tr key={est.id}>
                      <td className="font-mono-code px-3 py-2 font-semibold">{est.number}</td>
                      <td className="font-mono-code px-3 py-2">
                        {est.visit?.container?.number ? formatContainerNo(est.visit.container.number) : '—'}
                      </td>
                      <td className="px-3 py-2">{est.party?.short_name ?? est.party?.name ?? '—'}</td>
                      <td className="font-mono-code px-3 py-2 text-right tabular-nums">
                        {formatInrFromPaise(est.total_paise)}
                      </td>
                      <td className="px-3 py-2"><StatusChip status={est.status} /></td>
                      <td className="px-3 py-2 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          {est.status === 'draft' && (
                            <button type="button" onClick={() => void runEstimateCmd('estimate.send', est.id)} className="inline-flex items-center gap-1 rounded bg-[#0A1628] px-2 py-1 text-[11px] font-semibold text-white">
                              <Send className="h-3 w-3" /> Send
                            </button>
                          )}
                          {est.status === 'sent' && (
                            <button type="button" onClick={() => void runEstimateCmd('estimate.decide', est.id, { decision: 'approved' })} className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2 py-1 text-[11px] font-semibold text-white">
                              <CheckCircle2 className="h-3 w-3" /> Approve
                            </button>
                          )}
                          {(est.status === 'approved' || est.status === 'partially_approved') && !activeRepair && (
                            <button type="button" onClick={() => void runEstimateCmd('repair.start', est.id)} className="inline-flex items-center gap-1 rounded bg-[#E88B2A] px-2 py-1 text-[11px] font-semibold text-[#0A1628]">
                              <Play className="h-3 w-3" /> Start Repair
                            </button>
                          )}
                          {activeRepair && (
                            <button type="button" onClick={() => void handleRepairDone(activeRepair.id)} className="inline-flex items-center gap-1 rounded bg-[#2C7A72] px-2 py-1 text-[11px] font-semibold text-white">
                              <Wrench className="h-3 w-3" /> Finish Repair
                            </button>
                          )}
                          <a
                            href={`/api/docs/estimate/${encodeURIComponent(est.id)}`}
                            target="_blank"
                            rel="noreferrer"
                            className="rounded border border-[#E2DBD0] px-2 py-1 text-[11px] font-medium hover:border-[#E88B2A] dark:border-slate-700"
                          >
                            PDF
                          </a>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
