'use client';

import { AlertCircle, ChevronLeft, ChevronRight, Inbox } from 'lucide-react';

export function PageSkeleton({ title }: { title?: string }) {
  return (
    <div
      className="animate-pulse space-y-4"
      aria-busy="true"
      aria-label={title ? `Loading ${title}` : 'Loading screen'}
    >
      <div className="flex items-center justify-between gap-4">
        <div className="space-y-2">
          <div className="h-7 w-48 rounded-lg bg-[#E2DBD0] dark:bg-slate-800" />
          <div className="h-4 w-72 rounded bg-[#E2DBD0]/70 dark:bg-slate-800/80" />
        </div>
        <div className="h-9 w-32 rounded-lg bg-[#E2DBD0] dark:bg-slate-800" />
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
        {Array.from({ length: 6 }).map((_, i) => (
          <div
            key={i}
            className="h-24 space-y-3 rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="h-3 w-20 rounded bg-slate-200 dark:bg-slate-800" />
            <div className="h-6 w-16 rounded bg-slate-200 dark:bg-slate-800" />
          </div>
        ))}
      </div>
      <div className="space-y-3 rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="h-9 w-full rounded-lg bg-slate-100 dark:bg-slate-800" />
        {Array.from({ length: 5 }).map((_, r) => (
          <div key={r} className="h-10 w-full rounded bg-slate-100/70 dark:bg-slate-800/60" />
        ))}
      </div>
    </div>
  );
}

export function EmptyTableState({
  title,
  description,
  actionLabel,
  onAction,
}: {
  title: string;
  description?: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 px-6 py-12 text-center">
      <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-[#E2DBD0] bg-slate-100 text-slate-400 dark:border-slate-700 dark:bg-slate-800">
        <Inbox className="h-5 w-5" />
      </div>
      <div className="max-w-md space-y-1">
        <div className="text-sm font-semibold text-slate-800 dark:text-slate-100">{title}</div>
        {description && <p className="text-xs text-slate-500 dark:text-slate-400">{description}</p>}
      </div>
      {actionLabel && onAction && (
        <button
          type="button"
          onClick={onAction}
          className="mt-1 rounded-lg bg-[#E88B2A] px-4 py-2 text-xs font-semibold text-[#0A1628] transition-opacity hover:opacity-95"
        >
          {actionLabel}
        </button>
      )}
    </div>
  );
}

export function ErrorBanner({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200">
      <div className="flex items-center gap-2">
        <AlertCircle className="h-4 w-4 shrink-0" />
        <span>{message}</span>
      </div>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="rounded-lg border border-red-300 bg-white px-3 py-1 text-xs font-semibold text-red-700 hover:bg-red-50"
        >
          Try again
        </button>
      )}
    </div>
  );
}

export function SimplePagination({
  totalItems,
  page,
  pageSize = 25,
  onPageChange,
  itemLabel = 'records',
}: {
  totalItems: number;
  page: number;
  pageSize?: number;
  onPageChange: (nextPage: number) => void;
  itemLabel?: string;
}) {
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const start = totalItems === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const end = Math.min(totalItems, safePage * pageSize);

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E2DBD0] bg-slate-50/70 px-4 py-2.5 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
      <div className="tabular-nums">
        Showing <strong className="text-slate-900 dark:text-white">{start}–{end}</strong> of{' '}
        <strong className="text-slate-900 dark:text-white">{totalItems}</strong> {itemLabel}
      </div>
      {totalPages > 1 && (
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={safePage <= 1}
            onClick={() => onPageChange(safePage - 1)}
            className="inline-flex items-center gap-1 rounded-lg border border-[#E2DBD0] bg-white px-2.5 py-1 font-medium hover:border-slate-400 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
            Prev
          </button>
          <span className="font-mono-code px-2 tabular-nums">
            Page {safePage} / {totalPages}
          </span>
          <button
            type="button"
            disabled={safePage >= totalPages}
            onClick={() => onPageChange(safePage + 1)}
            className="inline-flex items-center gap-1 rounded-lg border border-[#E2DBD0] bg-white px-2.5 py-1 font-medium hover:border-slate-400 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800"
          >
            Next
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
