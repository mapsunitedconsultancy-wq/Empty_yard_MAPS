'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useQueryClient } from '@tanstack/react-query';
import { Lock, Mail, ShieldCheck } from 'lucide-react';
import { normalizeLoginIdToEmail } from '@/lib/domain/auth';
import { getSupabaseBrowserClient, isSupabaseConfigured } from '@/lib/supabase/client';

export default function LoginPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const configured = isSupabaseConfigured();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [mfaFactorId, setMfaFactorId] = useState<string | null>(null);
  const [mfaCode, setMfaCode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function handlePasswordSignIn(e: FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    if (!configured) {
      setErrorMsg('Supabase keys are missing. Copy apps/web/.env.local.example to apps/web/.env.local first.');
      return;
    }

    const authEmail = normalizeLoginIdToEmail(email);
    if (!authEmail) {
      setErrorMsg('Enter your User ID or email address.');
      return;
    }

    setSubmitting(true);
    try {
      const supabase = getSupabaseBrowserClient();
      const { error } = await supabase.auth.signInWithPassword({ email: authEmail, password });
      if (error) {
        setErrorMsg(error.message || 'Sign-in failed. Please check your User ID and password.');
        return;
      }

      // Check if the user has TOTP MFA enrolled and needs step-up verification.
      const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
      if (aal?.nextLevel === 'aal2' && aal.currentLevel !== 'aal2') {
        const { data: factors } = await supabase.auth.mfa.listFactors();
        const totp = factors?.totp?.[0];
        if (totp) {
          setMfaFactorId(totp.id);
          return;
        }
      }

      // Redirect based on the signed-in user's primary active role.
      const { data: userRes } = await supabase.auth.getUser();
      let dest = '/dashboard';
      if (userRes.user) {
        const { data: mems } = await supabase
          .from('memberships')
          .select('role')
          .eq('user_id', userRes.user.id)
          .eq('active', true);
        const roles = (mems ?? []).map((m) => String((m as { role?: string }).role ?? ''));
        if (roles.includes('surveyor') && !roles.includes('super_admin') && !roles.includes('depot_manager')) {
          dest = '/surveyor';
        } else if (roles.includes('handler') && !roles.includes('super_admin') && !roles.includes('depot_manager')) {
          dest = '/handler';
        }
      }

      await queryClient.refetchQueries({ queryKey: ['session-memberships'] });
      router.push(dest);
      router.refresh();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleMfaVerify(e: FormEvent) {
    e.preventDefault();
    if (!mfaFactorId) return;
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const supabase = getSupabaseBrowserClient();
      const { data: challenge, error: chErr } = await supabase.auth.mfa.challenge({
        factorId: mfaFactorId,
      });
      if (chErr || !challenge) {
        setErrorMsg('Could not start verification challenge. Please try again.');
        return;
      }
      const { error: verErr } = await supabase.auth.mfa.verify({
        factorId: mfaFactorId,
        challengeId: challenge.id,
        code: mfaCode.trim(),
      });
      if (verErr) {
        setErrorMsg('That 6-digit code did not match. Please try again.');
        return;
      }
      // Redirect based on the signed-in user's primary active role.
      const { data: userRes } = await supabase.auth.getUser();
      let dest = '/dashboard';
      if (userRes.user) {
        const { data: mems } = await supabase
          .from('memberships')
          .select('role')
          .eq('user_id', userRes.user.id)
          .eq('active', true);
        const roles = (mems ?? []).map((m) => String((m as { role?: string }).role ?? ''));
        if (roles.includes('surveyor') && !roles.includes('super_admin') && !roles.includes('depot_manager')) {
          dest = '/surveyor';
        } else if (roles.includes('handler') && !roles.includes('super_admin') && !roles.includes('depot_manager')) {
          dest = '/handler';
        }
      }

      await queryClient.refetchQueries({ queryKey: ['session-memberships'] });
      router.push(dest);
      router.refresh();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-[var(--bg-canvas)] p-4">
      <div className="w-full max-w-md rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 shadow-sm sm:p-8">
        <div className="mb-6">
          <div className="mb-3 inline-flex h-10 w-10 items-center justify-center rounded-xl bg-[#0A1628] text-sm font-semibold text-[#E88B2A]">
            EY
          </div>
          <h1 className="font-display text-2xl font-semibold text-[#0A1628]">
            MAPS Empty Yard Pro
          </h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            {mfaFactorId
              ? 'Enter the 6-digit code from your authenticator app.'
              : 'Sign in with your depot account to open the desk or yard console.'}
          </p>
        </div>

        {!configured && (
          <div className="mb-4 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
            Configure <code className="font-mono-code">apps/web/.env.local</code> with your hosted Supabase URL and anon key to enable live sign-in.
          </div>
        )}

        {errorMsg && (
          <div className="mb-4 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">
            {errorMsg}
          </div>
        )}

        {!mfaFactorId ? (
          <form onSubmit={handlePasswordSignIn} className="space-y-4">
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-[var(--text-secondary)]">User ID or Email</span>
              <div className="relative">
                <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  required
                  autoComplete="username"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="dinesh or manager@mapsecydemo.in"
                  className="h-11 w-full rounded-xl border border-[var(--border-hairline)] bg-white pl-10 pr-3 text-sm outline-none focus:border-[#0A1628]"
                />
              </div>
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-[var(--text-secondary)]">Password</span>
              <div className="relative">
                <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="password"
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter password"
                  className="h-11 w-full rounded-xl border border-[var(--border-hairline)] bg-white pl-10 pr-3 text-sm outline-none focus:border-[#0A1628]"
                />
              </div>
            </label>

            <button
              type="submit"
              disabled={submitting}
              className="h-11 w-full rounded-xl bg-[#E88B2A] text-sm font-semibold text-white transition hover:bg-[#d67c1f] disabled:opacity-60"
            >
              {submitting ? 'Signing in...' : 'Sign in'}
            </button>
          </form>
        ) : (
          <form onSubmit={handleMfaVerify} className="space-y-4">
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-[var(--text-secondary)]">Authenticator code</span>
              <div className="relative">
                <ShieldCheck className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  required
                  value={mfaCode}
                  onChange={(e) => setMfaCode(e.target.value.replace(/\D/g, ''))}
                  placeholder="123456"
                  className="font-mono-code h-11 w-full rounded-xl border border-[var(--border-hairline)] bg-white pl-10 pr-3 text-base tracking-[0.25em] outline-none focus:border-[#0A1628]"
                />
              </div>
            </label>

            <button
              type="submit"
              disabled={submitting || mfaCode.length !== 6}
              className="h-11 w-full rounded-xl bg-[#E88B2A] text-sm font-semibold text-white transition hover:bg-[#d67c1f] disabled:opacity-60"
            >
              {submitting ? 'Verifying...' : 'Verify code'}
            </button>
          </form>
        )}

        <div className="mt-6 flex items-center justify-between border-t border-[var(--border-hairline)] pt-4 text-xs text-[var(--text-secondary)]">
          <Link href="/device" className="hover:text-[#0A1628] hover:underline">
            Shared yard phone PIN unlock
          </Link>
          <Link href="/" className="hover:text-[#0A1628] hover:underline">
            Back to home
          </Link>
        </div>
      </div>
    </main>
  );
}
