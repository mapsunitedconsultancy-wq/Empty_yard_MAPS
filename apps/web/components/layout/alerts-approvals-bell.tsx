'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { AlertCircle, Bell, Clock, Smartphone } from 'lucide-react';
import { useDepotSession } from '@/components/providers';
import { useDashboardData } from '@/lib/data';
import { computeAttentionItems, formatEventSentence } from '@/lib/domain/attention';
import { formatIstDateTime } from '@/lib/domain/dates';

/**
 * AI Studio-style "Alerts & Approvals" notification bell in the top header.
 * Shares computeAttentionItems() with Dashboard "Needs Attention" so counts ALWAYS match.
 */
export function AlertsApprovalsBell() {
  const { activeDepotId } = useDepotSession();
  const dashQuery = useDashboardData(activeDepotId);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const { pendingApprovals, alerts, feed } = useMemo(() => {
    const data = dashQuery.data;
    if (!data) return { pendingApprovals: [], alerts: [], feed: [] };
    const all = computeAttentionItems(data);
    return {
      pendingApprovals: all.filter((a) => a.id === 'att-est'),
      alerts: all.filter((a) => a.id !== 'att-est'),
      feed: data.events.slice(0, 6),
    };
  }, [dashQuery.data]);

  const totalOpen = pendingApprovals.length + alerts.length;

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((p) => !p)}
        title="Alerts & pending approvals"
        aria-label="Alerts and approvals"
        className="relative rounded-lg border border-[#E2DBD0] p-2 text-slate-600 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
      >
        <Bell className="h-4 w-4" />
        {(totalOpen > 0) && (
          <span
            className={`absolute -top-1 -right-1 flex h-4 min-w-[16px] items-center justify-center rounded-full px-1 text-[10px] font-bold ${
              alerts.some((a) => a.severity === 'critical')
                ? 'bg-red-600 text-white'
                : 'bg-[#E88B2A] text-[#0A1628]'
            }`}
          >
            {totalOpen}
          </span>
        )}
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div className="absolute right-0 z-50 mt-2 w-80 max-w-[calc(100vw-2rem)] rounded-xl border border-slate-200 bg-white p-3 shadow-xl dark:border-slate-700 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2 dark:border-slate-800">
              <span className="text-xs font-semibold text-[#0A1628] dark:text-white">
                Alerts &amp; Approvals ({totalOpen} active)
              </span>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="text-xs text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                Close
              </button>
            </div>

            {pendingApprovals.length > 0 && (
              <Link
                href="/mr"
                onClick={() => setOpen(false)}
                className="mt-2 block w-full rounded-lg border border-amber-200 bg-amber-50 p-2 text-left text-[11px] transition-colors hover:border-[#E88B2A] dark:border-amber-800 dark:bg-amber-950/40"
              >
                <div className="font-bold text-amber-900 dark:text-amber-300">
                  {pendingApprovals.length} Pending Approval{pendingApprovals.length === 1 ? '' : 's'}
                </div>
                <div className="truncate text-amber-800 dark:text-amber-200">
                  {pendingApprovals[0]?.title}
                </div>
              </Link>
            )}

            {alerts.length > 0 && (
              <div className="mt-2 space-y-1.5">
                {alerts.map((al) => (
                  <Link
                    key={al.id}
                    href={al.href}
                    onClick={() => setOpen(false)}
                    className={`flex items-start gap-2 rounded-lg border p-2 text-left text-[11px] transition-colors hover:border-[#E88B2A] ${
                      al.severity === 'critical'
                        ? 'border-red-200 bg-red-50/70 dark:border-red-900 dark:bg-red-950/30'
                        : 'border-slate-100 bg-slate-50/60 dark:border-slate-800 dark:bg-slate-800/40'
                    }`}
                  >
                    {al.severity === 'critical' ? (
                      <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-600" />
                    ) : al.severity === 'warning' ? (
                      <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                    ) : (
                      <Smartphone className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-600" />
                    )}
                    <div className="min-w-0">
                      <div className="truncate font-semibold text-slate-900 dark:text-slate-100">
                        {al.title}
                      </div>
                      <div className="truncate text-slate-500 dark:text-slate-400">
                        {al.detail}
                      </div>
                    </div>
                  </Link>
                ))}
              </div>
            )}

            <div className="mt-2 border-t border-slate-100 pt-2 dark:border-slate-800">
              <div className="mb-1 flex items-center justify-between px-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                <span>Live Activity</span>
                <Link
                  href="/communications"
                  onClick={() => setOpen(false)}
                  className="normal-case text-[#E88B2A] hover:underline"
                >
                  All Alerts
                </Link>
              </div>
              <div className="max-h-52 space-y-1 overflow-y-auto">
                {feed.length === 0 ? (
                  <div className="px-2 py-3 text-center text-[11px] text-slate-400">
                    {totalOpen === 0 ? 'All clear — no pending alerts or approvals.' : 'No recent events.'}
                  </div>
                ) : (
                  feed.map((ev) => {
                    const content = (
                      <>
                        <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {formatEventSentence(ev)}
                        </div>
                        <div className="mt-0.5 text-[10px] text-slate-400">
                          {formatIstDateTime(ev.occurred_at)} IST
                        </div>
                      </>
                    );
                    if (ev.container_no) {
                      return (
                        <Link
                          key={ev.seq}
                          href={`/containers/${encodeURIComponent(ev.container_no)}`}
                          onClick={() => setOpen(false)}
                          className="block rounded-lg p-2 transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/80"
                        >
                          {content}
                        </Link>
                      );
                    }
                    return (
                      <div key={ev.seq} className="rounded-lg p-2">
                        {content}
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
