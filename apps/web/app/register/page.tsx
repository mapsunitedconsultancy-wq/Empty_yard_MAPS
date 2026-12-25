'use client';

import { useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Building2,
  Check,
  CheckCircle2,
  Eye,
  EyeOff,
  Lock,
  Mail,
  MapPin,
  RotateCcw,
  ShieldCheck,
  Smartphone,
  User,
} from 'lucide-react';
import { OtpInput } from '@/components/auth/otp-input';
import {
  INDIAN_STATES,
  evaluatePasswordStrength,
  normalizePhoneIN,
  validateEmail,
  validateGstin,
  validatePan,
  validatePhoneIN,
} from '@/lib/domain/auth';
import { getSupabaseBrowserClient, isSupabaseConfigured } from '@/lib/supabase/client';

type RegisterStep = 'OTP' | 'PROFILE' | 'PASSWORD' | 'SUCCESS';

interface EmptyYardCatalogOption {
  code: string;
  name: string;
  yard_code: string | null;
  port_label: string;
  city: string;
  state_code: string;
  state_name: string;
  selectable: boolean;
  status_label: string;
  sort_order: number;
}

const STAGED_REG_KEY = 'eyp_staged_reg_v1';

interface StagedRegState {
  step: 'OTP' | 'PROFILE' | 'PASSWORD';
  otpSent: boolean;
  otpVerified: boolean;
  email: string;
  fullName: string;
  phone: string;
  designation: string;
  mtrCode: string;
  legalName: string;
  tradeName: string;
  gstin: string;
  pan: string;
  address: string;
  city: string;
  stateCode: string;
  pincode: string;
  yardEmail: string;
  yardPhone: string;
  bankName: string;
  accountNumber: string;
  ifsc: string;
}

const INITIAL_STAGED: StagedRegState = {
  step: 'OTP',
  otpSent: false,
  otpVerified: false,
  email: '',
  fullName: '',
  phone: '',
  designation: 'Managing Director / Super Admin',
  mtrCode: '',
  legalName: '',
  tradeName: '',
  gstin: '',
  pan: '',
  address: '',
  city: '',
  stateCode: '24',
  pincode: '',
  yardEmail: '',
  yardPhone: '',
  bankName: '',
  accountNumber: '',
  ifsc: '',
};

interface OnboardingResult {
  yard_code: string;
  depot_name: string;
  legal_name: string;
  email: string;
  full_name: string;
  gstin: string;
  state_name: string;
}

