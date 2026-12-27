'use client';

import { useEffect, useState } from 'react';
import { Clock } from 'lucide-react';

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function formatPcClock(d: Date): { date: string; time: string; tz: string } {
  const date = `${pad2(d.getDate())}-${pad2(d.getMonth() + 1)}-${d.getFullYear()}`;
  const time = `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
  const offsetMin = -d.getTimezoneOffset();
  const tz = offsetMin === 330 ? 'IST' : 'PC';
  return { date, time, tz };
}

/**
 * Live ticking clock in the top header backed by the PC's system time.
 * Hydration-safe (renders only after client mount).
 */
export function LivePcClock({ className = '' }: { className?: string }) {
  const [clock, setClock] = useState<{ date: string; time: string; tz: string } | null>(null);

  useEffect(() => {
    const tick = () => setClock(formatPcClock(new Date()));
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, []);

  if (!clock) {
    return (
      <div
        aria-label="System clock"
        className={`hidden items-center gap-1.5 rounded-lg border border-[#E3E5E9] bg-slate-50 px-2.5 py-1.5 text-[11px] text-slate-400 dark:border-slate-700 dark:bg-slate-800/70 md:inline-flex ${className}`}
      >
        <Clock className="h-3.5 w-3.5 text-[#E88B2A]" />
        <span className="font-mono-code tabular-nums">--:--:--</span>
      </div>
    );
  }

  return (
    <div
      title={`PC System Time (${clock.date} ${clock.time})`}
      aria-label="Live PC system clock"
      className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#E3E5E9] bg-slate-50 px-2.5 py-1.5 text-[11px] font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-200 ${className}`}
    >
      <Clock className="h-3.5 w-3.5 shrink-0 text-[#E88B2A]" />
      <span className="font-mono-code hidden tabular-nums text-slate-500 dark:text-slate-400 xl:inline">
        {clock.date}
      </span>
      <span className="font-mono-code font-semibold tabular-nums text-[#0A1628] dark:text-white">
        {clock.time}
      </span>
      <span className="hidden rounded bg-white px-1 py-0.5 text-[9px] font-bold text-slate-500 dark:bg-slate-900 dark:text-slate-400 xl:inline">
        {clock.tz}
      </span>
    </div>
  );
}
