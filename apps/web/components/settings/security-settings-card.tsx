'use client';

import { useEffect, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Eye,
  EyeOff,
  Info,
  KeyRound,
  Lock,
  Mail,
  RotateCcw,
  ShieldCheck,
} from 'lucide-react';
import { OtpInput } from '@/components/auth/otp-input';
import { useDepotSession } from '@/components/providers';
import {
  evaluatePasswordStrength,
  isSyntheticStaffEmail,
  validateOtpToken,
} from '@/lib/domain/auth';
import { getSupabaseBrowserClient } from '@/lib/supabase/client';

type SecurityStep = 'IDLE' | 'OTP' | 'PASSWORD' | 'SUCCESS';

export function SecuritySettingsCard({
  onSaved,
}: {
  onSaved?: (message: string) => void;
}) {
  const { userEmail, configured } = useDepotSession();
  const cleanEmail = (userEmail ?? '').trim().toLowerCase();
  const isStaffSynthetic = isSyntheticStaffEmail(cleanEmail);

  const [step, setStep] = useState<SecurityStep>('IDLE');
  const [otpCode, setOtpCode] = useState('');
  const [countdown, setCountdown] = useState(60);
  const [canResend, setCanResend] = useState(false);

  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const pwCheck = evaluatePasswordStrength(newPassword, confirmPassword);

  // If user arrives via a Supabase recovery link landing on /settings?tab=security, jump straight to PASSWORD.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (window.location.hash.includes('type=recovery')) {
      setStep('PASSWORD');
      setErrorMsg(null);
    }
    if (!configured) return;
    const supabase = getSupabaseBrowserClient();
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'PASSWORD_RECOVERY') {
        setStep('PASSWORD');
        setErrorMsg(null);
      }
    });
    return () => subscription.unsubscribe();
  }, [configured]);

  // 60-second resend cooldown during OTP verification.
  useEffect(() => {
    if (step !== 'OTP' || countdown <= 0) return;
    const timer = window.setInterval(() => {
      setCountdown((prev) => {
        if (prev <= 1) {
          setCanResend(true);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [step, countdown]);

  function resetToIdle() {
    setStep('IDLE');
    setOtpCode('');
    setNewPassword('');
    setConfirmPassword('');
    setErrorMsg(null);
    setCountdown(60);
    setCanResend(false);
  }

  async function handleSendOtp() {
    setErrorMsg(null);
    if (!configured) {
      setErrorMsg('Supabase is not configured in this environment.');
      return;
    }
    if (!cleanEmail || isStaffSynthetic) {
      setErrorMsg('This account does not have a real email inbox to receive OTP codes.');
      return;
    }

    setLoading(true);
    try {
      const supabase = getSupabaseBrowserClient();
      const { error } = await supabase.auth.resetPasswordForEmail(cleanEmail, {
        redirectTo: `${window.location.origin}/settings?tab=security`,
      });
      if (error) {
        setErrorMsg(error.message || 'Could not send password reset OTP.');
        return;
      }
      setOtpCode('');
      setCountdown(60);
      setCanResend(false);
      setStep('OTP');
    } finally {
      setLoading(false);
    }
  }

  async function handleVerifyOtp(e: FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    const check = validateOtpToken(otpCode);
    if (!check.valid) {
      setErrorMsg(check.message);
      return;
    }

    setLoading(true);
    try {
      const supabase = getSupabaseBrowserClient();
      let res = await supabase.auth.verifyOtp({
        email: cleanEmail,
        token: check.token,
        type: 'recovery',
      });
      if (res.error) {
        const fallback = await supabase.auth.verifyOtp({
          email: cleanEmail,
          token: check.token,
          type: 'email',
        });
        if (!fallback.error) res = fallback;
      }
      if (res.error) {
        setErrorMsg(res.error.message || 'Invalid or expired OTP code.');
        return;
      }
      setNewPassword('');
      setConfirmPassword('');
      setStep('PASSWORD');
    } finally {
      setLoading(false);
    }
  }

  async function handleUpdatePassword(e: FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    if (!pwCheck.valid) {
      setErrorMsg('Please meet all password requirements before saving.');
      return;
    }

    setLoading(true);
    try {
      const supabase = getSupabaseBrowserClient();
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) {
        setErrorMsg(error.message || 'Could not update password.');
        return;
      }
      setNewPassword('');
      setConfirmPassword('');
      setOtpCode('');
      onSaved?.('Password updated successfully.');
      setStep('SUCCESS');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="max-w-2xl space-y-4 rounded-xl border border-[#E2DBD0] bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4 dark:border-slate-800">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#E88B2A]/30 bg-[#E88B2A]/10 text-[#E88B2A]">
            <KeyRound className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-[#0A1628] dark:text-white">
              Password &amp; Email OTP Security
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Changing your password requires a one-time code (OTP) sent to your verified email via Resend.
            </p>
          </div>
        </div>
        <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300">
          <ShieldCheck className="h-3.5 w-3.5" />
          Secured by Supabase Auth &amp; Resend OTP
        </span>
      </div>

      {/* Step progress indicator during active flow */}
      {step !== 'IDLE' && step !== 'SUCCESS' && (
        <div className="flex items-center gap-2 text-[11px] font-semibold">
          <span
            className={
              step === 'OTP'
                ? 'rounded-full bg-[#E88B2A]/15 px-2.5 py-0.5 text-[#B45E08] dark:text-[#FFB356]'
                : 'rounded-full bg-emerald-50 px-2.5 py-0.5 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
            }
          >
            1. Verify Email OTP
          </span>
          <span className="text-slate-300 dark:text-slate-600">→</span>
          <span
            className={
              step === 'PASSWORD'
                ? 'rounded-full bg-[#E88B2A]/15 px-2.5 py-0.5 text-[#B45E08] dark:text-[#FFB356]'
                : 'rounded-full bg-slate-100 px-2.5 py-0.5 text-slate-500 dark:bg-slate-800 dark:text-slate-400'
            }
          >
            2. New Password &amp; Confirm
          </span>
        </div>
      )}

      {errorMsg && (
        <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800 dark:border-red-900/70 dark:bg-red-950/40 dark:text-red-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600 dark:text-red-400" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* IDLE */}
      {step === 'IDLE' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 dark:border-slate-700 dark:bg-slate-800/60">
            <div className="flex items-center gap-2.5 text-xs">
              <Mail className="h-4 w-4 text-slate-500" />
              <div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Signed-in Account</div>
                <div className="font-mono-code font-semibold text-[#0A1628] dark:text-white">
                  {cleanEmail || '—'}
                </div>
              </div>
            </div>
          </div>

          {isStaffSynthetic ? (
            <div className="flex items-start gap-2.5 rounded-xl border border-sky-200 bg-sky-50 p-3.5 text-xs text-sky-900 dark:border-sky-900/70 dark:bg-sky-950/40 dark:text-sky-200">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-sky-600 dark:text-sky-400" />
              <div>
                <div className="font-semibold">Local staff ID account</div>
                <p className="mt-0.5 text-sky-800/90 dark:text-sky-300/90">
                  Short staff User IDs do not have an email inbox to receive password reset OTP codes.
                  Ask a Super Admin to reset your password or 6-digit passkey from{' '}
                  <strong>Settings → Users &amp; Roles</strong>.
                </p>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-slate-600 dark:text-slate-300">
                Forgot your password or want to rotate it? We&apos;ll send a 6-digit reset OTP to{' '}
                <strong className="font-mono-code">{cleanEmail}</strong>.
              </p>
              <button
                type="button"
                disabled={loading || !configured || !cleanEmail}
                onClick={() => void handleSendOtp()}
                className="inline-flex h-10 items-center gap-2 rounded-lg bg-[#E88B2A] px-4 text-xs font-semibold text-[#0A1628] hover:opacity-95 disabled:opacity-50"
              >
                {loading ? 'Sending OTP…' : 'Send Password Reset OTP'}
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>
      )}

      {/* OTP */}
      {step === 'OTP' && (
        <form onSubmit={handleVerifyOtp} className="space-y-5">
          <div className="text-center text-xs">
            <p className="text-slate-600 dark:text-slate-300">Enter the verification code sent to</p>
            <p className="font-mono-code mt-0.5 font-bold text-[#0A1628] dark:text-[#FFB356]">
              {cleanEmail}
            </p>
          </div>

          <OtpInput
            value={otpCode}
            onChange={setOtpCode}
            length={6}
            variant="adaptive"
            disabled={loading}
          />

          <div className="flex items-center justify-between px-1 text-[11px] text-slate-500 dark:text-slate-400">
            <button
              type="button"
              onClick={resetToIdle}
              className="inline-flex items-center gap-1 hover:text-[#E88B2A]"
            >
              <ArrowLeft className="h-3 w-3" /> Back
            </button>
            {countdown > 0 ? (
              <span className="font-mono-code">
                Resend OTP in <strong className="text-[#E88B2A]">{countdown}s</strong>
              </span>
            ) : (
              <button
                type="button"
                disabled={loading || !canResend}
                onClick={() => void handleSendOtp()}
                className="inline-flex items-center gap-1 font-semibold text-[#E88B2A] hover:underline disabled:opacity-50"
              >
                <RotateCcw className="h-3 w-3" /> Resend OTP
              </button>
            )}
          </div>

          <button
            type="submit"
            disabled={loading || (otpCode.replace(/\D/g, '').length !== 6 && otpCode.replace(/\D/g, '').length !== 8)}
            className="flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-[#E88B2A] text-xs font-semibold text-[#0A1628] hover:opacity-95 disabled:opacity-50"
          >
            {loading ? 'Verifying…' : 'Verify OTP & Continue'}
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </form>
      )}

      {/* PASSWORD */}
      {step === 'PASSWORD' && (
        <form onSubmit={handleUpdatePassword} className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                New Password
              </label>
              <div className="relative">
                <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type={showNewPassword ? 'text' : 'password'}
                  required
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Minimum 8 characters"
                  className="h-10 w-full rounded-lg border border-[#E2DBD0] bg-white pl-9 pr-9 text-xs text-[#0A1628] outline-none focus:border-[#E88B2A] dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
                <button
                  type="button"
                  onClick={() => setShowNewPassword((v) => !v)}
                  aria-label={showNewPassword ? 'Hide new password' : 'Show new password'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                >
                  {showNewPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                Verify New Password
              </label>
              <div className="relative">
                <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type={showConfirmPassword ? 'text' : 'password'}
                  required
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Retype new password"
                  className="h-10 w-full rounded-lg border border-[#E2DBD0] bg-white pl-9 pr-9 text-xs text-[#0A1628] outline-none focus:border-[#E88B2A] dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
                <button
                  type="button"
                  onClick={() => setShowConfirmPassword((v) => !v)}
                  aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                >
                  {showConfirmPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-[11px] sm:grid-cols-2 dark:border-slate-700 dark:bg-slate-800/60">
            {pwCheck.criteria.map((c) => (
              <div key={c.label} className="flex items-center gap-1.5">
                <span
                  className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full ${
                    c.met
                      ? 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300'
                      : 'bg-slate-200 text-slate-400 dark:bg-slate-700 dark:text-slate-500'
                  }`}
                >
                  <Check className="h-2.5 w-2.5" />
                </span>
                <span
                  className={
                    c.met
                      ? 'font-medium text-slate-900 dark:text-slate-100'
                      : 'text-slate-500 dark:text-slate-400'
                  }
                >
                  {c.label}
                </span>
              </div>
            ))}
          </div>

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={resetToIdle}
              className="h-10 rounded-lg border border-[#E2DBD0] px-4 text-xs font-semibold text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={loading || !pwCheck.valid}
              className="inline-flex h-10 items-center gap-2 rounded-lg bg-[#E88B2A] px-5 text-xs font-semibold text-[#0A1628] hover:opacity-95 disabled:opacity-50"
            >
              {loading ? 'Updating Password…' : 'Update Password'}
            </button>
          </div>
        </form>
      )}

      {/* SUCCESS */}
      {step === 'SUCCESS' && (
        <div className="space-y-4 rounded-xl border border-emerald-200 bg-emerald-50/70 p-5 text-center dark:border-emerald-900/70 dark:bg-emerald-950/30">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-100 text-emerald-700 dark:bg-emerald-900/60 dark:text-emerald-300">
            <CheckCircle2 className="h-7 w-7" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-[#0A1628] dark:text-white">
              Password updated and verified
            </h3>
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
              Your new password is now active for <span className="font-mono-code font-semibold">{cleanEmail}</span>.
            </p>
          </div>
          <button
            type="button"
            onClick={resetToIdle}
            className="inline-flex h-9 items-center justify-center rounded-lg bg-[#0A1628] px-5 text-xs font-semibold text-white hover:opacity-95 dark:bg-[#E88B2A] dark:text-[#0A1628]"
          >
            Done
          </button>
        </div>
      )}
    </div>
  );
}
