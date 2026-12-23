// Pure ISO 6346 container number, GSTIN, and Indian truck plate rules.
// Mirror of Postgres app.iso6346_valid, app.gstin_valid, and app.normalize_truck_no.

const ISO_LETTER_VALUES: Record<string, number> = {
  A: 10, B: 12, C: 13, D: 14, E: 15, F: 16, G: 17, H: 18, I: 19,
  J: 20, K: 21, L: 23, M: 24, N: 25, O: 26, P: 27, Q: 28, R: 29,
  S: 30, T: 31, U: 32, V: 34, W: 35, X: 36, Y: 37, Z: 38,
};

export interface IsoValidationResult {
  valid: boolean;
  normalized: string;
  formatted: string;
  ownerCode: string | null;
  expectedDigit: number | null;
  actualDigit: number | null;
  message: string;
}

export function normalizeContainerNo(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/** Display helper matching AI Studio design: `MSKU 483452 1`. */
export function formatContainerNo(raw: string): string {
  const clean = normalizeContainerNo(raw);
  if (clean.length <= 4) return clean;
  if (clean.length <= 10) return `${clean.slice(0, 4)} ${clean.slice(4)}`;
  return `${clean.slice(0, 4)} ${clean.slice(4, 10)} ${clean.slice(10, 11)}`;
}

export function computeIsoCheckDigit(prefix10: string): {
  digit: number | null;
  remainder: number;
} {
  const clean = normalizeContainerNo(prefix10);
  if (clean.length < 10) return { digit: null, remainder: -1 };

  let sum = 0;
  for (let i = 0; i < 10; i++) {
    const ch = clean.charAt(i);
    let val: number;
    if (i < 4) {
      const mapped = ISO_LETTER_VALUES[ch];
      if (mapped === undefined) return { digit: null, remainder: -1 };
      val = mapped;
    } else {
      if (ch < '0' || ch > '9') return { digit: null, remainder: -1 };
      val = Number(ch);
    }
    sum += val * 2 ** i;
  }

  const remainder = sum % 11;
  return { digit: remainder === 10 ? 0 : remainder, remainder };
}

export function validateIsoContainer(raw: string): IsoValidationResult {
  const clean = normalizeContainerNo(raw);
  if (clean.length !== 11) {
    return {
      valid: false,
      normalized: clean,
      formatted: formatContainerNo(clean),
      ownerCode: clean.length >= 4 && /^[A-Z]{4}/.test(clean) ? clean.slice(0, 4) : null,
      expectedDigit: null,
      actualDigit: null,
      message: clean.length < 11 ? 'Enter 4 letters + 7 digits' : 'Must be 11 characters',
    };
  }

  if (!/^[A-Z]{4}[0-9]{7}$/.test(clean)) {
    return {
      valid: false,
      normalized: clean,
      formatted: formatContainerNo(clean),
      ownerCode: null,
      expectedDigit: null,
      actualDigit: null,
      message: 'Format must be 4 uppercase letters followed by 7 digits',
    };
  }

  const { digit } = computeIsoCheckDigit(clean.slice(0, 10));
  const actual = Number(clean.charAt(10));
  if (digit === null || Number.isNaN(actual)) {
    return {
      valid: false,
      normalized: clean,
      formatted: formatContainerNo(clean),
      ownerCode: null,
      expectedDigit: null,
      actualDigit: null,
      message: 'Invalid ISO 6346 format',
    };
  }

  const valid = digit === actual;
  return {
    valid,
    normalized: clean,
    formatted: formatContainerNo(clean),
    ownerCode: clean.slice(0, 4),
    expectedDigit: digit,
    actualDigit: actual,
    message: valid ? 'Check digit valid' : `Check digit should be ${digit}`,
  };
}

export function normalizeTruckNo(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

export function isValidGstin(raw: string): boolean {
  return GSTIN_REGEX.test(raw.trim().toUpperCase());
}

export function getGstinStateCode(gstin: string | null | undefined): string | null {
  if (!gstin) return null;
  const clean = gstin.trim().toUpperCase();
  if (!GSTIN_REGEX.test(clean)) return null;
  return clean.slice(0, 2);
}
