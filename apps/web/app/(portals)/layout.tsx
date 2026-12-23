import Link from 'next/link';

export default function PortalsLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col bg-[#F4EFE6] text-[#0A1628] dark:bg-[#0B1320] dark:text-slate-100">
      <header className="sticky top-0 z-30 border-b border-white/10 bg-[#0A1628] px-4 py-3 text-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3">
          <Link href="/" className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#E88B2A] text-xs font-bold text-[#0A1628]">
              EY
            </div>
            <div>
              <div className="font-display text-sm font-bold leading-tight">
                MAPS <span className="text-[#E88B2A]">Empty Yard Pro</span>
              </div>
              <div className="text-[10px] text-slate-400">External Portals</div>
            </div>
          </Link>

          <nav className="flex flex-wrap items-center gap-1.5 text-xs">
            <Link
              href="/track"
              className="rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 font-medium hover:bg-white/15"
            >
              Public Track
            </Link>
            <Link
              href="/line"
              className="rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 font-medium hover:bg-white/15"
            >
              Shipping Line
            </Link>
            <Link
              href="/portal"
              className="rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 font-medium hover:bg-white/15"
            >
              Transporter / CHA
            </Link>
            <Link
              href="/dashboard"
              className="rounded-lg bg-[#E88B2A] px-3 py-1.5 font-semibold text-[#0A1628] hover:bg-[#d67d20]"
            >
              Desk
            </Link>
          </nav>
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 p-4 sm:p-6">{children}</main>

      <footer className="border-t border-[#E2DBD0] bg-white/60 px-4 py-3 text-center text-[11px] text-slate-500 dark:border-slate-800 dark:bg-slate-900/50">
        MAPS Empty Yard Pro · Gandhidham, Kandla &amp; Mundra · All times shown in IST (Asia/Kolkata)
      </footer>
    </div>
  );
}
