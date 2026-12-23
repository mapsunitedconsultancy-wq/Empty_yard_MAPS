'use client';

import { useState } from 'react';
import dynamic from 'next/dynamic';
import { AlertTriangle, CheckCircle2, Clock, CloudOff, RefreshCw, ShieldAlert } from 'lucide-react';
import { useSyncStatus } from '@/components/providers';
import type { SyncStatusSnapshot } from '@/lib/sync/types';
import { cn } from '@/lib/utils';

const SyncDetailsModal = dynamic(
  () => import('./sync-details-modal').then((m) => m.SyncDetailsModal),
  { ssr: false }
);

export function LiveSyncStatusPill({ className }: { className?: string }) {
  const status = useSyncStatus();
  return <SyncStatusPill status={status} className={className} />;
}

export function SyncStatusPill({
  status,
  className,
}: {
  status: SyncStatusSnapshot;
  className?: string;
}) {
  const [open, setOpen] = useState(false);

  const waiting = status.queuedCount + status.retryCount + status.uploadsWaitingCount;

  let pillClasses =
    'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 focus-visible:ring-emerald-400';
  let icon = <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />;
  let label = 'All sent';

  if (status.deviceRevoked) {
    pillClasses =
      'border-red-200 bg-red-50 text-red-700 hover:bg-red-100 focus-visible:ring-red-400';
    icon = <ShieldAlert className="h-3.5 w-3.5 shrink-0" />;
    label = 'Device switched off';
  } else if (status.needsAttentionCount > 0) {
    pillClasses =
      'border-red-200 bg-red-50 text-red-700 hover:bg-red-100 focus-visible:ring-red-400';
    icon = <AlertTriangle className="h-3.5 w-3.5 shrink-0" />;
    label = `${status.needsAttentionCount} need attention`;
  } else if (!status.online) {
    pillClasses =
      'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100 focus-visible:ring-amber-400';
    icon = <CloudOff className="h-3.5 w-3.5 shrink-0" />;
    label = `Offline · ${status.queuedCount + status.retryCount} saved`;
  } else if (status.clockSkewWarning) {
    pillClasses =
      'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100 focus-visible:ring-amber-400';
    icon = <Clock className="h-3.5 w-3.5 shrink-0" />;
    label = 'Phone time is wrong';
  } else if (waiting > 0) {
    pillClasses =
      'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100 focus-visible:ring-amber-400';
    icon = <RefreshCw className="h-3.5 w-3.5 shrink-0 animate-spin" />;
    label = `${waiting} waiting`;
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        title="View sync queue and attention details"
        aria-label={`${label}. Click to view sync details and notifications.`}
        className={cn(
          'inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-1',
          pillClasses,
          className
        )}
      >
        {icon}
        <span>{label}</span>
      </button>

      {open ? <SyncDetailsModal open={open} status={status} onClose={() => setOpen(false)} /> : null}
    </>
  );
}
