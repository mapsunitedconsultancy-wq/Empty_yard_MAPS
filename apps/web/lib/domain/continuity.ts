// Pure domain rules for Excel continuity backup packs & imports (Task 4.4).
// Zero React, zero Supabase, zero Node-only imports — safe for browser, server & Vitest.

import { validateIsoContainer } from './iso6346';

export const CONTINUITY_TEMPLATE_VERSION = '1.0';
export const CONTINUITY_UUID_NAMESPACE = '6f4d3b8e-7a21-4c9a-9e3f-5a8b0c1d2e3f';

export const CONTINUITY_SHEETS = [
  'Release_Orders',
  'Gate_In',
  'Surveys',
  'Moves',
  'Gate_Out',
  'Cash_Receipts',
] as const;

export type ContinuitySheetName = (typeof CONTINUITY_SHEETS)[number];

export const SHEET_ORDER: Record<ContinuitySheetName, number> = {
  Release_Orders: 1,
  Gate_In: 2,
  Surveys: 3,
  Moves: 4,
  Gate_Out: 5,
  Cash_Receipts: 6,
};

export const BACKUP_DOC_PREFIXES = {
  GP_IN: 'GP-IN-BKP',
  GP_OUT: 'GP-OUT-BKP',
  EIR_IN: 'EIR-IN-BKP',
  EIR_OUT: 'EIR-OUT-BKP',
  RCPT: 'RCPT-BKP',
} as const;

export type BackupDocType = keyof typeof BACKUP_DOC_PREFIXES;

export interface BackupNumberRange {
  prefix: string;
  from: number;
  to: number;
}

export type BackupRangesMap = Partial<Record<BackupDocType, BackupNumberRange>>;

export const CONTINUITY_IN_TYPES = [
  'empty_return',
  'on_hire',
  'reposition_in',
  'factory_return',
  'other',
] as const;

export const CONTINUITY_GRADES = ['A', 'B', 'C', 'D'] as const;
export const CONTINUITY_CONDITIONS = ['Sound', 'Damaged'] as const;
export const CONTINUITY_CLEANLINESS = ['clean', 'needs_sweep', 'needs_wash', 'dirty'] as const;
export const CONTINUITY_FACES = ['front', 'rear', 'left', 'right', 'roof', 'floor', 'interior', 'door'] as const;
export const CONTINUITY_PAYMENT_MODES = ['cash', 'upi', 'card', 'neft', 'cheque'] as const;

export function formatBackupNumber(docType: BackupDocType, seqNo: number): string {
  return `${BACKUP_DOC_PREFIXES[docType]}-${String(Math.max(1, Math.trunc(seqNo))).padStart(4, '0')}`;
}

export function isBackupNumber(value: string | null | undefined): boolean {
  return /-BKP-\d+$/i.test((value ?? '').trim());
}

