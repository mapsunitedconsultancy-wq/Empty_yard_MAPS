'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Delete, KeyRound, Smartphone } from 'lucide-react';
import { getSupabaseBrowserClient, isSupabaseConfigured } from '@/lib/supabase/client';

const DIGITS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];

export default function DevicePinUnlockPage() {
  const router = useRouter();
  const configured = isSupabaseConfigured();
  const [mode, setMode] = useState<'passkey' | 'shared'>('passkey');
  const [deviceId, setDeviceId] = useState('');
  const [userId, setUserId] = useState('');
  const [pin, setPin] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  function pushDigit(d: string) {
    setPin((prev) => (prev.length >= 6 ? prev : prev + d));
  }

  function backspace() {
    setPin((prev) => prev.slice(0, -1));
  }

  async function handleUnlock() {
    setMessage(null);
    if (!configured) {
      setMessage({ kind: 'error', text: 'Configure apps/web/.env.local before unlocking.' });
      return;
    }
    if (pin.length !== 6) {
      setMessage({ kind: 'error', text: 'Enter your full 6-digit passkey.' });
      return;
    }

    setSubmitting(true);
    try {
      const supabase = getSupabaseBrowserClient();

      if (mode === 'passkey') {
        const { data, error } = await supabase.rpc('verify_user_pin', { p_pin: pin });
        if (error) {
          setMessage({
            kind: 'error',
            text: 'Could not verify passkey. Sign in with email & password first or check database migrations.',
          });
          return;
        }
        const result = data as { status?: string; message?: string; full_name?: string } | null;
        if (result?.status === 'applied') {
          try {
            sessionStorage.setItem('eyp_surveyor_pin_ok', '1');
          } catch {
            // ignore storage errors
          }
          setMessage({ kind: 'ok', text: `Unlocked as ${result.full_name ?? 'Surveyor'}. Opening app…` });
          setPin('');
          router.push('/surveyor');
          return;
        }
        setMessage({
          kind: 'error',
          text: result?.message ?? 'Wrong 6-digit passkey. After 5 wrong tries, passkey locks for 15 minutes.',
        });
        setPin('');
        return;
      }

      if (!deviceId.trim() || !userId.trim()) {
        setMessage({ kind: 'error', text: 'Enter device UUID and operator user UUID.' });
        return;
      }

      const { data, error } = await supabase.rpc('device_unlock', {
        p_device_id: deviceId.trim(),
        p_user_id: userId.trim(),
        p_pin: pin,
      });

      if (error) {
        setMessage({ kind: 'error', text: 'Unable to reach server. Please try again.' });
        return;
      }

      const result = data as { status?: string; message?: string } | null;
      if (result?.status === 'applied') {
        setMessage({ kind: 'ok', text: 'Shared device unlocked for 12 hours.' });
        setPin('');
        return;
      }

      setMessage({
        kind: 'error',
        text: result?.message ?? 'Incorrect PIN. After 5 wrong tries, this account locks for 15 minutes.',
      });
      setPin('');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-[var(--bg-canvas)] p-4">
      <div className="w-full max-w-sm rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 shadow-sm">
        <div className="mb-4 flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#0A1628] text-[#E88B2A]">
            {mode === 'passkey' ? <KeyRound className="h-5 w-5" /> : <Smartphone className="h-5 w-5" />}
          </div>
          <div>
            <h1 className="font-display text-xl font-semibold text-[#0A1628]">
              {mode === 'passkey' ? '6-Digit Passkey' : 'Shared Device Unlock'}
            </h1>
            <p className="text-xs text-[var(--text-secondary)]">
              {mode === 'passkey' ? 'Quick unlock for signed-in surveyors' : 'Shared surveyor & handler tablets'}
            </p>
          </div>
        </div>

        <div className="mb-4 grid grid-cols-2 gap-1 rounded-xl border border-[var(--border-hairline)] bg-[#F4EFE6] p-1 text-xs font-semibold">
          <button
            type="button"
            onClick={() => {
              setMode('passkey');
              setMessage(null);
              setPin('');
            }}
            className={`h-9 rounded-lg transition ${
              mode === 'passkey' ? 'bg-[#0A1628] text-white' : 'text-slate-600'
            }`}
          >
            My 6-Digit Passkey
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('shared');
              setMessage(null);
              setPin('');
            }}
            className={`h-9 rounded-lg transition ${
              mode === 'shared' ? 'bg-[#0A1628] text-white' : 'text-slate-600'
            }`}
          >
            Shared Device
          </button>
        </div>

        <div className="space-y-3">
          {mode === 'shared' && (
            <>
              <input
                type="text"
                value={deviceId}
                onChange={(e) => setDeviceId(e.target.value)}
                placeholder="Device UUID"
                className="font-mono-code h-11 w-full rounded-xl border border-[var(--border-hairline)] bg-white px-3 text-xs outline-none focus:border-[#0A1628]"
              />
              <input
                type="text"
                value={userId}
                onChange={(e) => setUserId(e.target.value)}
                placeholder="Operator User UUID"
                className="font-mono-code h-11 w-full rounded-xl border border-[var(--border-hairline)] bg-white px-3 text-xs outline-none focus:border-[#0A1628]"
              />
            </>
          )}

          <div className="flex h-12 items-center justify-center gap-3 rounded-xl border border-[var(--border-hairline)] bg-[#F4EFE6]">
            {Array.from({ length: 6 }).map((_, idx) => (
              <span
                key={idx}
                className={`h-3.5 w-3.5 rounded-full transition ${
                  idx < pin.length ? 'bg-[#0A1628]' : 'bg-[#D3C8B8]'
                }`}
              />
            ))}
          </div>

          {message && (
            <div
              className={`rounded-xl border p-2.5 text-xs ${
                message.kind === 'ok'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border-red-200 bg-red-50 text-red-700'
              }`}
            >
              {message.text}
            </div>
          )}

          <div className="grid grid-cols-3 gap-2">
            {DIGITS.map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => pushDigit(d)}
                className="h-12 rounded-xl border border-[var(--border-hairline)] bg-white text-base font-semibold text-[#0A1628] active:bg-[#EDE6DA]"
              >
                {d}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setPin('')}
              className="h-12 rounded-xl border border-[var(--border-hairline)] bg-white text-xs font-medium text-[var(--text-secondary)] active:bg-[#EDE6DA]"
            >
              Clear
            </button>
            <button
              type="button"
              onClick={() => pushDigit('0')}
              className="h-12 rounded-xl border border-[var(--border-hairline)] bg-white text-base font-semibold text-[#0A1628] active:bg-[#EDE6DA]"
            >
              0
            </button>
            <button
              type="button"
              onClick={backspace}
              aria-label="Backspace"
              className="flex h-12 items-center justify-center rounded-xl border border-[var(--border-hairline)] bg-white text-[#0A1628] active:bg-[#EDE6DA]"
            >
              <Delete className="h-5 w-5" />
            </button>
          </div>

          <button
            type="button"
            disabled={submitting || pin.length !== 6}
            onClick={() => void handleUnlock()}
            className="h-12 w-full rounded-xl bg-[#E88B2A] text-sm font-semibold text-[#0A1628] transition hover:bg-[#d67c1f] disabled:opacity-60"
          >
            {submitting ? 'Verifying…' : mode === 'passkey' ? 'Unlock Surveyor App' : 'Unlock Device'}
          </button>
        </div>

        <div className="mt-4 flex items-center justify-between text-xs text-[var(--text-secondary)]">
          <Link href="/login" className="hover:text-[#0A1628] hover:underline">
            Email sign-in
          </Link>
          <Link href="/surveyor" className="hover:text-[#0A1628] hover:underline">
            Open Surveyor App
          </Link>
        </div>
      </div>
    </main>
  );
}