export default function RegisterPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const configured = isSupabaseConfigured();

  const [step, setStep] = useState<RegisterStep>('OTP');
  const [otpSent, setOtpSent] = useState(false);
  const [otpVerified, setOtpVerified] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [countdown, setCountdown] = useState(60);
  const [canResend, setCanResend] = useState(false);

  // Form state (never includes password in sessionStorage)
  const [email, setEmail] = useState('');
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [designation, setDesignation] = useState('Managing Director / Super Admin');
  const [mtrCode, setMtrCode] = useState('');
  const [yardOptions, setYardOptions] = useState<EmptyYardCatalogOption[]>([]);
  const [yardsLoading, setYardsLoading] = useState(true);
  const [yardsError, setYardsError] = useState<string | null>(null);
  const [legalName, setLegalName] = useState('');
  const [tradeName, setTradeName] = useState('');
  const [gstin, setGstin] = useState('');
  const [pan, setPan] = useState('');
  const [address, setAddress] = useState('');
  const [city, setCity] = useState('');
  const [stateCode, setStateCode] = useState('24');
  const [pincode, setPincode] = useState('');
  const [yardEmail, setYardEmail] = useState('');
  const [yardPhone, setYardPhone] = useState('');
  const [bankName, setBankName] = useState('');
  const [accountNumber, setAccountNumber] = useState('');
  const [ifsc, setIfsc] = useState('');

  // Step 3: Password (in-memory only)
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  const [loading, setLoading] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showSignInHint, setShowSignInHint] = useState(false);
  const [doneData, setDoneData] = useState<OnboardingResult | null>(null);

  const selectedMtr =
    yardOptions.find((m) => m.code === mtrCode && m.selectable) ??
    yardOptions.find((m) => m.selectable) ??
    null;
  const selectedState =
    INDIAN_STATES.find((s) => s.code === stateCode) ?? { code: '24', name: 'Gujarat' };
  const pwCheck = evaluatePasswordStrength(password, confirmPassword);

  // Load Empty Yard catalog strictly from Supabase (zero hardcoded yard list or IDs)
  useEffect(() => {
    let active = true;
    (async () => {
      setYardsLoading(true);
      setYardsError(null);
      try {
        const res = await fetch('/api/auth/yards', { cache: 'no-store' });
        const body = (await res.json()) as {
          ok?: boolean;
          error?: string;
          yards?: EmptyYardCatalogOption[];
        };
        if (!active) return;
        if (!res.ok || !body.ok || !Array.isArray(body.yards)) {
          setYardOptions([]);
          setYardsError(body.error || 'Could not load Empty Yards from Supabase.');
          return;
        }
        const loadedYards = body.yards;
        setYardOptions(loadedYards);
        const firstSelectable = loadedYards.find((y) => y.selectable) ?? null;
        if (firstSelectable) {
          setMtrCode((prev) =>
            prev && loadedYards.some((y) => y.code === prev && y.selectable)
              ? prev
              : firstSelectable.code
          );
          setCity((prev) => prev || firstSelectable.city);
          setStateCode((prev) => prev || firstSelectable.state_code);
        }
      } catch {
        if (active) {
          setYardOptions([]);
          setYardsError('Network error while loading Empty Yards from Supabase.');
        }
      } finally {
        if (active) setYardsLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  // Restore staged progress safely after mount (prevents SSR hydration mismatch)
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const raw = window.sessionStorage.getItem(STAGED_REG_KEY);
        if (raw) {
          const s = { ...INITIAL_STAGED, ...(JSON.parse(raw) as Partial<StagedRegState>) };
          if (active) {
            setEmail(s.email);
            setOtpSent(Boolean(s.otpSent));
            setOtpVerified(Boolean(s.otpVerified));
            setFullName(s.fullName);
            setPhone(s.phone);
            setDesignation(s.designation);
            setMtrCode(s.mtrCode || '');
            setLegalName(s.legalName);
            setTradeName(s.tradeName);
            setGstin(s.gstin);
            setPan(s.pan);
            setAddress(s.address);
            setCity(s.city);
            setStateCode(s.stateCode || '24');
            setPincode(s.pincode);
            setYardEmail(s.yardEmail);
            setYardPhone(s.yardPhone);
            setBankName(s.bankName);
            setAccountNumber(s.accountNumber);
            setIfsc(s.ifsc);
            if (s.otpVerified && s.step === 'PASSWORD') setStep('PASSWORD');
            else if (s.otpVerified) setStep('PROFILE');
            else setStep('OTP');
          }
        }
      } catch {
        // ignore storage errors
      }

      if (configured) {
        const supabase = getSupabaseBrowserClient();
        const { data: sessionRes } = await supabase.auth.getSession();
        const user = sessionRes.session?.user;
        if (user && active) {
          const { data: mems } = await supabase
            .from('memberships')
            .select('id')
            .eq('user_id', user.id)
            .eq('active', true)
            .limit(1);
          if (mems && mems.length > 0) {
            router.replace('/dashboard');
            return;
          }
          if (user.email_confirmed_at) {
            setEmail(user.email ?? '');
            setOtpVerified(true);
            setOtpSent(true);
            setStep((prev) => (prev === 'OTP' ? 'PROFILE' : prev));
          }
        }
      }
      if (active) setHydrated(true);
    })();
    return () => {
      active = false;
    };
  }, [configured, router]);

  // Persist non-sensitive wizard fields in sessionStorage
  useEffect(() => {
    if (!hydrated || step === 'SUCCESS') return;
    try {
      const payload: StagedRegState = {
        step,
        otpSent,
        otpVerified,
        email,
        fullName,
        phone,
        designation,
        mtrCode,
        legalName,
        tradeName,
        gstin,
        pan,
        address,
        city,
        stateCode,
        pincode,
        yardEmail,
        yardPhone,
        bankName,
        accountNumber,
        ifsc,
      };
      window.sessionStorage.setItem(STAGED_REG_KEY, JSON.stringify(payload));
    } catch {
      // ignore storage quota errors
    }
  }, [
    hydrated,
    step,
    otpSent,
    otpVerified,
    email,
    fullName,
    phone,
    designation,
    mtrCode,
    legalName,
    tradeName,
    gstin,
    pan,
    address,
    city,
    stateCode,
    pincode,
    yardEmail,
    yardPhone,
    bankName,
    accountNumber,
    ifsc,
  ]);

  // 60s resend cooldown
  useEffect(() => {
    if (step !== 'OTP' || !otpSent || countdown <= 0) return;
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
  }, [step, otpSent, countdown]);

  // STEP 1A: Send 6-digit Email OTP via Supabase Auth (Resend Custom SMTP)
  async function handleSendOtp(e?: FormEvent) {
    e?.preventDefault();
    setErrorMsg(null);
    setShowSignInHint(false);
    if (!configured) {
      setErrorMsg('Supabase is not configured in this environment.');
      return;
    }
    if (!selectedMtr) {
      setErrorMsg('Please select an active Empty Yard from the dropdown first.');
      return;
    }

    const cleanEmail = email.trim().toLowerCase();
    const check = validateEmail(cleanEmail);
    if (!check.isValid) {
      setErrorMsg(check.message);
      return;
    }

    if (!selectedMtr) {
      setErrorMsg('Please select an active Empty Yard from the dropdown.');
      setStep('PROFILE');
      return;
    }
    setLoading(true);
    try {
      // Server-side duplicate check (no anon SELECT on profiles/users)
      try {
        const res = await fetch('/api/auth/check-email', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: cleanEmail }),
        });
        if (res.ok) {
          const dup = (await res.json()) as { exists?: boolean };
          if (dup.exists) {
            setErrorMsg(
              `An active Super Admin account is already registered with ${cleanEmail}. Please sign in instead.`
            );
            setShowSignInHint(true);
            return;
          }
        }
      } catch {
        // Proceed — Supabase Auth handles duplicate/rate limits authoritatively
      }

      const supabase = getSupabaseBrowserClient();
      const { error } = await supabase.auth.signInWithOtp({
        email: cleanEmail,
        options: {
          shouldCreateUser: true,
          data: { onboarding_completed: false },
        },
      });
      if (error) {
        setErrorMsg(error.message || 'Could not dispatch verification code. Check Resend SMTP settings.');
        return;
      }

      setEmail(cleanEmail);
      if (!yardEmail) setYardEmail(cleanEmail);
      setOtpSent(true);
      setOtpCode('');
      setCountdown(60);
      setCanResend(false);
    } finally {
      setLoading(false);
    }
  }

  // STEP 1B: Verify 6-digit (or 8-digit) Email OTP
  async function handleVerifyOtp(e: FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    const cleanToken = otpCode.replace(/\D/g, '');
    if (cleanToken.length !== 6 && cleanToken.length !== 8) {
      setErrorMsg('Enter the complete 6-digit verification code sent to your email.');
      return;
    }

    if (!selectedMtr) {
      setErrorMsg('Please select an active Empty Yard from the dropdown.');
      setStep('PROFILE');
      return;
    }
    setLoading(true);
    try {
      const supabase = getSupabaseBrowserClient();
      const cleanEmail = email.trim().toLowerCase();
      let res = await supabase.auth.verifyOtp({
        email: cleanEmail,
        token: cleanToken,
        type: 'signup',
      });
      if (res.error) {
        const retry = await supabase.auth.verifyOtp({
          email: cleanEmail,
          token: cleanToken,
          type: 'email',
        });
        if (!retry.error) res = retry;
      }
      if (res.error || !res.data.session || !res.data.user) {
        setErrorMsg(res.error?.message || 'Invalid or expired OTP code.');
        return;
      }

      // If this user already completed onboarding earlier, take them straight to dashboard
      const { data: mems } = await supabase
        .from('memberships')
        .select('id')
        .eq('user_id', res.data.user.id)
        .eq('active', true)
        .limit(1);
      if (mems && mems.length > 0) {
        try {
          window.sessionStorage.removeItem(STAGED_REG_KEY);
        } catch {
          // ignore
        }
        await queryClient.refetchQueries({ queryKey: ['session-memberships'] });
        router.replace('/dashboard');
        return;
      }

      setOtpVerified(true);
      setStep('PROFILE');
    } finally {
      setLoading(false);
    }
  }

  function handleGstinChange(val: string) {
    const clean = val.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 15);
    setGstin(clean);
    if (clean.length >= 2) {
      const code = clean.slice(0, 2);
      if (INDIAN_STATES.some((s) => s.code === code)) {
        setStateCode(code);
      }
    }
    if (clean.length >= 12) {
      setPan(clean.slice(2, 12));
    }
  }

  // STEP 2: Validate Super Admin + Empty Yard (Ocean Gate) Profile
  function handleSaveProfileStep(e: FormEvent) {
    e.preventDefault();
    setErrorMsg(null);

    if (!otpVerified) {
      setErrorMsg('Please verify your email OTP first.');
      setStep('OTP');
      return;
    }
    if (!selectedMtr) {
      setErrorMsg('Please select an active Empty Yard from the dropdown.');
      return;
    }
    if (fullName.trim().length < 2) {
      setErrorMsg('Enter the Super Admin full legal name.');
      return;
    }
    const phoneCheck = validatePhoneIN(phone);
    if (!phoneCheck.isValid) {
      setErrorMsg(phoneCheck.message);
      return;
    }
    if (legalName.trim().length < 3) {
      setErrorMsg('Company / Yard legal entity name is required (minimum 3 characters).');
      return;
    }
    const gstCheck = validateGstin(gstin);
    if (!gstCheck.isValid) {
      setErrorMsg(gstCheck.message);
      return;
    }
    const panToUse = pan.trim().toUpperCase() || gstin.trim().toUpperCase().slice(2, 12);
    const panCheck = validatePan(panToUse);
    if (!panCheck.isValid) {
      setErrorMsg(panCheck.message);
      return;
    }
    if (address.trim().length < 5) {
      setErrorMsg('Enter the registered yard office address.');
      return;
    }
    if (city.trim().length < 2) {
      setErrorMsg('Enter the city name.');
      return;
    }
    if (!/^\d{6}$/.test(pincode.trim())) {
      setErrorMsg('Enter a valid 6-digit PIN code.');
      return;
    }

    setPhone(phoneCheck.normalized);
    setPan(panToUse);
    if (!yardPhone.trim()) setYardPhone(phoneCheck.normalized);
    if (!yardEmail.trim()) setYardEmail(email);
    setStep('PASSWORD');
  }

  // STEP 3: Set Password + Atomically Bootstrap Company, Depot (6-digit Yard ID), Profile & Role
  async function handleCompleteRegistration(e: FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    if (!pwCheck.valid) {
      setErrorMsg('Please satisfy all password requirements before activating your yard.');
      return;
    }

    if (!selectedMtr) {
      setErrorMsg('Please select an active Empty Yard from the dropdown.');
      setStep('PROFILE');
      return;
    }
    setLoading(true);
    try {
      const supabase = getSupabaseBrowserClient();
      const normalizedPhone = normalizePhoneIN(phone);

      // 1) Set password on the verified Supabase Auth account (never stored in localStorage)
      const { error: pwErr } = await supabase.auth.updateUser({
        password,
        data: {
          full_name: fullName.trim(),
          phone: normalizedPhone,
        },
      });
      if (pwErr) {
        setErrorMsg(pwErr.message || 'Could not save password. Please verify your OTP session.');
        return;
      }

      // 2) Provision isolated company + Ocean Gate depot (unique 6-digit yard_code) + profile + super_admin membership
      const { data: rpcRes, error: rpcErr } = await supabase.rpc('complete_yard_onboarding', {
        p_payload: {
          full_name: fullName.trim(),
          phone: normalizedPhone,
          designation: designation.trim() || 'Managing Director / Super Admin',
          mtr_code: selectedMtr.code,
          depot_name: selectedMtr.name,
          legal_name: legalName.trim(),
          trade_name: tradeName.trim() || legalName.trim(),
          gstin: gstin.trim().toUpperCase(),
          pan: (pan.trim() || gstin.trim().slice(2, 12)).toUpperCase(),
          address: address.trim(),
          city: city.trim(),
          state_code: stateCode,
          state_name: selectedState.name,
          pincode: pincode.trim(),
          yard_email: (yardEmail.trim() || email).toLowerCase(),
          yard_phone: yardPhone.trim() ? normalizePhoneIN(yardPhone) : normalizedPhone,
          bank_name: bankName.trim(),
          account_number: accountNumber.trim(),
          ifsc: ifsc.trim().toUpperCase(),
        },
      });

      if (rpcErr) {
        setErrorMsg(
          rpcErr.message ||
            'Could not finish yard setup. Make sure the latest onboarding SQL migration has been run.'
        );
        return;
      }

      const res = rpcRes as {
        status?: string;
        code?: string;
        message?: string;
        yard_code?: string;
        depot_name?: string;
        legal_name?: string;
      } | null;

      if (res?.status === 'rejected') {
        setErrorMsg(res.message || 'Registration details were rejected.');
        if (res.code === 'EMAIL_NOT_VERIFIED' || res.code === 'UNAUTHENTICATED') {
          setStep('OTP');
        } else if (res.code === 'BAD_GSTIN' || res.code === 'BAD_INPUT') {
          setStep('PROFILE');
        }
        return;
      }

      if (!res?.yard_code || !res?.depot_name) {
        setErrorMsg('Supabase did not return valid yard details. Please try again.');
        return;
      }

      try {
        window.sessionStorage.removeItem(STAGED_REG_KEY);
      } catch {
        // ignore
      }
      await queryClient.refetchQueries({ queryKey: ['session-memberships'] });

      setDoneData({
        yard_code: res.yard_code,
        depot_name: res.depot_name,
        legal_name: res.legal_name ?? legalName.trim(),
        email,
        full_name: fullName.trim(),
        gstin: gstin.trim().toUpperCase(),
        state_name: selectedState.name,
      });
      setStep('SUCCESS');
    } finally {
      setLoading(false);
    }
  }

  async function handleResetAndGoToLogin() {
    try {
      window.sessionStorage.removeItem(STAGED_REG_KEY);
    } catch {
      // ignore
    }
    if (configured) {
      const supabase = getSupabaseBrowserClient();
      await supabase.auth.signOut().catch(() => {});
      queryClient.clear();
    }
    router.push('/login');
  }

  const progressWidth = step === 'OTP' ? 'w-1/3' : step === 'PROFILE' ? 'w-2/3' : 'w-full';

  return (
    <div className="relative flex min-h-screen flex-col justify-between overflow-hidden bg-[#070E1A] text-[#F4EFE6] selection:bg-[#E88B2A]/30">
      {/* Ambient glows */}
      <div className="pointer-events-none absolute -top-40 right-10 h-96 w-96 rounded-full bg-[#E88B2A]/10 blur-3xl" />
      <div className="pointer-events-none absolute -left-20 bottom-20 h-96 w-96 rounded-full bg-sky-600/10 blur-3xl" />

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
                6-DIGIT EMAIL OTP
              </span>
            </div>
            <p className="text-[11px] text-[#A8A299]">
              Super Admin &amp; Empty Yard Onboarding
            </p>
          </div>
        </Link>

        <button
          type="button"
          onClick={() => void handleResetAndGoToLogin()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#263D64] bg-[#16263F] px-3.5 py-1.5 text-xs font-semibold text-[#F4EFE6] transition hover:bg-[#1D3251] hover:text-[#E88B2A]"
        >
          <span>Sign In</span>
          <ArrowRight className="h-3.5 w-3.5" />
        </button>
      </header>

      {/* Main Card */}
      <main className="relative z-10 flex flex-1 items-center justify-center p-4 py-8 sm:p-6">
        <div className="w-full max-w-2xl rounded-3xl border border-[#1E3355] bg-[#0D1A2E]/90 p-6 shadow-2xl backdrop-blur-xl sm:p-10">
          {step !== 'SUCCESS' && (
            <div className="mb-7">
              <div className="mb-2 flex items-center justify-between px-1 text-xs font-medium text-[#A8A299]">
                <span className={step === 'OTP' ? 'font-bold text-[#E88B2A]' : otpVerified ? 'text-emerald-400' : ''}>
                  1. Verify Email OTP
                </span>
                <span className={step === 'PROFILE' ? 'font-bold text-[#E88B2A]' : step === 'PASSWORD' ? 'text-emerald-400' : ''}>
                  2. Yard &amp; Admin Details
                </span>
                <span className={step === 'PASSWORD' ? 'font-bold text-[#E88B2A]' : ''}>
                  3. Set Password
                </span>
              </div>
              <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-[#16263F]">
                <div
                  className={`h-full bg-gradient-to-r from-[#E88B2A] to-[#FFB356] transition-all duration-300 ${progressWidth}`}
                />
              </div>
            </div>
          )}

          {errorMsg && (
            <div className="mb-6 flex items-start gap-2.5 rounded-xl border border-red-800/80 bg-red-950/50 p-3.5 text-xs text-red-200">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
              <div className="flex-1">
                <span className="block font-semibold">Registration Alert</span>
                <span className="text-red-300/90">{errorMsg}</span>
                {showSignInHint && (
                  <div className="mt-2.5">
                    <Link
                      href="/login"
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#E88B2A] px-3 py-1.5 text-xs font-bold text-slate-950 hover:bg-[#FF9A3C]"
                    >
                      Sign In to Existing Account <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* STEP 1: Email OTP Verification */}
          {step === 'OTP' && (
            <div>
              <div className="mb-6 text-center">
                <div className="mb-3 inline-flex h-12 w-12 items-center justify-center rounded-2xl border border-[#253D64] bg-[#16263F] text-[#E88B2A]">
                  {otpSent ? <ShieldCheck className="h-6 w-6" /> : <Mail className="h-6 w-6" />}
                </div>
                <h1 className="font-display text-2xl font-bold text-[#F4EFE6]">
                  {otpSent ? 'Verify Your Email' : 'Register Your Empty Yard'}
                </h1>
                <p className="mx-auto mt-1.5 max-w-md text-xs text-[#A8A299]">
                  {otpSent
                    ? `We sent a 6-digit verification code via Resend SMTP to ${email}.`
                    : 'Enter the Super Admin’s official email to receive a 6-digit OTP verification code.'}
                </p>
              </div>

              {!otpSent ? (
                <form onSubmit={handleSendOtp} className="space-y-4">
                  <div>
                    <div className="mb-1.5 flex items-center justify-between">
                      <label className="text-xs font-semibold text-[#E88B2A]">
                        Official Email Address *
                      </label>
                      <span className="font-mono-code text-[10px] text-[#A8A299]">
                        Resend SMTP
                      </span>
                    </div>
                    <div className="relative">
                      <Mail className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#E88B2A]" />
                      <input
                        type="email"
                        required
                        autoComplete="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="owner@oceangateyard.in"
                        className="h-11 w-full rounded-xl border-2 border-[#E88B2A]/40 bg-[#081220] pl-10 pr-3 text-xs text-[#F4EFE6] placeholder-[#556379] outline-none focus:border-[#E88B2A]"
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="register-yard-select-step1"
                      className="mb-1.5 flex items-center justify-between text-xs font-semibold text-[#E88B2A]"
                    >
                      <span>Select Empty Yard *</span>
                      <span className="font-mono-code text-[10px] font-normal text-[#A8A299]">
                        Live from Supabase
                      </span>
                    </label>
                    <select
                      id="register-yard-select-step1"
                      required
                      disabled={yardsLoading || yardOptions.length === 0}
                      value={selectedMtr?.code ?? ''}
                      onChange={(e) => {
                        const found = yardOptions.find(
                          (y) => y.code === e.target.value && y.selectable
                        );
                        if (found) {
                          setMtrCode(found.code);
                          setCity(found.city);
                          setStateCode(found.state_code);
                        }
                      }}
                      className="h-11 w-full rounded-xl border-2 border-[#E88B2A]/40 bg-[#081220] px-3 text-xs text-[#F4EFE6] outline-none focus:border-[#E88B2A] disabled:opacity-60"
                    >
                      {yardsLoading && <option value="">Loading Empty Yards from Supabase…</option>}
                      {!yardsLoading && yardOptions.length === 0 && (
                        <option value="">No active Empty Yards available</option>
                      )}
                      {yardOptions.map((yard) => (
                        <option
                          key={yard.code}
                          value={yard.code}
                          disabled={!yard.selectable}
                          className="bg-[#081220]"
                        >
                          {yard.selectable
                            ? `${yard.name}${yard.yard_code ? ` (ID: ${yard.yard_code})` : ''} — ${yard.port_label}`
                            : `${yard.name} — ${yard.port_label} (${yard.status_label})`}
                        </option>
                      ))}
                    </select>
                    {yardsError && (
                      <p className="mt-1 text-[11px] text-red-400">{yardsError}</p>
                    )}
                    {selectedMtr && (
                      <div className="mt-2.5 rounded-xl border border-[#1E3355] bg-[#081220] p-3 text-[11px] text-[#A8A299]">
                        <div className="flex items-center gap-2 font-semibold text-[#F4EFE6]">
                          <MapPin className="h-3.5 w-3.5 text-[#E88B2A]" />
                          <span>
                            {selectedMtr.name}
                            {selectedMtr.yard_code ? ` · Yard ID: ${selectedMtr.yard_code}` : ''} —{' '}
                            {selectedMtr.port_label}
                          </span>
                        </div>
                        <p className="mt-1">
                          Registering under {selectedMtr.name} connects your account to its live yard map, slots, containers, surveys, and operations workspace. Other yards are coming soon.
                        </p>
                      </div>
                    )}
                  </div>

                  <button
                    type="submit"
                    disabled={loading || yardsLoading || !selectedMtr}
                    className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#E88B2A] to-[#D47B1C] text-xs font-bold text-slate-950 shadow-lg shadow-[#E88B2A]/20 transition hover:from-[#FF9A3C] hover:to-[#E88B2A] disabled:opacity-50"
                  >
                    {loading ? (
                      <>
                        <div className="h-4 w-4 animate-spin rounded-full border-2 border-slate-950 border-t-transparent" />
                        <span>Sending 6-Digit Code…</span>
                      </>
                    ) : (
                      <>
                        <Mail className="h-4 w-4" />
                        <span>Send 6-Digit OTP to Email</span>
                        <ArrowRight className="h-4 w-4" />
                      </>
                    )}
                  </button>
                </form>
              ) : (
                <form onSubmit={handleVerifyOtp} className="space-y-5">
                  <OtpInput value={otpCode} onChange={setOtpCode} length={6} />
                  <p className="text-center text-[11px] text-[#A8A299]">
                    Tip: You can paste the complete code directly from your email.
                  </p>

                  <div className="flex items-center justify-between px-1 text-xs text-[#A8A299]">
                    <button
                      type="button"
                      onClick={() => {
                        setOtpSent(false);
                        setOtpCode('');
                        setErrorMsg(null);
                      }}
                      className="inline-flex items-center gap-1 hover:text-[#E88B2A]"
                    >
                      <ArrowLeft className="h-3.5 w-3.5" /> Change email
                    </button>

                    {countdown > 0 ? (
                      <span className="font-mono-code text-[11px]">
                        Resend in <strong className="text-[#E88B2A]">{countdown}s</strong>
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={loading || !canResend}
                        onClick={() => void handleSendOtp()}
                        className="inline-flex items-center gap-1 text-[11px] font-bold text-[#E88B2A] hover:underline disabled:opacity-50"
                      >
                        <RotateCcw className="h-3 w-3" /> Resend OTP
                      </button>
                    )}
                  </div>

                  <button
                    type="submit"
                    disabled={loading || (otpCode.length !== 6 && otpCode.length !== 8)}
                    className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#E88B2A] to-[#D47B1C] text-xs font-bold text-slate-950 shadow-lg shadow-[#E88B2A]/20 transition hover:from-[#FF9A3C] hover:to-[#E88B2A] disabled:opacity-50"
                  >
                    {loading ? (
                      <>
                        <div className="h-4 w-4 animate-spin rounded-full border-2 border-slate-950 border-t-transparent" />
                        <span>Verifying OTP…</span>
                      </>
                    ) : (
                      <>
                        <span>Verify OTP &amp; Continue</span>
                        <ArrowRight className="h-4 w-4" />
                      </>
                    )}
                  </button>
                </form>
              )}
            </div>
          )}

          {/* STEP 2: Super Admin & Empty Yard Profile (Compulsory GSTIN) */}
          {step === 'PROFILE' && (
            <div>
              <div className="mb-6 text-center">
                <div className="mb-3 inline-flex h-12 w-12 items-center justify-center rounded-2xl border border-[#253D64] bg-[#16263F] text-[#E88B2A]">
                  <Building2 className="h-6 w-6" />
                </div>
                <h1 className="font-display text-2xl font-bold text-[#F4EFE6]">
                  Super Admin &amp; Yard Profile
                </h1>
                <p className="mt-1 text-xs text-[#A8A299]">
                  Verified email:{' '}
                  <strong className="font-mono-code text-emerald-400">{email}</strong>
                </p>
              </div>

              <form onSubmit={handleSaveProfileStep} className="space-y-4">
                {/* Empty Yard selector (Supabase catalog: only Ocean Gate selectable, others Coming Soon) */}
                <div className="space-y-2 rounded-xl border border-[#E88B2A]/35 bg-[#E88B2A]/10 p-3.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label
                      htmlFor="register-yard-select-step2"
                      className="flex items-center gap-1.5 font-semibold text-[#F4EFE6]"
                    >
                      <MapPin className="h-4 w-4 text-[#E88B2A]" />
                      Empty Yard Assignment *
                    </label>
                    {selectedMtr?.yard_code && (
                      <span className="font-mono-code rounded bg-[#081220] px-2 py-0.5 text-[10px] font-bold text-[#E88B2A]">
                        Yard ID: {selectedMtr.yard_code}
                      </span>
                    )}
                  </div>
                  <select
                    id="register-yard-select-step2"
                    required
                    disabled={yardsLoading || yardOptions.length === 0}
                    value={selectedMtr?.code ?? ''}
                    onChange={(e) => {
                      const found = yardOptions.find(
                        (y) => y.code === e.target.value && y.selectable
                      );
                      if (found) {
                        setMtrCode(found.code);
                        setCity(found.city);
                        setStateCode(found.state_code);
                      }
                    }}
                    className="h-10 w-full rounded-lg border border-[#E88B2A]/40 bg-[#081220] px-3 text-xs text-[#F4EFE6] outline-none focus:border-[#E88B2A] disabled:opacity-60"
                  >
                    {yardsLoading && <option value="">Loading Empty Yards…</option>}
                    {yardOptions.map((yard) => (
                      <option
                        key={yard.code}
                        value={yard.code}
                        disabled={!yard.selectable}
                        className="bg-[#081220]"
                      >
                        {yard.selectable
                          ? `${yard.name}${yard.yard_code ? ` (ID: ${yard.yard_code})` : ''} — ${yard.port_label}`
                          : `${yard.name} — ${yard.port_label} (${yard.status_label})`}
                      </option>
                    ))}
                  </select>
                  {yardsError && <p className="text-[11px] text-red-300">{yardsError}</p>}
                </div>

                {/* Super Admin Identity */}
                <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[#E88B2A]">
                      Super Admin Full Name *
                    </label>
                    <div className="relative">
                      <User className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6E6A64]" />
                      <input
                        type="text"
                        required
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        placeholder="Owner / Director full name"
                        className="h-10 w-full rounded-xl border-2 border-[#E88B2A]/40 bg-[#081220] pl-9 pr-3 text-xs text-[#F4EFE6] outline-none focus:border-[#E88B2A]"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[#E88B2A]">
                      Mobile Number (+91) *
                    </label>
                    <div className="relative">
                      <Smartphone className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6E6A64]" />
                      <input
                        type="tel"
                        required
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        placeholder="+91 98250 12345"
                        className="font-mono-code h-10 w-full rounded-xl border-2 border-[#E88B2A]/40 bg-[#081220] pl-9 pr-3 text-xs text-[#F4EFE6] outline-none focus:border-[#E88B2A]"
                      />
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[#E88B2A]">
                      Company Legal Entity Name *
                    </label>
                    <input
                      type="text"
                      required
                      value={legalName}
                      onChange={(e) => setLegalName(e.target.value)}
                      placeholder="e.g. Ocean Gate Empty Yard Pvt Ltd"
                      className="h-10 w-full rounded-xl border-2 border-[#E88B2A]/40 bg-[#081220] px-3 text-xs text-[#F4EFE6] outline-none focus:border-[#E88B2A]"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[#C5BFA9]">
                      Trade / Brand Name
                    </label>
                    <input
                      type="text"
                      value={tradeName}
                      onChange={(e) => setTradeName(e.target.value)}
                      placeholder="e.g. Ocean Gate ECY"
                      className="h-10 w-full rounded-xl border border-[#21375B] bg-[#081220] px-3 text-xs text-[#F4EFE6] outline-none focus:border-[#E88B2A]"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-xs font-semibold text-[#E88B2A]">
                      GSTIN (15 Chars, Compulsory) *
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={15}
                      value={gstin}
                      onChange={(e) => handleGstinChange(e.target.value)}
                      placeholder="24AARCM6698J1ZK"
                      className="font-mono-code h-10 w-full rounded-xl border-2 border-[#E88B2A]/40 bg-[#081220] px-3 text-xs uppercase text-[#F4EFE6] outline-none focus:border-[#E88B2A]"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[#C5BFA9]">
                      PAN (Auto-filled) *
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={10}
                      value={pan}
                      onChange={(e) => setPan(e.target.value.toUpperCase())}
                      placeholder="AARCM6698J"
                      className="font-mono-code h-10 w-full rounded-xl border border-[#21375B] bg-[#081220] px-3 text-xs uppercase text-[#F4EFE6] outline-none focus:border-[#E88B2A]"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[#C5BFA9]">
                      Yard Official Email
                    </label>
                    <input
                      type="email"
                      value={yardEmail}
                      onChange={(e) => setYardEmail(e.target.value)}
                      placeholder={email || 'ops@youryard.in'}
                      className="h-10 w-full rounded-xl border border-[#21375B] bg-[#081220] px-3 text-xs text-[#F4EFE6] outline-none focus:border-[#E88B2A]"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[#C5BFA9]">
                      Yard Helpline Phone
                    </label>
                    <input
                      type="tel"
                      value={yardPhone}
                      onChange={(e) => setYardPhone(e.target.value)}
                      placeholder={phone || '+91 2836 221100'}
                      className="font-mono-code h-10 w-full rounded-xl border border-[#21375B] bg-[#081220] px-3 text-xs text-[#F4EFE6] outline-none focus:border-[#E88B2A]"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-[#C5BFA9]">
                    Registered Yard Address *
                  </label>
                  <input
                    type="text"
                    required
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="Plot / Survey No, Mundra Port Road"
                    className="h-10 w-full rounded-xl border border-[#21375B] bg-[#081220] px-3 text-xs text-[#F4EFE6] outline-none focus:border-[#E88B2A]"
                  />
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[#C5BFA9]">City *</label>
                    <input
                      type="text"
                      required
                      value={city}
                      onChange={(e) => setCity(e.target.value.replace(/[^a-zA-Z\s]/g, ''))}
                      placeholder="Mundra"
                      className="h-10 w-full rounded-xl border border-[#21375B] bg-[#081220] px-3 text-xs text-[#F4EFE6] outline-none focus:border-[#E88B2A]"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[#C5BFA9]">State *</label>
                    <select
                      value={stateCode}
                      onChange={(e) => setStateCode(e.target.value)}
                      className="h-10 w-full rounded-xl border border-[#21375B] bg-[#081220] px-2.5 text-xs text-[#F4EFE6] outline-none focus:border-[#E88B2A]"
                    >
                      {INDIAN_STATES.map((st) => (
                        <option key={st.code} value={st.code} className="bg-[#081220]">
                          {st.name} ({st.code})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[#C5BFA9]">
                      PIN Code *
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={6}
                      value={pincode}
                      onChange={(e) => setPincode(e.target.value.replace(/\D/g, ''))}
                      placeholder="370421"
                      className="font-mono-code h-10 w-full rounded-xl border border-[#21375B] bg-[#081220] px-3 text-xs text-[#F4EFE6] outline-none focus:border-[#E88B2A]"
                    />
                  </div>
                </div>

                {/* Optional Bank Details for Tax Invoices */}
                <div className="border-t border-[#16263F] pt-3">
                  <span className="mb-2 block text-[11px] font-bold uppercase tracking-wider text-[#E88B2A]">
                    Bank Details (Optional — printed on GST Tax Invoices)
                  </span>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <input
                      type="text"
                      value={bankName}
                      onChange={(e) => setBankName(e.target.value)}
                      placeholder="Bank Name"
                      className="h-9 rounded-xl border border-[#21375B] bg-[#081220] px-3 text-xs text-[#F4EFE6] outline-none focus:border-[#E88B2A]"
                    />
                    <input
                      type="text"
                      value={accountNumber}
                      onChange={(e) => setAccountNumber(e.target.value)}
                      placeholder="Account Number"
                      className="font-mono-code h-9 rounded-xl border border-[#21375B] bg-[#081220] px-3 text-xs text-[#F4EFE6] outline-none focus:border-[#E88B2A]"
                    />
                    <input
                      type="text"
                      maxLength={11}
                      value={ifsc}
                      onChange={(e) => setIfsc(e.target.value.toUpperCase())}
                      placeholder="IFSC Code"
                      className="font-mono-code h-9 rounded-xl border border-[#21375B] bg-[#081220] px-3 text-xs uppercase text-[#F4EFE6] outline-none focus:border-[#E88B2A]"
                    />
                  </div>
                </div>

                <div className="flex items-center gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => setStep('OTP')}
                    className="inline-flex h-11 items-center gap-1 rounded-xl border border-[#21375B] px-4 text-xs font-semibold text-[#A8A299] hover:bg-[#16263F]"
                  >
                    <ArrowLeft className="h-4 w-4" />
                  </button>
                  <button
                    type="submit"
                    className="flex h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#E88B2A] to-[#D47B1C] text-xs font-bold text-slate-950 shadow-lg shadow-[#E88B2A]/20 hover:from-[#FF9A3C] hover:to-[#E88B2A]"
                  >
                    <span>Next: Set Password</span>
                    <ArrowRight className="h-4 w-4" />
                  </button>
                </div>
              </form>
            </div>
          )}

          {/* STEP 3: Set Password & Confirm */}
          {step === 'PASSWORD' && (
            <div>
              <div className="mb-6 text-center">
                <div className="mb-3 inline-flex h-12 w-12 items-center justify-center rounded-2xl border border-[#253D64] bg-[#16263F] text-[#E88B2A]">
                  <Lock className="h-6 w-6" />
                </div>
                <h1 className="font-display text-2xl font-bold text-[#F4EFE6]">
                  Set Super Admin Password
                </h1>
                <p className="mt-1 text-xs text-[#A8A299]">
                  Create a strong password for <strong className="font-mono-code text-[#F4EFE6]">{email}</strong> and connect to <strong className="text-[#E88B2A]">{selectedMtr?.name ?? 'your selected yard'}</strong>.
                </p>
              </div>

              <form onSubmit={handleCompleteRegistration} className="space-y-4">
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-[#C5BFA9]">
                    Account Password *
                  </label>
                  <div className="relative">
                    <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6E6A64]" />
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required
                      autoComplete="new-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Enter strong password"
                      className="h-11 w-full rounded-xl border border-[#21375B] bg-[#081220] pl-10 pr-10 text-xs text-[#F4EFE6] placeholder-[#556379] outline-none focus:border-[#E88B2A]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label="Toggle password visibility"
                      className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-[#6E6A64]"
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-medium text-[#C5BFA9]">
                    Confirm Password *
                  </label>
                  <div className="relative">
                    <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6E6A64]" />
                    <input
                      type={showConfirmPassword ? 'text' : 'password'}
                      required
                      autoComplete="new-password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Retype password to confirm"
                      className="h-11 w-full rounded-xl border border-[#21375B] bg-[#081220] pl-10 pr-10 text-xs text-[#F4EFE6] placeholder-[#556379] outline-none focus:border-[#E88B2A]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowConfirmPassword((v) => !v)}
                      aria-label="Toggle confirm password visibility"
                      className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-[#6E6A64]"
                    >
                      {showConfirmPassword ? (
                        <EyeOff className="h-4 w-4" />
                      ) : (
                        <Eye className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 rounded-xl border border-[#16263F] bg-[#081220] p-3 text-[11px]">
                  {pwCheck.criteria.map((crit) => (
                    <div key={crit.label} className="flex items-center gap-1.5">
                      <span
                        className={`flex h-4 w-4 items-center justify-center rounded-full ${
                          crit.met
                            ? 'bg-emerald-500/20 text-emerald-400'
                            : 'bg-slate-800 text-slate-500'
                        }`}
                      >
                        <Check className="h-2.5 w-2.5" />
                      </span>
                      <span className={crit.met ? 'text-[#F4EFE6]' : 'text-[#6E6A64]'}>
                        {crit.label}
                      </span>
                    </div>
                  ))}
                </div>

                <div className="flex items-center gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => setStep('PROFILE')}
                    className="inline-flex h-12 items-center gap-1 rounded-xl border border-[#21375B] px-4 text-xs font-semibold text-[#A8A299] hover:bg-[#16263F]"
                  >
                    <ArrowLeft className="h-4 w-4" /> Back
                  </button>
                  <button
                    type="submit"
                    disabled={loading || !pwCheck.valid}
                    className="flex h-12 flex-1 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#E88B2A] to-[#D47B1C] text-xs font-bold text-slate-950 shadow-xl shadow-[#E88B2A]/25 transition hover:from-[#FF9A3C] hover:to-[#E88B2A] disabled:opacity-50"
                  >
                    {loading ? (
                      <>
                        <div className="h-4 w-4 animate-spin rounded-full border-2 border-slate-950 border-t-transparent" />
                        <span>Activating Yard Workspace…</span>
                      </>
                    ) : (
                      <>
                        <span>Activate {selectedMtr?.name ?? 'Empty Yard'} Access</span>
                        <ArrowRight className="h-4 w-4" />
                      </>
                    )}
                  </button>
                </div>
              </form>
            </div>
          )}

          {/* SUCCESS SCREEN */}
          {step === 'SUCCESS' && doneData && (
            <div className="space-y-6 py-4 text-center">
              <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-3xl bg-gradient-to-tr from-emerald-500 to-teal-400 text-slate-950 shadow-2xl shadow-emerald-500/30">
                <CheckCircle2 className="h-10 w-10" />
              </div>
              <div>
                <span className="font-mono-code rounded-full border border-emerald-800 bg-emerald-950 px-3 py-1 text-[11px] font-bold text-emerald-400">
                  YARD ID: {doneData.yard_code} · SUPER ADMIN ACTIVE
                </span>
                <h2 className="font-display mt-3 text-3xl font-bold text-[#F4EFE6]">
                  Welcome aboard, {doneData.full_name}!
                </h2>
                <p className="mx-auto mt-2 max-w-md text-sm text-[#A8A299]">
                  Your Super Admin workspace (<strong className="text-white">{doneData.legal_name}</strong>) is ready. For security, <strong className="text-white">no yard map or yard details are allotted automatically</strong> — your Yard Map will appear once MAPS assigns your Yard Map ID to <span className="font-mono-code text-sky-400">{doneData.email}</span>.
                </p>
              </div>

              <div className="mx-auto max-w-md space-y-2 rounded-2xl border border-[#21375B] bg-[#081220] p-4 text-left text-xs">
                <div className="flex justify-between border-b border-[#16263F] pb-2">
                  <span className="text-[#A8A299]">6-Digit Yard ID</span>
                  <span className="font-mono-code font-bold text-[#E88B2A]">
                    {doneData.yard_code}
                  </span>
                </div>
                <div className="flex justify-between border-b border-[#16263F] pb-2">
                  <span className="text-[#A8A299]">Empty Yard</span>
                  <span className="font-semibold text-sky-400">
                    {doneData.depot_name}
                  </span>
                </div>
                <div className="flex justify-between border-b border-[#16263F] pb-2">
                  <span className="text-[#A8A299]">Super Admin Email</span>
                  <span className="font-mono-code text-[#F4EFE6]">{doneData.email}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#A8A299]">GSTIN / State</span>
                  <span className="font-mono-code text-[#F4EFE6]">
                    {doneData.gstin} ({doneData.state_name})
                  </span>
                </div>
              </div>

              <button
                type="button"
                onClick={() => router.push('/dashboard')}
                className="mx-auto flex h-12 w-full max-w-md items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#E88B2A] to-[#D47B1C] text-sm font-bold text-slate-950 shadow-xl shadow-[#E88B2A]/25 hover:from-[#FF9A3C] hover:to-[#E88B2A]"
              >
                <span>Launch Operations Dashboard</span>
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          )}
        </div>
      </main>

      <footer className="relative z-10 border-t border-[#15233C]/80 px-6 py-4 text-center text-xs text-[#6E6A64]">
        Secured by Supabase Auth with Resend Custom SMTP · Multi-Tenant RLS Isolation
      </footer>
    </div>
  );
}
