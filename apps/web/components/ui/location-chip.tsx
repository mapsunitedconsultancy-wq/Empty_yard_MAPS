'use client';

import Link from 'next/link';
import { MapPin } from 'lucide-react';
import { cn } from '@/lib/utils';

export function LocationChip({
  slotCode,
  tier,
  size = 'sm',
  className,
}: {
  slotCode: string | null | undefined;
  tier?: number | null;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}) {
  const sizeCls =
    size === 'lg'
      ? 'px-3 py-1.5 text-sm gap-1.5'
      : size === 'md'
        ? 'px-2.5 py-1 text-xs gap-1'
        : 'px-2 py-0.5 text-xs gap-1';

  if (!slotCode) {
    return (
      <span
        className={cn(
          'inline-flex shrink-0 items-center whitespace-nowrap rounded-md border border-dashed border-amber-300 bg-amber-50 font-medium text-amber-800 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200',
          sizeCls,
          className
        )}
      >
        <MapPin className={size === 'lg' ? 'h-4 w-4 text-amber-600' : 'h-3 w-3 text-amber-600'} />
        Not placed
      </span>
    );
  }

  const label = tier ? `${slotCode}-${tier}` : slotCode;
  return (
    <Link
      href={`/map?locate=${encodeURIComponent(slotCode)}`}
      onClick={(e) => e.stopPropagation()}
      title={`Locate ${label} on Yard Map`}
      className={cn(
        'font-mono-code inline-flex shrink-0 items-center whitespace-nowrap rounded-md border border-slate-300/80 bg-slate-100/90 text-slate-800 transition-colors hover:border-[#E88B2A] hover:text-[#B5630F] dark:border-slate-700 dark:bg-slate-800/90 dark:text-slate-100 dark:hover:text-[#E88B2A]',
        sizeCls,
        className
      )}
    >
      <MapPin className={size === 'lg' ? 'h-4 w-4 text-[#E88B2A]' : 'h-3 w-3 text-[#E88B2A]'} />
      {label}
    </Link>
  );
}
