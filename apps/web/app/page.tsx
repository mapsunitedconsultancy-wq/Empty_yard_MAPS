'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowRight, KeyRound, LayoutDashboard, LogIn, Search, UserPlus } from 'lucide-react';
import { useDepotSession } from '@/components/providers';
import { isSurveyorOnlyRole } from '@/lib/domain/roles';

export default function HomePage() {
  const router = useRouter();
  const { loading, userEmail, activeMembership } = useDepotSession();
  const homeHref = isSurveyorOnlyRole(activeMembership?.role) ? '/surveyor' : '/dashboard';

  useEffect(() => {
    if (!loading && userEmail) {
      router.replace(homeHref);
    }
  }, [loading, userEmail, homeHref, router]);

  return (
    <main className="flex min-h-screen items-center justify-center bg-[var(--bg-canvas)] p-4">
      <div className="w-full max-w-2xl rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-8 shadow-sm">
        <div className="mb-6 flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#0A1628] text-sm font-bold text-[#E88B2A]">
            EY
          </div>
          <div>
            <h1 className="font-display text-3xl font-bold text-[#0A1628]">
              MAPS Empty Yard Pro
            </h1>
            <p className="text-sm text-[var(--text-secondary)]">
              Empty Container Depot Management · Gandhidham, Kandla &amp; Mundra
            </p>
          </div>
        </div>

        <p className="mb-6 text-sm leading-relaxed text-[var(--text-secondary)]">
          Offline-ready gate, condition survey, data-driven yard mapping, M&amp;R, release orders, GST billing, and live Realtime operations backed by Postgres.
        </p>

        <div className="flex flex-wrap gap-3">
          <Link
            href={userEmail ? '/dashboard' : '/login'}
            className="inline-flex h-11 items-center gap-2 rounded-xl bg-[#E88B2A] px-5 text-sm font-semibold text-[#0A1628] hover:opacity-95"
          >
            {userEmail ? (
              <>
                <LayoutDashboard className="h-4 w-4" /> Open Dashboard <ArrowRight className="h-4 w-4" />
              </>
            ) : (
              <>
                <LogIn className="h-4 w-4" /> Sign in to Depot Desk
              </>
            )}
          </Link>

          {!userEmail && (
            <Link
              href="/register"
              className="inline-flex h-11 items-center gap-2 rounded-xl border border-[#0A1628] bg-[#0A1628] px-5 text-sm font-semibold text-white hover:opacity-95"
            >
              <UserPlus className="h-4 w-4 text-[#E88B2A]" /> Register New Yard
            </Link>
          )}

          <Link
            href="/device"
            className="inline-flex h-11 items-center gap-2 rounded-xl border border-[var(--border-hairline)] bg-white px-5 text-sm font-medium text-[#0A1628] hover:border-[#0A1628]"
          >
            <KeyRound className="h-4 w-4" /> Shared Device PIN Unlock
          </Link>

          <Link
            href="/track"
            className="inline-flex h-11 items-center gap-2 rounded-xl border border-[var(--border-hairline)] bg-white px-5 text-sm font-medium text-[#0A1628] hover:border-[#E88B2A]"
          >
            <Search className="h-4 w-4 text-[#E88B2A]" /> Track Container
          </Link>
        </div>
      </div>
    </main>
  );
}
