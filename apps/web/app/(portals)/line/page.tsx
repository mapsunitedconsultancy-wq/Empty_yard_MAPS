'use client';

import { useState } from 'react';
import { CheckCircle2, XCircle } from 'lucide-react';
import { useDepotSession } from '@/components/providers';
import { EmptyTableState, ErrorBanner, PageSkeleton } from '@/components/ui/enterprise-states';
import { GradeChip, StatusChip } from '@/components/ui/status-chip';
import { useLinePortalData } from '@/lib/data';
import { formatIstDate, formatIstDateTime } from '@/lib/domain/dates';
import { formatContainerNo } from '@/lib/domain/iso6346';
import { formatInrFromPaise } from '@/lib/domain/money';
import { syncSend } from '@/lib/sync';

export default function LinePortalPage() {
  const { activeDepotId, activeMembership } = useDepotSession();
  const q = useLinePortalData(activeDepotId);
  const [note, setNote] = useState<string | null>(null);

  async function decideEstimate(estimateId: string, decision: 'approved' | 'rejected') {
    if (!activeDepotId) return;
    await syncSend(
      'estimate.decide',
      { estimate_id: estimateId, decision },
      { depotId: activeDepotId }
    );
    setNote(`Estimate ${decision} queued on server.`);
  }

  if (!activeDepotId) {
    return (
      <EmptyTableState
        title="Sign in to view your Shipping Line Portal"
        description="Line accounts automatically see only their own stock, estimates, release orders, and EDI messages via Postgres RLS."
      />
    );
  }
  if (q.error) {
    return <ErrorBanner message="Unable to load shipping line portal data." onRetry={() => void q.refetch()} />;
  }
  if (q.isLoading || !q.data) return <PageSkeleton title="Shipping Line Portal" />;

  const d = q.data;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-display text-2xl font-bold">Shipping Line Portal</h1>
        <p className="text-xs text-slate-500">
          {activeMembership?.depot?.name ?? 'Depot'} · Role: <span className="font-mono-code">{activeMembership?.role}</span>
        </p>
      </div>

      {note && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200">
          {note}
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] text-slate-500">Empty Stock</div>
          <div className="font-mono-code mt-1 text-xl font-bold tabular-nums">{d.stock.length}</div>
        </div>
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] text-slate-500">Estimates Pending</div>
          <div className="font-mono-code mt-1 text-xl font-bold tabular-nums text-[#E88B2A]">
            {d.estimates.filter((e) => e.status === 'sent').length}
          </div>
        </div>
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] text-slate-500">Release Orders</div>
          <div className="font-mono-code mt-1 text-xl font-bold tabular-nums">{d.releaseOrders.length}</div>
        </div>
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] text-slate-500">EDI Transmissions</div>
          <div className="font-mono-code mt-1 text-xl font-bold tabular-nums">{d.ediMessages.length}</div>
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border border-[#E2DBD0] bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="border-b border-[#E2DBD0] px-4 py-3 text-sm font-semibold dark:border-slate-800">
          M&amp;R Estimates ({d.estimates.length})
        </div>
        {d.estimates.length === 0 ? (
          <EmptyTableState title="No estimates available" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E2DBD0] bg-slate-50 dark:border-slate-800 dark:bg-slate-800/70">
                <tr>
                  <th className="px-3 py-2 font-semibold">Estimate</th>
                  <th className="px-3 py-2 font-semibold">Container</th>
                  <th className="px-3 py-2 text-right font-semibold">Total</th>
                  <th className="px-3 py-2 font-semibold">Status</th>
                  <th className="px-3 py-2 text-right font-semibold">Decision</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {d.estimates.map((est) => (
                  <tr key={est.id}>
                    <td className="font-mono-code px-3 py-2 font-semibold">{est.number}</td>
                    <td className="font-mono-code px-3 py-2">
                      {est.visit?.container?.number ? formatContainerNo(est.visit.container.number) : '—'}
                    </td>
                    <td className="font-mono-code px-3 py-2 text-right tabular-nums">
                      {formatInrFromPaise(est.total_paise)}
                    </td>
                    <td className="px-3 py-2"><StatusChip status={est.status} /></td>
                    <td className="px-3 py-2 text-right">
                      {est.status === 'sent' ? (
                        <div className="inline-flex gap-1.5">
                          <button type="button" onClick={() => void decideEstimate(est.id, 'approved')} className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white">
                            <CheckCircle2 className="h-3 w-3" /> Approve
                          </button>
                          <button type="button" onClick={() => void decideEstimate(est.id, 'rejected')} className="inline-flex items-center gap-1 rounded border border-red-200 px-2 py-1 text-[11px] text-red-700">
                            <XCircle className="h-3 w-3" /> Reject
                          </button>
                        </div>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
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
          Empty Stock ({d.stock.length})
        </div>
        {d.stock.length === 0 ? (
          <EmptyTableState title="No containers currently in depot" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E2DBD0] bg-slate-50 dark:border-slate-800 dark:bg-slate-800/70">
                <tr>
                  <th className="px-3 py-2 font-semibold">Container</th>
                  <th className="px-3 py-2 font-semibold">ISO</th>
                  <th className="px-3 py-2 font-semibold">Grade</th>
                  <th className="px-3 py-2 font-semibold">Status</th>
                  <th className="px-3 py-2 font-semibold">In Date (IST)</th>
                  <th className="px-3 py-2 text-right font-semibold">Dwell (d)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {d.stock.map((b) => (
                  <tr key={b.visit_id}>
                    <td className="font-mono-code px-3 py-2 font-semibold">{formatContainerNo(b.container_no)}</td>
                    <td className="font-mono-code px-3 py-2">{b.iso_code ?? '—'}</td>
                    <td className="px-3 py-2"><GradeChip grade={b.grade} /></td>
                    <td className="px-3 py-2"><StatusChip status={b.status} /></td>
                    <td className="font-mono-code px-3 py-2 text-slate-500">{formatIstDate(b.in_date_ist)}</td>
                    <td className="font-mono-code px-3 py-2 text-right tabular-nums">{b.dwell_days_ist}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="overflow-hidden rounded-xl border border-[#E2DBD0] bg-white dark:border-slate-800 dark:bg-slate-900">
          <div className="border-b border-[#E2DBD0] px-4 py-3 text-sm font-semibold dark:border-slate-800">
            Release Orders ({d.releaseOrders.length})
          </div>
          {d.releaseOrders.length === 0 ? (
            <EmptyTableState title="No release orders" />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#E2DBD0] bg-slate-50 dark:border-slate-800 dark:bg-slate-800/70">
                  <tr>
                    <th className="px-3 py-2 font-semibold">RO / Booking</th>
                    <th className="px-3 py-2 font-semibold">Vessel / POD</th>
                    <th className="px-3 py-2 font-semibold">Valid Till</th>
                    <th className="px-3 py-2 font-semibold">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {d.releaseOrders.map((ro) => (
                    <tr key={ro.id}>
                      <td className="font-mono-code px-3 py-2 font-semibold">{ro.number} · {ro.booking_no}</td>
                      <td className="px-3 py-2">{ro.vessel ?? '—'} {ro.pod ? `→ ${ro.pod}` : ''}</td>
                      <td className="font-mono-code px-3 py-2 text-slate-500">{formatIstDate(ro.valid_till)}</td>
                      <td className="px-3 py-2"><StatusChip status={ro.status} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="overflow-hidden rounded-xl border border-[#E2DBD0] bg-white dark:border-slate-800 dark:bg-slate-900">
          <div className="border-b border-[#E2DBD0] px-4 py-3 text-sm font-semibold dark:border-slate-800">
            Recent EDI ({d.ediMessages.length})
          </div>
          {d.ediMessages.length === 0 ? (
            <EmptyTableState title="No EDI messages" />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#E2DBD0] bg-slate-50 dark:border-slate-800 dark:bg-slate-800/70">
                  <tr>
                    <th className="px-3 py-2 font-semibold">Dir / Kind</th>
                    <th className="px-3 py-2 font-semibold">Status</th>
                    <th className="px-3 py-2 font-semibold">Time (IST)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {d.ediMessages.map((m) => (
                    <tr key={m.id}>
                      <td className="font-mono-code px-3 py-2 uppercase">{m.direction} · {m.kind}</td>
                      <td className="px-3 py-2"><StatusChip status={m.status} /></td>
                      <td className="font-mono-code px-3 py-2 text-slate-500">{formatIstDateTime(m.sent_at ?? m.created_at)}</td>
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
