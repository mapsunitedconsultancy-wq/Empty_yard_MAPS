'use client';

import React, { useEffect, useRef } from 'react';

/**
 * Split numeric OTP input boxes (6 digits default for Resend/Supabase SMTP,
 * automatically expanding to 8 digits if a user pastes an 8-digit code).
 */
export function OtpInput({
  value,
  onChange,
  length = 6,
  autoFocus = true,
  disabled = false,
  variant = 'dark',
}: {
  value: string;
  onChange: (next: string) => void;
  length?: 6 | 8;
  autoFocus?: boolean;
  disabled?: boolean;
  variant?: 'dark' | 'adaptive';
}) {
  const inputRefs = useRef<(HTMLInputElement | null)[]>([]);
  const displayLen: 6 | 8 = value.length > 6 ? 8 : length;
  const digits = Array.from({ length: displayLen }, (_, i) => value[i] ?? '');
  const splitAt = displayLen === 8 ? 4 : 3;

  useEffect(() => {
    if (!autoFocus || disabled) return;
    const t = window.setTimeout(() => {
      inputRefs.current[0]?.focus();
    }, 120);
    return () => window.clearTimeout(t);
  }, [autoFocus, disabled]);

  function updateAt(index: number, raw: string) {
    const cleaned = raw.replace(/\D/g, '');
    const arr = Array.from({ length: displayLen }, (_, i) => value[i] ?? '');
    if (!cleaned) {
      arr[index] = '';
      onChange(arr.join(''));
      return;
    }
    arr[index] = cleaned.charAt(cleaned.length - 1);
    onChange(arr.join(''));
    if (index < displayLen - 1) {
      inputRefs.current[index + 1]?.focus();
    }
  }

  function handleKeyDown(index: number, e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Backspace' && !digits[index] && index > 0) {
      inputRefs.current[index - 1]?.focus();
    } else if (e.key === 'ArrowLeft' && index > 0) {
      inputRefs.current[index - 1]?.focus();
    } else if (e.key === 'ArrowRight' && index < displayLen - 1) {
      inputRefs.current[index + 1]?.focus();
    }
  }

  function handlePaste(e: React.ClipboardEvent<HTMLInputElement>) {
    e.preventDefault();
    const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 8);
    if (!pasted) return;
    const nextLen = pasted.length > 6 ? 8 : displayLen;
    const next = pasted.slice(0, nextLen);
    onChange(next);
    window.setTimeout(() => {
      inputRefs.current[Math.min(next.length, nextLen - 1)]?.focus();
    }, 20);
  }

  const renderBox = (idx: number) => (
    <input
      key={idx}
      ref={(el) => {
        inputRefs.current[idx] = el;
      }}
      type="text"
      inputMode="numeric"
      autoComplete={idx === 0 ? 'one-time-code' : 'off'}
      maxLength={1}
      disabled={disabled}
      value={digits[idx] ?? ''}
      onChange={(e) => updateAt(idx, e.target.value)}
      onKeyDown={(e) => handleKeyDown(idx, e)}
      onPaste={handlePaste}
      aria-label={`Verification code digit ${idx + 1}`}
      className={
        variant === 'adaptive'
          ? 'font-mono-code h-12 w-10 rounded-xl border-2 border-[#D5CEC2] bg-white text-center text-lg font-bold text-[#0A1628] shadow-inner transition-colors focus:border-[#E88B2A] focus:outline-none disabled:opacity-50 sm:h-14 sm:w-12 sm:text-xl dark:border-slate-700 dark:bg-slate-800 dark:text-white'
          : 'font-mono-code h-12 w-10 rounded-xl border-2 border-[#21375B] bg-[#081220] text-center text-lg font-bold text-[#F4EFE6] shadow-inner transition-colors focus:border-[#E88B2A] focus:outline-none disabled:opacity-50 sm:h-14 sm:w-12 sm:text-xl'
      }
    />
  );

  return (
    <div className="flex items-center justify-center gap-1.5 sm:gap-2">
      {Array.from({ length: splitAt }, (_, i) => renderBox(i))}
      <span
        className={
          variant === 'adaptive'
            ? 'px-0.5 text-lg font-bold text-slate-400 dark:text-slate-500'
            : 'px-0.5 text-lg font-bold text-[#6E6A64]'
        }
        aria-hidden="true"
      >
        -
      </span>
      {Array.from({ length: displayLen - splitAt }, (_, i) => renderBox(i + splitAt))}
    </div>
  );
}
