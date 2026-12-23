import { cn } from '@/lib/utils';

export function StatusChip({ status, className }: { status: string; className?: string }) {
  const s = status.toLowerCase();
  let cls =
    'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700';

  if (
    ['available', 'done', 'pass', 'paid', 'completed', 'acknowledged', 'in stack', 'complete', 'added_later', 'active'].includes(s)
  ) {
    cls =
      'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800/70';
  } else if (['allocated', 'partial', 'partly used', 'sent', 'open'].includes(s)) {
    cls =
      'bg-teal-50 text-teal-800 border-teal-200 dark:bg-teal-950/50 dark:text-teal-300 dark:border-teal-800/70';
  } else if (
    ['at gate', 'awaiting survey', 'awaiting placement', 'awaiting wash', 'in wash', 'surveyed'].includes(s)
  ) {
    cls =
      'bg-slate-100 text-slate-700 border-slate-300 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-600';
  } else if (
    [
      'awaiting estimate',
      'estimate sent',
      'under repair',
      'awaiting re-inspection',
      'on hold',
      'waiting',
      'pending',
      'blocked',
    ].includes(s)
  ) {
    cls =
      'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800/70';
  } else if (['fail', 'rejected', 'expired', 'error', 'overdue', 'cancelled'].includes(s)) {
    cls =
      'bg-red-50 text-red-800 border-red-200 dark:bg-red-950/50 dark:text-red-300 dark:border-red-800/70';
  } else if (['awaiting pti', 'on plug'].includes(s)) {
    cls =
      'bg-sky-50 text-sky-800 border-sky-200 dark:bg-sky-950/50 dark:text-sky-300 dark:border-sky-800/70';
  } else if (['off-hire pending'].includes(s)) {
    cls =
      'bg-purple-50 text-purple-800 border-purple-200 dark:bg-purple-950/50 dark:text-purple-300 dark:border-purple-800/70';
  }

  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center whitespace-nowrap rounded-md border px-2 py-0.5 text-xs font-medium',
        cls,
        className
      )}
    >
      {status}
    </span>
  );
}

export function GradeChip({ grade }: { grade: string | null | undefined }) {
  if (!grade) return <span className="text-xs text-slate-400">—</span>;
  const g = grade.toUpperCase();
  const cls =
    g === 'A'
      ? 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800'
      : g === 'B'
        ? 'bg-slate-100 text-slate-700 border-slate-300 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700'
        : 'bg-red-50 text-red-800 border-red-200 dark:bg-red-950/50 dark:text-red-300 dark:border-red-800';
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center whitespace-nowrap rounded-md border px-2 py-0.5 text-xs font-semibold',
        cls
      )}
    >
      Grade {g}
    </span>
  );
}
