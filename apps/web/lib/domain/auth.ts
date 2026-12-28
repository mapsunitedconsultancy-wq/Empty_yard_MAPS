// Pure login-ID helpers so depot staff can sign in with a short User ID (e.g. "dinesh")
// or a full email address. Zero React, zero Supabase.

export const LOCAL_LOGIN_DOMAIN = 'users.mapsecy.local';

/**
 * Convert a User ID or email into the canonical email stored in Supabase Auth.
 * - "ops@mapsecy.in" -> "ops@mapsecy.in"
 * - "Dinesh" -> "dinesh@users.mapsecy.local"
 * - "Surveyor_01" -> "surveyor_01@users.mapsecy.local"
 */
export function normalizeLoginIdToEmail(raw: string): string {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return '';
  if (trimmed.includes('@')) return trimmed;
  const safe = trimmed.replace(/[^a-z0-9._-]/g, '');
  if (!safe) return '';
  return `${safe}@${LOCAL_LOGIN_DOMAIN}`;
}

/**
 * Strip the synthetic local domain when showing a short User ID to operators.
 */
export function formatDisplayLoginId(email: string): string {
  const trimmed = email.trim().toLowerCase();
  const suffix = `@${LOCAL_LOGIN_DOMAIN}`;
  if (trimmed.endsWith(suffix)) {
    return trimmed.slice(0, -suffix.length);
  }
  return trimmed;
}

/** True when the email is a synthetic local staff ID with no real email inbox. */
export function isSyntheticStaffEmail(email: string | null | undefined): boolean {
  const trimmed = (email ?? '').trim().toLowerCase();
  return Boolean(trimmed) && trimmed.endsWith(`@${LOCAL_LOGIN_DOMAIN}`);
}

/** Strip non-digits and validate a 6- or 8-digit Supabase email OTP token. */
export function validateOtpToken(raw: string): {
  valid: boolean;
  token: string;
  message: string;
} {
  const token = (raw ?? '').replace(/\D/g, '');
  if (token.length !== 6 && token.length !== 8) {
    return {
      valid: false,
      token,
      message: 'Enter the complete 6-digit (or 8-digit) verification code sent to your email.',
    };
  }
  return { valid: true, token, message: 'Valid OTP code' };
}

export interface MtrOption {
  code: string;
  name: string;
  portLabel: string;
  city: string;
  stateCode: string;
  stateName: string;
}

/** Single active MTR for now; add future MTR terminals here without changing UI logic. */
export const MTR_OPTIONS: readonly MtrOption[] = [
  {
    code: 'OG-MUNDRA',
    name: 'Ocean Gate',
    portLabel: 'Mundra Port (INMUN1)',
    city: 'Mundra',
    stateCode: '24',
    stateName: 'Gujarat',
  },
] as const;

export const INDIAN_STATES: readonly { code: string; name: string }[] = [
  { code: '24', name: 'Gujarat' },
  { code: '27', name: 'Maharashtra' },
  { code: '33', name: 'Tamil Nadu' },
  { code: '19', name: 'West Bengal' },
  { code: '29', name: 'Karnataka' },
  { code: '32', name: 'Kerala' },
  { code: '37', name: 'Andhra Pradesh' },
  { code: '36', name: 'Telangana' },
  { code: '07', name: 'Delhi' },
  { code: '06', name: 'Haryana' },
  { code: '08', name: 'Rajasthan' },
  { code: '09', name: 'Uttar Pradesh' },
  { code: '21', name: 'Odisha' },
  { code: '23', name: 'Madhya Pradesh' },
  { code: '30', name: 'Goa' },
  { code: '03', name: 'Punjab' },
] as const;

export function validateEmail(email: string): { isValid: boolean; message: string } {
  const clean = email.trim().toLowerCase();
  if (!clean) return { isValid: false, message: 'Email address is required.' };
  const regex = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
  if (!regex.test(clean)) {
    return { isValid: false, message: 'Enter a valid email address (e.g. admin@youryard.in).' };
  }
  return { isValid: true, message: 'Valid email address' };
}