export function parseBackupNumberSeq(
  docType: BackupDocType,
  raw: string | null | undefined
): number | null {
  const cleaned = cleanPaperNo(raw);
  if (!cleaned) return null;
  const expectedPrefix = BACKUP_DOC_PREFIXES[docType];
  const m = cleaned.match(new RegExp(`^${expectedPrefix}-(\\d{4,})$`, 'i'));
  if (!m?.[1]) return null;
  const n = Number(m[1]);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

/** Trim, uppercase, and strip separators: "msku 483452-1" -> "MSKU4834521". */
export function cleanContainerNo(raw: string | null | undefined): string {
  return String(raw ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

/** Uppercase alphanumeric vehicle number: "gj-12 ab 1234" -> "GJ12AB1234". */
export function cleanTruckNo(raw: string | null | undefined): string {
  return String(raw ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

/** Normalize Indian mobile number to 10 digits (strips +91 / 91 / 0 / spaces / dashes). */
export function normalizeInMobile(raw: string | null | undefined): string | null {
  const digits = String(raw ?? '').replace(/\D/g, '');
  if (!digits) return null;
  if (digits.length === 10 && /^[6-9]/.test(digits)) return digits;
  if (digits.length === 11 && digits.startsWith('0') && /^[6-9]/.test(digits.slice(1))) {
    return digits.slice(1);
  }
  if (digits.length === 12 && digits.startsWith('91') && /^[6-9]/.test(digits.slice(2))) {
    return digits.slice(2);
  }
  return digits.length === 10 ? digits : null;
}

export function cleanPaperNo(raw: string | null | undefined): string | null {
  const s = String(raw ?? '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');
  return s || null;
}

export function cleanRupeesToPaise(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const s = String(raw).replace(/[₹,\s]/g, '').trim();
  if (!s) return null;
  const n = Number(s);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * 100);
}

export function parseBackupBool(raw: unknown): boolean {
  const s = String(raw ?? '').trim().toLowerCase();
  return s === 'yes' || s === 'y' || s === 'true' || s === '1' || s === 'હા';
}

/**
 * Parses `DD-MM-YYYY` (or ISO `YYYY-MM-DD`, or Excel Date object) + `HH:MM` (24h IST)
 * into a UTC ISO timestamptz string. Returns null if date/time is invalid.
 */
export function parseIstDateTimeToIso(
  rawDate: unknown,
  rawTime?: unknown
): string | null {
  let y = 0;
  let m = 0;
  let d = 0;
  let hh = 0;
  let mm = 0;

  if (rawDate instanceof Date && !Number.isNaN(rawDate.getTime())) {
    // ExcelJS returns Date values shifted to UTC midnight/time matching wall clock cells.
    y = rawDate.getUTCFullYear();
    m = rawDate.getUTCMonth() + 1;
    d = rawDate.getUTCDate();
    hh = rawDate.getUTCHours();
    mm = rawDate.getUTCMinutes();
  } else {
    const ds = String(rawDate ?? '').trim();
    if (!ds) return null;
    const dmy = ds.match(/^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{4})$/);
    const ymd = ds.match(/^(\d{4})[/.\-](\d{1,2})[/.\-](\d{1,2})(?:[T\s](\d{1,2}):(\d{2}))?/);
    if (dmy) {
      d = Number(dmy[1]);
      m = Number(dmy[2]);
      y = Number(dmy[3]);
    } else if (ymd) {
      y = Number(ymd[1]);
      m = Number(ymd[2]);
      d = Number(ymd[3]);
      if (ymd[4] !== undefined) hh = Number(ymd[4]);
      if (ymd[5] !== undefined) mm = Number(ymd[5]);
    } else {
      return null;
    }
  }

  if (rawTime !== undefined && rawTime !== null && rawTime !== '') {
    if (rawTime instanceof Date && !Number.isNaN(rawTime.getTime())) {
      hh = rawTime.getUTCHours();
      mm = rawTime.getUTCMinutes();
    } else if (typeof rawTime === 'number' && rawTime >= 0 && rawTime < 1) {
      // Excel fractional day (0.5 = 12:00)
      const totalMinutes = Math.round(rawTime * 24 * 60);
      hh = Math.floor(totalMinutes / 60) % 24;
      mm = totalMinutes % 60;
    } else {
      const ts = String(rawTime).trim();
      const tm = ts.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
      if (!tm) return null;
      hh = Number(tm[1]);
      mm = Number(tm[2]);
    }
  }

  if (m < 1 || m > 12 || d < 1 || d > 31 || hh < 0 || hh > 23 || mm < 0 || mm > 59) {
    return null;
  }

  // Validate real calendar day (e.g. reject 31-02-2026).
  const check = new Date(Date.UTC(y, m - 1, d));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) {
    return null;
  }

  const istIso = `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00+05:30`;
  const parsed = new Date(istIso);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString();
}

/** Deterministic IST date-only parser (`DD-MM-YYYY` or `YYYY-MM-DD`) -> `YYYY-MM-DD`. */
export function parseIstDateOnly(rawDate: unknown): string | null {
  const iso = parseIstDateTimeToIso(rawDate, '00:00');
  if (!iso) return null;
  const shifted = new Date(new Date(iso).getTime() + 5.5 * 3600_000);
  return shifted.toISOString().slice(0, 10);
}

/** Sort rows strictly by occurred_at -> sheet order -> row_no. */
export function sortImportRowsByTime<
  T extends { occurred_at?: string | null; sheet_order: number; row_no: number },
>(rows: T[]): T[] {
  return [...rows].sort((a, b) => {
    const ta = a.occurred_at ? new Date(a.occurred_at).getTime() : Number.MAX_SAFE_INTEGER;
    const tb = b.occurred_at ? new Date(b.occurred_at).getTime() : Number.MAX_SAFE_INTEGER;
    if (ta !== tb) return ta - tb;
    if (a.sheet_order !== b.sheet_order) return a.sheet_order - b.sheet_order;
    return a.row_no - b.row_no;
  });
}

// Pure compact SHA-1 for synchronous RFC 4122 UUID v5 across browser, edge & Node.
function rotl(x: number, n: number): number {
  return (x << n) | (x >>> (32 - n));
}

function sha1Bytes(data: Uint8Array): Uint8Array {
  let h0 = 0x67452301;
  let h1 = 0xefcdab89;
  let h2 = 0x98badcfe;
  let h3 = 0x10325476;
  let h4 = 0xc3d2e1f0;

  const bitLen = data.length * 8;
  const paddedLen = Math.ceil((data.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(data);
  padded[data.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  const w = new Int32Array(80);
  for (let i = 0; i < paddedLen; i += 64) {
    for (let j = 0; j < 16; j += 1) {
      w[j] = view.getInt32(i + j * 4, false);
    }
    for (let j = 16; j < 80; j += 1) {
      w[j] = rotl(w[j - 3]! ^ w[j - 8]! ^ w[j - 14]! ^ w[j - 16]!, 1);
    }
    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    for (let j = 0; j < 80; j += 1) {
      let f = 0;
      let k = 0;
      if (j < 20) {
        f = (b & c) | (~b & d);
        k = 0x5a827999;
      } else if (j < 40) {
        f = b ^ c ^ d;
        k = 0x6ed9eba1;
      } else if (j < 60) {
        f = (b & c) | (b & d) | (c & d);
        k = 0x8f1bbcdc;
      } else {
        f = b ^ c ^ d;
        k = 0xca62c1d6;
      }
      const temp = (rotl(a, 5) + f + e + k + w[j]!) | 0;
      e = d;
      d = c;
      c = rotl(b, 30);
      b = a;
      a = temp;
    }
    h0 = (h0 + a) | 0;
    h1 = (h1 + b) | 0;
    h2 = (h2 + c) | 0;
    h3 = (h3 + d) | 0;
    h4 = (h4 + e) | 0;
  }

  const out = new Uint8Array(20);
  const ov = new DataView(out.buffer);
  ov.setUint32(0, h0 >>> 0, false);
  ov.setUint32(4, h1 >>> 0, false);
  ov.setUint32(8, h2 >>> 0, false);
  ov.setUint32(12, h3 >>> 0, false);
  ov.setUint32(16, h4 >>> 0, false);
  return out;
}

function uuidToBytes(uuid: string): Uint8Array {
  const hex = uuid.replace(/-/g, '');
  const out = new Uint8Array(16);
  for (let i = 0; i < 16; i += 1) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function bytesToUuid(bytes: Uint8Array): string {
  const hex = Array.from(bytes.slice(0, 16))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

/** Deterministic RFC 4122 UUID v5 for idempotent backup import commands. */
export function deterministicCommandId(
  packId: string,
  sheet: string,
  rowNo: number,
  step: string,
  namespace: string = CONTINUITY_UUID_NAMESPACE
): string {
  const name = `${packId}:${sheet}:${rowNo}:${step}`;
  const nsBytes = uuidToBytes(namespace);
  const nameBytes = new TextEncoder().encode(name);
  const combined = new Uint8Array(nsBytes.length + nameBytes.length);
  combined.set(nsBytes);
  combined.set(nameBytes, nsBytes.length);
  const hash = sha1Bytes(combined).slice(0, 16);
  hash[6] = (hash[6]! & 0x0f) | 0x50; // version 5
  hash[8] = (hash[8]! & 0x3f) | 0x80; // variant 10xx
  return bytesToUuid(hash);
}

/**
 * Generates an Excel/LibreOffice conditional-formatting formula that returns TRUE
 * when `cellRef` is non-empty AND fails the ISO 6346 check-digit calculation.
 * Compatible with classic Excel (no LET / LAMBDA / XLOOKUP required).
 */
export function buildIso6346InvalidExcelFormula(cellRef: string): string {
  const norm = `SUBSTITUTE(SUBSTITUTE(UPPER(TRIM(${cellRef}))," ",""),"-","")`;
  const charValue = (pos: number) => {
    const ch = `MID(${norm},${pos},1)`;
    const code = `CODE(${ch})`;
    // Digits 0-9 -> 0..9; Letters A-Z -> ISO 6346 table skipping multiples of 11 (10,12,13,...,38)
    // Exact mapping via LOOKUP on 26 letters avoids nested IF limits in Excel 2010+/LibreOffice.
    const letterVal = `INDEX({10,12,13,14,15,16,17,18,19,20,21,23,24,25,26,27,28,29,30,31,32,34,35,36,37,38},${code}-64)`;
    return `IF(AND(${code}>=48,${code}<=57),${code}-48,${letterVal})`;
  };
  const terms: string[] = [];
  for (let i = 1; i <= 10; i += 1) {
    terms.push(`${charValue(i)}*${2 ** (i - 1)}`);
  }
  const sum = `(${terms.join('+')})`;
  const expected = `MOD(MOD(${sum},11),10)`;
  const formatOk = `AND(LEN(${norm})=11,CODE(MID(${norm},1,1))>=65,CODE(MID(${norm},1,1))<=90,CODE(MID(${norm},2,1))>=65,CODE(MID(${norm},2,1))<=90,CODE(MID(${norm},3,1))>=65,CODE(MID(${norm},3,1))<=90,CODE(MID(${norm},4,1))>=65,CODE(MID(${norm},4,1))<=90,ISNUMBER(VALUE(MID(${norm},5,7))))`;
  return `AND(LEN(TRIM(${cellRef}))>0,OR(NOT(${formatOk}),VALUE(MID(${norm},11,1))<>${expected}))`;
}

export interface ConflictChoice {
  code: string;
  label: string;
  needsInput?: 'slot' | 'ro' | 'master' | 'time' | 'container';
}

export interface ConflictMeta {
  title: string;
  description: string;
  choices: ConflictChoice[];
}

export const CONFLICT_META: Record<string, ConflictMeta> = {
  SLOT_TAKEN: {
    title: 'Yard slot already taken',
    description: 'Another container is currently placed in this slot and tier.',
    choices: [
      { code: 'use_suggested_slot', label: 'Use suggested free slot', needsInput: 'slot' },
      { code: 'flag_other_box', label: 'Keep & flag other box' },
      { code: 'send_handler', label: 'Send handler to verify' },
      { code: 'skip', label: 'Skip row' },
    ],
  },
  ALREADY_IN: {
    title: 'Container already inside yard',
    description: 'This container already has an open visit in the software.',
    choices: [
      { code: 'skip', label: 'Same visit — skip row' },
      { code: 'close_old_visit', label: 'Close missed gate-out & apply' },
    ],
  },
  NOT_IN_YARD: {
    title: 'Container not found in yard',
    description: 'No open visit exists for this container at the sheet time.',
    choices: [
      { code: 'apply_missing_gate_in', label: 'Apply missing gate-in first' },
      { code: 'fix_number', label: 'Fix container number', needsInput: 'container' },
      { code: 'skip', label: 'Skip row' },
    ],
  },
  RO_BALANCE: {
    title: 'Release order balance exhausted',
    description: 'This release order line has no remaining container quantity.',
    choices: [
      { code: 'pick_another_ro', label: 'Pick another release order', needsInput: 'ro' },
      { code: 'approve_exception', label: 'Record as exception (manager approval)' },
      { code: 'skip', label: 'Skip row' },
    ],
  },
  RO_EXPIRED: {
    title: 'Release order expired',
    description: 'The release order validity date is earlier than the sheet date.',
    choices: [
      { code: 'apply_with_note', label: 'Apply with supervisor note' },
      { code: 'skip', label: 'Skip row' },
    ],
  },
  OUT_OF_ORDER: {
    title: 'Event time out of sequence',
    description: 'This row time conflicts with an earlier or later movement for the same container.',
    choices: [
      { code: 'fix_time', label: 'Fix date / time', needsInput: 'time' },
      { code: 'apply_corrected_order', label: 'Apply in corrected order' },
      { code: 'skip', label: 'Skip row' },
    ],
  },
  ALSO_DONE_IN_APP: {
    title: 'Already recorded in the app',
    description: 'A matching gate or survey for this container was submitted within 2 hours.',
    choices: [
      { code: 'skip', label: 'Keep app entry — mark sheet duplicate' },
      { code: 'apply_anyway', label: 'Apply sheet row anyway' },
    ],
  },
  UNKNOWN_MASTER: {
    title: 'Unknown party / line / master value',
    description: 'A referenced value was not found in depot masters.',
    choices: [
      { code: 'create_master', label: 'Create from row' },
      { code: 'map_master', label: 'Map to existing master', needsInput: 'master' },
      { code: 'skip', label: 'Skip row' },
    ],
  },
  CHECK_DIGIT: {
    title: 'Invalid container check digit',
    description: 'Container number failed ISO 6346 check-digit validation.',
    choices: [
      { code: 'fix_number', label: 'Fix container number', needsInput: 'container' },
      { code: 'skip', label: 'Skip row' },
    ],
  },
  BAD_NUMBER: {
    title: 'Invalid or duplicate paper backup number',
    description: 'Paper number is outside this depot backup ranges or already used.',
    choices: [
      { code: 'skip', label: 'Skip row' },
    ],
  },
  BAD_TIME: {
    title: 'Invalid sheet time',
    description: 'Sheet time is in the future, before pack time minus 24h, or after upload time.',
    choices: [
      { code: 'fix_time', label: 'Fix date / time', needsInput: 'time' },
      { code: 'skip', label: 'Skip row' },
    ],
  },
};

export function validateBackupContainer(raw: string): { valid: boolean; normalized: string; message?: string } {
  const normalized = cleanContainerNo(raw);
  const res = validateIsoContainer(normalized);
  return { valid: res.valid, normalized, message: res.valid ? undefined : res.message };
}

export function formatBackupRef(appliedByName: string, sheet: string, rowNo: number): string {
  const who = appliedByName.trim() || 'Supervisor';
  return `entered from backup sheet by ${who} · sheet row ${sheet} ${rowNo}`;
}
