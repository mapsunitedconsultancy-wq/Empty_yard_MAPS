'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Mail,
  RotateCcw,
  ShieldCheck,
} from 'lucide-react';
import { OtpInput } from '@/components/auth/otp-input';
import {
  evaluatePasswordStrength,
  normalizeLoginIdToEmail,
  validateEmail,
  validateOtpToken,
} from '@/lib/domain/auth';
import { isSurveyorOnlyMemberships } from '@/lib/domain/roles';
import { getSupabaseBrowserClient, isSupabaseConfigured } from '@/lib/supabase/client';
import { logActivityImmediate } from '@/lib/sync/activity-log';

const RECOVERY_FLAG_KEY = 'eyp_password_recovery';

export default function LoginPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const configured = isSupabaseConfigured();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [mfaFactorId, setMfaFactorId] = useState<string | null>(null);
  const [mfaCode, setMfaCode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Forgot Password 3-step OTP modal (via Supabase Auth + Resend Custom SMTP)
  const [showForgotModal, setShowForgotModal] = useState(false);
  const [resetStep, setResetStep] = useState<'EMAIL' | 'OTP' | 'PASSWORD' | 'SUCCESS'>('EMAIL');
  const [forgotEmail, setForgotEmail] = useState('');
  const [resetOtp, setResetOtp] = useState('');
  const [resetCountdown, setResetCountdown] = useState(60);
  const [canResendReset, setCanResendReset] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmNewPassword, setShowConfirmNewPassword] = useState(false);
  const [resetLoading, setResetLoading] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);

  const resetPwCheck = evaluatePasswordStrength(newPassword, confirmNewPassword);

  // Detect active recovery link or persisted recovery state
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const flagged = window.sessionStorage.getItem(RECOVERY_FLAG_KEY) === '1';
      if (flagged || window.location.hash.includes('type=recovery')) {
        setShowForgotModal(true);
        setResetStep('PASSWORD');
      }
    } catch {
      // ignore storage errors
    }
    if (!configured) return;
    const supabase = getSupabaseBrowserClient();
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'PASSWORD_RECOVERY') {
        try {
          window.sessionStorage.setItem(RECOVERY_FLAG_KEY, '1');
        } catch {
          // ignore
        }
        setShowForgotModal(true);
        setResetStep('PASSWORD');
        setResetError(null);
      }
    });
    return () => subscription.unsubscribe();
  }, [configured]);

  // 60s resend cooldown timer inside Forgot Password OTP step
  useEffect(() => {
    if (!showForgotModal || resetStep !== 'OTP' || resetCountdown <= 0) return;
    const timer = window.setInterval(() => {
      setResetCountdown((prev) => {
        if (prev <= 1) {
          setCanResendReset(true);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [showForgotModal, resetStep, resetCountdown]);

  async function redirectAfterLogin() {
    const supabase = getSupabaseBrowserClient();
    const { data: userRes } = await supabase.auth.getUser();
    let dest = '/dashboard';
    if (userRes.user) {
      const { data: mems } = await supabase
        .from('memberships')
        .select('role, depot_id')
        .eq('user_id', userRes.user.id)
        .eq('active', true);
      const memRows = (mems ?? []) as Array<{ role?: string; depot_id?: string | null }>;
      const roles = memRows.map((m) => String(m.role ?? ''));
      const firstDepotId = memRows.find((m) => Boolean(m.depot_id))?.depot_id ?? null;
      const isSurveyor = isSurveyorOnlyMemberships(roles);
      const isHandlerOnly =
        roles.includes('handler') &&
        !roles.includes('super_admin') &&
        !roles.includes('company_admin') &&
        !roles.includes('depot_manager');

      if (firstDepotId) {
        const surface = isSurveyor ? 'surveyor' : isHandlerOnly ? 'handler' : 'desk';
        void logActivityImmediate(supabase, firstDepotId, {
          surface,
          action: 'auth.login',
          severity: 'info',
          summary: isSurveyor
            ? 'Surveyor signed in'
            : isHandlerOnly
              ? 'Handler signed in'
              : 'Desk user signed in',
          detail: { method: 'password', role: roles[0] ?? 'operator' },
        });
      }

      if (roles.length === 0) {
        dest = '/register?step=profile';
      } else if (isSurveyor) {
        dest = '/surveyor';
      } else if (isHandlerOnly) {
        dest = '/handler';
      }
    }
    await queryClient.refetchQueries({ queryKey: ['session-memberships'] });
    router.push(dest);
    router.refresh();
  }

  async function handlePasswordSignIn(e: FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    if (!configured) {
      setErrorMsg(
        'Supabase keys are missing. Configure apps/web/.env.local before signing in.'
      );
      return;
    }

    const authEmail = normalizeLoginIdToEmail(email);
    if (!authEmail) {
      setErrorMsg('Enter your registered email address or staff User ID.');
      return;
    }

    setSubmitting(true);
    try {
      const supabase = getSupabaseBrowserClient();
      const { error } = await supabase.auth.signInWithPassword({ email: authEmail, password });
      if (error) {
        setErrorMsg(error.message || 'Sign-in failed. Please check your credentials.');
        return;
      }

      const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
      if (aal?.nextLevel === 'aal2' && aal.currentLevel !== 'aal2') {
        const { data: factors } = await supabase.auth.mfa.listFactors();
        const totp = factors?.totp?.[0];
        if (totp) {
          setMfaFactorId(totp.id);
          return;
        }
      }

      await redirectAfterLogin();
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
      await redirectAfterLogin();
    } finally {
      setSubmitting(false);
    }
  }

  function openForgotModal() {
    setShowForgotModal(true);
    setResetStep('EMAIL');
    setResetError(null);
    setForgotEmail(email.includes('@') ? email : '');
    setResetOtp('');
    setNewPassword('');
    setConfirmNewPassword('');
  }

  function closeForgotModal() {
    setShowForgotModal(false);
    setResetStep('EMAIL');
    setResetError(null);
    setResetOtp('');
    setNewPassword('');
    setConfirmNewPassword('');
    try {
      window.sessionStorage.removeItem(RECOVERY_FLAG_KEY);
    } catch {
      // ignore
    }
  }

  async function handleSendResetOtp(e?: FormEvent) {
    e?.preventDefault();
    setResetError(null);
    if (!configured) {
      setResetError('Supabase is not configured in this environment.');
      return;
    }
    const cleanEmail = forgotEmail.trim().toLowerCase();
    const check = validateEmail(cleanEmail);
    if (!check.isValid) {
      setResetError(check.message);
      return;
    }

    setResetLoading(true);
    try {
      const supabase = getSupabaseBrowserClient();
      const { error } = await supabase.auth.resetPasswordForEmail(cleanEmail, {
        redirectTo: `${window.location.origin}/login`,
      });
      if (error) {
        setResetError(error.message || 'Could not send reset code.');
        return;
      }
      setForgotEmail(cleanEmail);
      setResetStep('OTP');
      setResetOtp('');
      setResetCountdown(60);
      setCanResendReset(false);
    } finally {
      setResetLoading(false);
    }
  }

  async function handleVerifyResetOtp(e: FormEvent) {
    e.preventDefault();
    setResetError(null);
    const check = validateOtpToken(resetOtp);
    if (!check.valid) {
      setResetError(check.message);
      return;
    }

    setResetLoading(true);
    try {
      const supabase = getSupabaseBrowserClient();
      let res = await supabase.auth.verifyOtp({
        email: forgotEmail.trim().toLowerCase(),
        token: check.token,
        type: 'recovery',
      });
      if (res.error) {
        const fallback = await supabase.auth.verifyOtp({
          email: forgotEmail.trim().toLowerCase(),
          token: check.token,
          type: 'email',
        });
        if (!fallback.error) res = fallback;
      }
      if (res.error) {
        setResetError(res.error.message || 'Invalid or expired code.');
        return;
      }
      try {
        window.sessionStorage.setItem(RECOVERY_FLAG_KEY, '1');
      } catch {
        // ignore
      }
      setResetStep('PASSWORD');
    } finally {
      setResetLoading(false);
    }
  }

  async function handleUpdateResetPassword(e: FormEvent) {
    e.preventDefault();
    setResetError(null);
    if (!resetPwCheck.valid) {
      setResetError('Please satisfy all password requirements before continuing.');
      return;
    }
    setResetLoading(true);
    try {
      const supabase = getSupabaseBrowserClient();
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) {
        setResetError(error.message || 'Could not update password.');
        return;
      }
      try {
        window.sessionStorage.removeItem(RECOVERY_FLAG_KEY);
      } catch {
        // ignore
      }
      setResetStep('SUCCESS');
    } finally {
      setResetLoading(false);
    }
  }

  return (
    <div className="relative flex min-h-screen flex-col justify-between overflow-hidden bg-[#070E1A] text-[#F4EFE6] selection:bg-[#E88B2A]/30">
      {/* Ambient glows */}
      <div className="pointer-events-none absolute -left-40 -top-40 h-96 w-96 rounded-full bg-[#E88B2A]/10 blur-3xl" />
      <div className="pointer-events-none absolute -right-40 top-1/3 h-96 w-96 rounded-full bg-sky-600/10 blur-3xl" />
      <div className="pointer-events-none absolute -bottom-40 left-1/3 h-96 w-96 rounded-full bg-[#16263F]/60 blur-3xl" />

      {/* Header */}
      <header className="relative z-10 flex items-center justify-between border-b border-[#15233C]/80 bg-[#0A1628]/80 px-5 py-4 backdrop-blur-md sm:px-6">
        <Link href="/" className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-tr from-[#E88B2A] to-[#FFB356] text-xs font-black text-slate-950 shadow-md shadow-[#E88B2A]/20">
            EY
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="font-display text-base font-bold tracking-tight text-[#F4EFE6]">
                MAPS Empty Yard Pro
              </span>
              <span className="font-mono-code hidden rounded border border-[#E88B2A]/30 bg-[#E88B2A]/15 px-1.5 py-0.5 text-[10px] font-bold text-[#E88B2A] sm:inline">
                SAAS CLOUD
              </span>
            </div>
            <p className="text-[11px] text-[#A8A299]">
              Empty Container Depot &amp; MTR Operations OS
            </p>
          </div>
        </Link>

        <Link
          href="/register"
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#E88B2A]/30 bg-[#E88B2A]/10 px-3.5 py-1.5 text-xs font-semibold text-[#E88B2A] transition hover:bg-[#E88B2A]/20 hover:text-[#FFB356]"
        >
          <span>Register Yard</span>
          <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      </header>

      {/* Centered Card */}
      <main className="relative z-10 flex flex-1 items-center justify-center p-4 sm:p-6">
        <div className="w-full max-w-md rounded-2xl border border-[#1E3355] bg-[#0D1A2E]/90 p-6 shadow-2xl backdrop-blur-xl sm:p-8">
          <div className="mb-6 text-center">
            <div className="mb-3 inline-flex h-12 w-12 items-center justify-center rounded-2xl border border-[#253D64] bg-[#16263F] text-[#E88B2A] shadow-inner">
              <KeyRound className="h-6 w-6" />
            </div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-[#F4EFE6]">
              {mfaFactorId ? 'Two-Factor Verification' : 'Sign In'}
            </h1>
            <p className="mt-1.5 text-xs text-[#A8A299]">
              {mfaFactorId
                ? 'Enter the 6-digit code from your authenticator app.'
                : 'Sign in with your Super Admin email or staff User ID'}
            </p>
          </div>

          {!configured && (
            <div className="mb-4 rounded-xl border border-amber-500/40 bg-amber-950/50 p-3 text-xs text-amber-200">
              Configure <code className="font-mono-code">apps/web/.env.local</code> with your hosted Supabase URL and anon key to enable live sign-in.
            </div>
          )}

          {errorMsg && (
            <div className="mb-5 flex items-start gap-2.5 rounded-xl border border-red-800/80 bg-red-950/50 p-3.5 text-xs text-red-200">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
              <div className="flex-1">
                <span className="block font-semibold">Authentication Error</span>
                <span className="text-red-300/90">{errorMsg}</span>
              </div>
            </div>
          )}

          {!mfaFactorId ? (
            <form onSubmit={handlePasswordSignIn} className="space-y-4">
              <div>
                <label className="mb-1.5 block text-xs font-medium text-[#C5BFA9]">
                  Email Address or Staff User ID
                </label>
                <div className="relative">
                  <Mail className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6E6A64]" />
                  <input
                    type="text"
                    required
                    autoComplete="username"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="admin@youryard.in or staff1"
                    className="h-11 w-full rounded-xl border border-[#21375B] bg-[#081220] pl-10 pr-3 text-xs text-[#F4EFE6] placeholder-[#556379] outline-none transition-colors focus:border-[#E88B2A]"
                  />
                </div>
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label className="text-xs font-medium text-[#C5BFA9]">Password</label>
                  <button
                    type="button"
                    onClick={openForgotModal}
                    className="text-[11px] font-medium text-[#E88B2A] transition-colors hover:text-[#FFB356] hover:underline"
                  >
                    Forgot password?
                  </button>
                </div>
                <div className="relative">
                  <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6E6A64]" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter password"
                    className="h-11 w-full rounded-xl border border-[#21375B] bg-[#081220] pl-10 pr-10 text-xs text-[#F4EFE6] placeholder-[#556379] outline-none transition-colors focus:border-[#E88B2A]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-[#6E6A64] hover:text-[#A8A299]"
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-end text-[11px] text-[#6E6A64]">
                <span className="inline-flex items-center gap-1">
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
                  Secured by Supabase Auth
                </span>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#E88B2A] to-[#D47B1C] text-xs font-bold text-slate-950 shadow-lg shadow-[#E88B2A]/20 transition hover:from-[#FF9A3C] hover:to-[#E88B2A] disabled:opacity-60"
              >
                {submitting ? (
                  <>
                    <div className="h-4 w-4 animate-spin rounded-full border-2 border-slate-950 border-t-transparent" />
                    <span>Signing in…</span>
                  </>
                ) : (
                  <>
                    <span>Sign In to Workspace</span>
                    <ArrowRight className="h-4 w-4" />
                  </>
                )}
              </button>
            </form>
          ) : (
            <form onSubmit={handleMfaVerify} className="space-y-4">
              <div>
                <label className="mb-2 block text-center text-xs font-medium text-[#C5BFA9]">
                  Authenticator Code
                </label>
                <OtpInput value={mfaCode} onChange={setMfaCode} length={6} />
              </div>

              <button
                type="submit"
                disabled={submitting || mfaCode.length !== 6}
                className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#E88B2A] to-[#D47B1C] text-xs font-bold text-slate-950 transition hover:from-[#FF9A3C] hover:to-[#E88B2A] disabled:opacity-60"
              >
                {submitting ? 'Verifying…' : 'Verify Code'}
              </button>
            </form>
          )}

          <div className="mt-6 text-center text-xs text-[#A8A299]">
            <span>New empty yard? </span>
            <Link
              href="/register"
              className="font-bold text-[#E88B2A] hover:text-[#FFB356] hover:underline"
            >
              Register Super Admin
            </Link>
          </div>

          <div className="mt-5 flex items-center justify-between border-t border-[#1C2F4D] pt-4 text-[11px] text-[#A8A299]">
            <Link href="/device" className="hover:text-[#E88B2A] hover:underline">
              Shared yard phone PIN unlock
            </Link>
            <Link href="/" className="hover:text-[#E88B2A] hover:underline">
              Back to home
            </Link>
          </div>
        </div>
      </main>

      {/* Forgot Password 3-step OTP Modal */}
      {showForgotModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-md"
          role="dialog"
          aria-modal="true"
          aria-labelledby="forgot-pw-title"
        >
          <div className="relative w-full max-w-lg rounded-3xl border border-[#1E3355] bg-[#0C1729] p-6 shadow-2xl sm:p-8">
            <div className="mb-4 flex items-center justify-between border-b border-[#1E3355]/80 pb-4">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-[#E88B2A]/30 bg-[#E88B2A]/15 text-[#E88B2A]">
                  <KeyRound className="h-5 w-5" />
                </div>
                <div>
                  <h2 id="forgot-pw-title" className="font-display text-base font-bold text-[#F4EFE6]">
                    {resetStep === 'EMAIL' && 'Reset Account Password'}
                    {resetStep === 'OTP' && 'Enter Verification Code'}
                    {resetStep === 'PASSWORD' && 'Create New Password'}
                    {resetStep === 'SUCCESS' && 'Password Updated'}
                  </h2>
                  <p className="text-[11px] text-[#A8A299]">
                    {resetStep === 'EMAIL' && 'Step 1 of 3 · Verify registered email'}
                    {resetStep === 'OTP' && 'Step 2 of 3 · Enter email OTP code'}
                    {resetStep === 'PASSWORD' && 'Step 3 of 3 · Set new password'}
                    {resetStep === 'SUCCESS' && 'Your credentials are now active'}
                  </p>
                </div>
              </div>
              {resetStep !== 'SUCCESS' && (
                <button
                  type="button"
                  onClick={closeForgotModal}
                  aria-label="Close password reset"
                  className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#16263F] text-xs text-[#A8A299] hover:bg-[#1D3251] hover:text-[#F4EFE6]"
                >
                  ✕
                </button>
              )}
            </div>

            {resetStep !== 'SUCCESS' && (
              <div className="mb-6 flex items-center justify-center gap-2">
                <span
                  className={`h-1.5 rounded-full transition-all ${
                    resetStep === 'EMAIL' ? 'w-8 bg-[#E88B2A]' : 'w-4 bg-emerald-500'
                  }`}
                />
                <span
                  className={`h-1.5 rounded-full transition-all ${
                    resetStep === 'OTP'
                      ? 'w-8 bg-[#E88B2A]'
                      : resetStep === 'PASSWORD'
                        ? 'w-4 bg-emerald-500'
                        : 'w-4 bg-[#1E3555]'
                  }`}
                />
                <span
                  className={`h-1.5 rounded-full transition-all ${
                    resetStep === 'PASSWORD' ? 'w-8 bg-[#E88B2A]' : 'w-4 bg-[#1E3555]'
                  }`}
                />
              </div>
            )}

            {resetError && (
              <div className="mb-4 flex items-start gap-2 rounded-xl border border-red-800 bg-red-950/60 p-3 text-xs text-red-200">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
                <span>{resetError}</span>
              </div>
            )}

            {resetStep === 'EMAIL' && (
              <form onSubmit={handleSendResetOtp} className="space-y-4">
                <p className="text-xs text-[#A8A299]">
                  Enter your registered Super Admin email to receive a 6-digit OTP code via Resend SMTP.
                </p>
                <div className="relative">
                  <Mail className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6E6A64]" />
                  <input
                    type="email"
                    required
                    value={forgotEmail}
                    onChange={(e) => setForgotEmail(e.target.value)}
                    placeholder="admin@youryard.in"
                    className="h-11 w-full rounded-xl border border-[#21375B] bg-[#081220] pl-10 pr-3 text-xs text-[#F4EFE6] placeholder-[#556379] outline-none focus:border-[#E88B2A]"
                  />
                </div>
                <div className="flex items-center justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={closeForgotModal}
                    className="h-10 rounded-xl px-4 text-xs text-[#A8A299] hover:bg-[#16263F]"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={resetLoading}
                    className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#E88B2A] to-[#D47B1C] px-5 text-xs font-bold text-slate-950 disabled:opacity-50"
                  >
                    {resetLoading ? 'Sending…' : 'Send Reset Code'}
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </form>
            )}

            {resetStep === 'OTP' && (
              <form onSubmit={handleVerifyResetOtp} className="space-y-5">
                <div className="text-center text-xs">
                  <p className="text-[#A8A299]">Verification code sent to</p>
                  <p className="font-mono-code mt-0.5 font-bold text-amber-400">{forgotEmail}</p>
                </div>
                <OtpInput value={resetOtp} onChange={setResetOtp} length={6} />
                <div className="flex items-center justify-between px-1 text-[11px] text-[#A8A299]">
                  <button
                    type="button"
                    onClick={() => setResetStep('EMAIL')}
                    className="inline-flex items-center gap-1 hover:text-[#E88B2A]"
                  >
                    <ArrowLeft className="h-3 w-3" /> Change email
                  </button>
                  {resetCountdown > 0 ? (
                    <span className="font-mono-code">
                      Resend in <strong className="text-[#E88B2A]">{resetCountdown}s</strong>
                    </span>
                  ) : (
                    <button
                      type="button"
                      disabled={resetLoading || !canResendReset}
                      onClick={() => void handleSendResetOtp()}
                      className="inline-flex items-center gap-1 font-bold text-[#E88B2A] hover:underline disabled:opacity-50"
                    >
                      <RotateCcw className="h-3 w-3" /> Resend Code
                    </button>
                  )}
                </div>
                <button
                  type="submit"
                  disabled={resetLoading || (resetOtp.length !== 6 && resetOtp.length !== 8)}
                  className="flex h-11 w-full items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-[#E88B2A] to-[#D47B1C] text-xs font-bold text-slate-950 disabled:opacity-50"
                >
                  {resetLoading ? 'Verifying…' : 'Verify & Continue'}
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </form>
            )}

            {resetStep === 'PASSWORD' && (
              <form onSubmit={handleUpdateResetPassword} className="space-y-4">
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-[#C5BFA9]">
                    New Password
                  </label>
                  <div className="relative">
                    <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6E6A64]" />
                    <input
                      type={showNewPassword ? 'text' : 'password'}
                      required
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="Strong password (8+ chars)"
                      className="h-11 w-full rounded-xl border border-[#21375B] bg-[#081220] pl-10 pr-10 text-xs text-[#F4EFE6] placeholder-[#556379] outline-none focus:border-[#E88B2A]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowNewPassword((v) => !v)}
                      aria-label="Toggle password visibility"
                      className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-[#6E6A64]"
                    >
                      {showNewPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-[#C5BFA9]">
                    Confirm New Password
                  </label>
                  <div className="relative">
                    <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6E6A64]" />
                    <input
                      type={showConfirmNewPassword ? 'text' : 'password'}
                      required
                      value={confirmNewPassword}
                      onChange={(e) => setConfirmNewPassword(e.target.value)}
                      placeholder="Retype password"
                      className="h-11 w-full rounded-xl border border-[#21375B] bg-[#081220] pl-10 pr-10 text-xs text-[#F4EFE6] placeholder-[#556379] outline-none focus:border-[#E88B2A]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowConfirmNewPassword((v) => !v)}
                      aria-label="Toggle confirm password visibility"
                      className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-[#6E6A64]"
                    >
                      {showConfirmNewPassword ? (
                        <EyeOff className="h-4 w-4" />
                      ) : (
                        <Eye className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 rounded-xl border border-[#16263F] bg-[#081220] p-3 text-[11px]">
                  {resetPwCheck.criteria.map((c) => (
                    <div key={c.label} className="flex items-center gap-1.5">
                      <span
                        className={`flex h-4 w-4 items-center justify-center rounded-full ${
                          c.met ? 'bg-emerald-500/20 text-emerald-400' : 'bg-slate-800 text-slate-500'
                        }`}
                      >
                        <Check className="h-2.5 w-2.5" />
                      </span>
                      <span className={c.met ? 'text-[#F4EFE6]' : 'text-[#6E6A64]'}>{c.label}</span>
                    </div>
                  ))}
                </div>

                <button
                  type="submit"
                  disabled={resetLoading || !resetPwCheck.valid}
                  className="flex h-11 w-full items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-[#E88B2A] to-[#D47B1C] text-xs font-bold text-slate-950 disabled:opacity-50"
                >
                  {resetLoading ? 'Updating Password…' : 'Update Password'}
                </button>
              </form>
            )}

            {resetStep === 'SUCCESS' && (
              <div className="space-y-4 py-3 text-center">
                <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-emerald-700/60 bg-emerald-950/60 text-emerald-400">
                  <CheckCircle2 className="h-8 w-8" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-[#F4EFE6]">Password Changed</h3>
                  <p className="mt-1 text-xs text-[#A8A299]">
                    Your password has been updated. Click below to open your workspace.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    closeForgotModal();
                    await redirectAfterLogin();
                  }}
                  className="flex h-11 w-full items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-[#E88B2A] to-[#D47B1C] text-xs font-bold text-slate-950"
                >
                  <span>Continue to Workspace</span>
                  <ArrowRight className="h-4 w-4" />
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      <footer className="relative z-10 border-t border-[#15233C]/80 px-6 py-4 text-center text-xs text-[#6E6A64]">
        © 2026 MAPS Empty Yard Pro · Multi-Tenant Depot Operations Cloud
      </footer>
    </div>
  );
}