export function normalizePhoneIN(phone: string): string {
  const clean = phone.trim().replace(/[\s\-()]/g, '');
  if (clean.startsWith('+91')) return clean;
  if (clean.startsWith('91') && clean.length === 12) return `+${clean}`;
  if (clean.length === 10) return `+91${clean}`;
  return clean.startsWith('+') ? clean : `+91${clean}`;
}

export function validatePhoneIN(phone: string): {
  isValid: boolean;
  message: string;
  normalized: string;
} {
  const normalized = normalizePhoneIN(phone);
  if (!/^\+91[6-9]\d{9}$/.test(normalized)) {
    return {
      isValid: false,
      normalized,
      message: 'Enter a valid 10-digit Indian mobile number starting with 6, 7, 8, or 9.',
    };
  }
  return { isValid: true, normalized, message: 'Valid Indian mobile number' };
}

export function calculateGstinCheckDigit(first14Chars: string): string {
  const chars = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const clean = first14Chars.trim().toUpperCase();
  if (clean.length !== 14) return '';
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const ch = clean.charAt(i);
    const cp = chars.indexOf(ch);
    if (cp === -1) return '';
    const factor = i % 2 === 0 ? 1 : 2;
    const prod = cp * factor;
    sum += Math.floor(prod / 36) + (prod % 36);
  }
  const rem = sum % 36;
  return chars.charAt((36 - rem) % 36);
}

export function validateGstin(gstin: string): {
  isValid: boolean;
  message: string;
  stateCode?: string;
  pan?: string;
  expectedCheckDigit?: string;
} {
  const clean = gstin.trim().toUpperCase();
  if (!clean) return { isValid: false, message: 'GSTIN is required.' };
  if (clean.length !== 15) {
    return {
      isValid: false,
      message: `GSTIN must be 15 characters (currently ${clean.length}).`,
    };
  }
  if (!/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(clean)) {
    return {
      isValid: false,
      message: 'Invalid GSTIN format (expected e.g. 24AARCM6698J1ZK).',
    };
  }
  const expected = calculateGstinCheckDigit(clean.slice(0, 14));
  if (clean.charAt(14) !== expected) {
    return {
      isValid: false,
      stateCode: clean.slice(0, 2),
      pan: clean.slice(2, 12),
      expectedCheckDigit: expected,
      message: `Invalid GSTIN checksum: 15th character '${clean.charAt(14)}' should be '${expected}'.`,
    };
  }
  return {
    isValid: true,
    stateCode: clean.slice(0, 2),
    pan: clean.slice(2, 12),
    message: 'Valid Indian GSTIN',
  };
}

export function validatePan(pan: string): { isValid: boolean; message: string } {
  const clean = pan.trim().toUpperCase();
  if (!clean) return { isValid: false, message: 'PAN is required.' };
  if (!/^[A-Z]{5}\d{4}[A-Z]$/.test(clean)) {
    return { isValid: false, message: 'PAN must be 5 letters + 4 digits + 1 letter (e.g. AARCM6698J).' };
  }
  return { isValid: true, message: 'Valid PAN' };
}

export interface PasswordCriterion {
  label: string;
  met: boolean;
}

export function evaluatePasswordStrength(
  password: string,
  confirmPassword: string
): { valid: boolean; criteria: PasswordCriterion[] } {
  const criteria: PasswordCriterion[] = [
    { label: 'At least 8 characters', met: password.length >= 8 },
    { label: 'Contains a number', met: /\d/.test(password) },
    { label: 'Contains uppercase letter', met: /[A-Z]/.test(password) },
    { label: 'Passwords match', met: Boolean(password && password === confirmPassword) },
  ];
  return {
    valid: criteria.every((c) => c.met),
    criteria,
  };
}
