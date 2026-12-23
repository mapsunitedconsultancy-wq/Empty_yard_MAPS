'use client';

import { AlertTriangle, CheckCircle2, Clock, CloudOff, RefreshCw, ShieldAlert } from 'lucide-react';
import { useSyncStatus } from '@/components/providers';
import type { SyncStatusSnapshot } from '@/lib/sync/types';
import { cn } from '@/lib/utils';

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
  if (status.deviceRevoked) {
    return (
      <span
        className={cn(
          'inline-flex items-center gap-1.5 rounded-full border border-red-200 bg-red-50 px-3 py-1 text-xs font-medium text-red-700',
          className
        )}
      >
        <ShieldAlert className="h-3.5 w-3.5" />
        Device switched off
      </span>
    );
  }

  if (status.needsAttentionCount > 0) {
    return (
      <span
        className={cn(
          'inline-flex items-center gap-1.5 rounded-full border border-red-200 bg-red-50 px-3 py-1 text-xs font-medium text-red-700',
          className
        )}
      >
        <AlertTriangle className="h-3.5 w-3.5" />
        {status.needsAttentionCount} need attention
      </span>
    );
  }

  if (!status.online) {
    return (
      <span
        className={cn(
          'inline-flex items-center gap-1.5 rounded-full border border-amber-300 bg-amber-50 px-3 py-1 text-xs font-medium text-amber-800',
          className
        )}
      >
        <CloudOff className="h-3.5 w-3.5" />
        Offline · {status.queuedCount + status.retryCount} saved
      </span>
    );
  }

  if (status.clockSkewWarning) {
    return (
      <span
        className={cn(
          'inline-flex items-center gap-1.5 rounded-full border border-amber-300 bg-amber-50 px-3 py-1 text-xs font-medium text-amber-800',
          className
        )}
      >
        <Clock className="h-3.5 w-3.5" />
        Phone time is wrong
      </span>
    );
  }

  const waiting = status.queuedCount + status.retryCount + status.uploadsWaitingCount;
  if (waiting > 0) {
    return (
      <span
        className={cn(
          'inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-xs font-medium text-amber-800',
          className
        )}
      >
        <RefreshCw className="h-3.5 w-3.5 animate-spin" />
        {waiting} waiting
      </span>
    );
  }

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-700',
        className
      )}
    >
      <CheckCircle2 className="h-3.5 w-3.5" />
      All sent
    </span>
  );
}
