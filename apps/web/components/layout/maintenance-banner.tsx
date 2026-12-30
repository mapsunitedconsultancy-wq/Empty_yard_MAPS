'use client';

import Link from 'next/link';
import { AlertTriangle, Wrench } from 'lucide-react';
import { useDepotSession } from '@/components/providers';
import { useMaintenanceWindows } from '@/lib/data';
import { formatIstDateTime } from '@/lib/domain/dates';

/**
 * Subtle banner shown across all desk screens from 24 hours before a planned maintenance
 * window or during an active outage. Never blocks or locks the app.
 */
export function MaintenanceBanner() {
  const { activeDepotId } = useDepotSession();
  const winQuery = useMaintenanceWindows(activeDepotId);
  const windows = winQuery.data ?? [];

  const nowMs = Date.now();
  const active = windows.find((w) => {
    if (w.status === 'closed' || w.status === 'cancelled') return false;
    if (w.kind === 'outage') return true;
    const startMs = new Date(w.starts_at).getTime();
    if (Number.isNaN(startMs)) return false;
    return startMs - nowMs <= 24 * 3600_000;
  });

  if (!active) return null;

  const isOutage = active.kind === 'outage';
  const startLabel = formatIstDateTime(active.starts_at);
  const endLabel = active.ends_at ? formatIstDateTime(active.ends_at) : null;

  return (
    <div
      className={
        isOutage
          ? 'flex flex-wrap items-center justify-between gap-2 border-b border-red-200 bg-red-50 px-4 py-2 text-xs text-red-900 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-200 lg:px-6'
          : 'flex flex-wrap items-center justify-between gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200 lg:px-6'
      }
    >
      <div className="flex items-center gap-2">
        {isOutage ? (
          <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-red-600" />
        ) : (
          <Wrench className="h-3.5 w-3.5 shrink-0 text-amber-600" />
        )}
        <span>
          {isOutage ? (
            <>
              <strong>Outage window open</strong> since {startLabel} IST
              {active.message ? ` — ${active.message}` : '. Use the Excel backup sheet and import when ready.'}
            </>
          ) : (
            <>
              <strong>Planned maintenance</strong> {startLabel}
              {endLabel ? ` to ${endLabel}` : ''} IST. Download the backup pack before.
              {active.message ? ` ${active.message}` : ''}
            </>
          )}
        </span>
      </div>
      <Link
        href="/backup"
        className="shrink-0 font-semibold underline hover:no-underline"
      >
        Open Backup &amp; Import
      </Link>
    </div>
  );
}
