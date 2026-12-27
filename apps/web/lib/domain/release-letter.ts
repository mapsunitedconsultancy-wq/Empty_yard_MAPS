// Pure Release Letter domain rules, formatting, pagination, and paste validation.
// Zero React, zero Supabase — safe for client previews, API routes, and Vitest.

import { formatContainerNo, normalizeContainerNo, validateIsoContainer } from './iso6346';

export type ReleaseLetterStatus = 'draft' | 'issued' | 'partly_out' | 'completed' | 'cancelled';
export type LetterheadKind = 'company' | 'line';

export type ReleaseLetterRefusalCode =
  | 'BAD_CHECK_DIGIT'
  | 'NOT_IN_YARD'
  | 'NOT_GATED_IN'
  | 'ON_HOLD'
  | 'ON_OTHER_LETTER'
  | 'ALLOCATED_ELSEWHERE'
  | 'DUPLICATE'
  | 'NO_CONTAINERS'
  | 'MISSING_PARTY';

export interface ReleaseLetterSettings {
  defaultLetterheadKind: LetterheadKind;
  defaultToName: string;
  defaultToAddress: string;
  bodyTemplate: string;
  closingText: string;
  signatoryName: string;
  signatoryDesignation: string;
  stampDataUrl: string | null;
  signatureDataUrl: string | null;
  showLocationDefault: boolean;
  createReleaseOrderDefault: boolean;
  printRefLine: boolean;
  allowDamagedBoxes: boolean;
  defaultValidityDays: number;
  typeCodeMap: Record<string, string>;
}

export const DEFAULT_RL_BODY_TEMPLATE =
  'We hereby authorize the release of the empty containers listed below to {release_to}. We confirm that all charges related to the movement of these empty containers shall be borne by {charges_by} and charged to their account.';

export const DEFAULT_RL_CLOSING_TEXT = 'Thank you for your cooperation.';

export const DEFAULT_TYPE_SHORT_CODE_MAP: Record<string, string> = {
  '20GP': '20DC',
  '40GP': '40DC',
  '40HC': '40HC',
  '45HC': '45HC',
  '20RF': '20RF',
  '40RF': '40RH',
  '40RH': '40RH',
  '20OT': '20OT',
  '40OT': '40OT',
  '20FR': '20FR',
  '40FR': '40FR',
  '20TK': '20TK',
};

export const RL_TYPE_KEYS = Object.keys(DEFAULT_TYPE_SHORT_CODE_MAP);

export const RL_PAGE1_MAX_ROWS = 18;
export const RL_CONT_PAGE_MAX_ROWS = 30;

export const DEFAULT_RELEASE_LETTER_SETTINGS: ReleaseLetterSettings = {
  defaultLetterheadKind: 'company',
  defaultToName: '',
  defaultToAddress: '',
  bodyTemplate: DEFAULT_RL_BODY_TEMPLATE,
  closingText: DEFAULT_RL_CLOSING_TEXT,
  signatoryName: '',
  signatoryDesignation: 'Authorised Signatory',
  stampDataUrl: null,
  signatureDataUrl: null,
  showLocationDefault: false,
  createReleaseOrderDefault: true,
  printRefLine: true,
  allowDamagedBoxes: false,
  defaultValidityDays: 7,
  typeCodeMap: { ...DEFAULT_TYPE_SHORT_CODE_MAP },
};

const MR_STATUSES = new Set([
  'Awaiting estimate',
  'Estimate sent',
  'Under repair',
  'Awaiting re-inspection',
]);

const WAITING_AT_GATE_STATUSES = new Set([
  'Pre-advised',
  'At gate',
  'Awaiting survey',
  'Pending survey',
  'Pending from Surveyor',
  'Surveyed',
  'Awaiting placement',
]);

const NON_YARD_STATUSES = new Set([
  'Out',
  'Cancelled',
  'Missed gate-out',
]);

/** Clean optional text so "undefined", "null", and "NaN" never appear on an external letter. */
export function cleanOptionalText(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'number' && !Number.isFinite(val)) return '';
  const s = String(val).trim();
  if (!s || s === 'undefined' || s === 'null' || s === 'NaN') return '';
  return s;
}

/** Merge persisted depots.settings.release_letter safely with defaults. */
export function normalizeReleaseLetterSettings(raw: unknown): ReleaseLetterSettings {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const rawMap =
    obj.typeCodeMap && typeof obj.typeCodeMap === 'object'
      ? (obj.typeCodeMap as Record<string, unknown>)
      : obj.type_code_map && typeof obj.type_code_map === 'object'
        ? (obj.type_code_map as Record<string, unknown>)
        : {};

  const typeCodeMap: Record<string, string> = { ...DEFAULT_TYPE_SHORT_CODE_MAP };
  for (const key of RL_TYPE_KEYS) {
    const val = cleanOptionalText(rawMap[key]);
    if (val) typeCodeMap[key] = val.toUpperCase();
  }

  const rawValidity = Number(obj.defaultValidityDays ?? obj.default_validity_days ?? 7);
  const defaultValidityDays =
    Number.isFinite(rawValidity) && rawValidity >= 0 ? Math.min(90, Math.round(rawValidity)) : 7;

  const lh = cleanOptionalText(obj.defaultLetterheadKind ?? obj.default_letterhead_kind).toLowerCase();
  const stampRaw = cleanOptionalText(obj.stampDataUrl ?? obj.stamp_data_url);
  const sigRaw = cleanOptionalText(obj.signatureDataUrl ?? obj.signature_data_url);

  return {
    defaultLetterheadKind: lh === 'line' ? 'line' : 'company',
    defaultToName: cleanOptionalText(obj.defaultToName ?? obj.default_to_name),
    defaultToAddress: cleanOptionalText(obj.defaultToAddress ?? obj.default_to_address),
    bodyTemplate:
      cleanOptionalText(obj.bodyTemplate ?? obj.body_template) || DEFAULT_RL_BODY_TEMPLATE,
    closingText:
      cleanOptionalText(obj.closingText ?? obj.closing_text) || DEFAULT_RL_CLOSING_TEXT,
    signatoryName: cleanOptionalText(obj.signatoryName ?? obj.signatory_name),
    signatoryDesignation:
      cleanOptionalText(obj.signatoryDesignation ?? obj.signatory_designation) ||
      'Authorised Signatory',
    stampDataUrl: stampRaw.startsWith('data:image/') ? stampRaw : null,
    signatureDataUrl: sigRaw.startsWith('data:image/') ? sigRaw : null,
    showLocationDefault: Boolean(obj.showLocationDefault ?? obj.show_location_default ?? false),
    createReleaseOrderDefault:
      obj.createReleaseOrderDefault !== undefined
        ? Boolean(obj.createReleaseOrderDefault)
        : obj.create_release_order_default !== undefined
          ? Boolean(obj.create_release_order_default)
          : true,
    printRefLine:
      obj.printRefLine !== undefined
        ? Boolean(obj.printRefLine)
        : obj.print_ref_line !== undefined
          ? Boolean(obj.print_ref_line)
          : true,
    allowDamagedBoxes: Boolean(obj.allowDamagedBoxes ?? obj.allow_damaged_boxes ?? false),
    defaultValidityDays,
    typeCodeMap,
  };
}

/**
 * Normalize ISO 6346 type codes (22G1, 45G1, 45R1, etc.) or commercial labels
 * into canonical commercial keys used by the Release Letter type mapping.
 */
export function normalizeCommercialContainerType(
  isoOrType: string | null | undefined,
  sizeFt?: number | null
): string {
  const code = cleanOptionalText(isoOrType).toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!code) {
    if (sizeFt === 45) return '45HC';
    if (sizeFt === 40) return '40HC';
    return '20GP';
  }

  // Already a commercial key
  if (code in DEFAULT_TYPE_SHORT_CODE_MAP || code === '20DC' || code === '40DC') {
    if (code === '20DC') return '20GP';
    if (code === '40DC') return '40GP';
    return code;
  }

  // ISO 6346 4-character codes
  if (code === '22G1' || code === '22G0' || code.startsWith('20G') || code.startsWith('22G')) return '20GP';
  if (code === '42G1' || code === '42G0' || code.startsWith('40G') || code.startsWith('42G')) return '40GP';
  if (code === '45G1' || code === '45G0' || code.startsWith('45G')) return '40HC';
  if (code === 'L5G1' || code.startsWith('L5G') || code.startsWith('45H')) return '45HC';
  if (code.startsWith('22R') || code.startsWith('20R')) return '20RF';
  if (code.startsWith('42R') || code.startsWith('40R')) return '40RF';
  if (code.startsWith('45R')) return '40RH';
  if (code.startsWith('22U') || code.startsWith('20U')) return '20OT';
  if (code.startsWith('42U') || code.startsWith('45U') || code.startsWith('40U')) return '40OT';
  if (code.startsWith('22P') || code.startsWith('20P')) return '20FR';
  if (code.startsWith('42P') || code.startsWith('45P') || code.startsWith('40P')) return '40FR';
  if (code.startsWith('22T') || code.startsWith('20T')) return '20TK';

  if (code === '20') return '20GP';
  if (code === '40') return '40GP';
  if (code === '45') return '45HC';

  return code;
}

/** Map ISO/commercial container type to Release Letter printed short code (e.g. 20GP -> 20DC). */
export function mapContainerTypeToShortCode(
  isoOrType: string | null | undefined,
  customMap?: Record<string, string>,
  sizeFt?: number | null
): string {
  const commercial = normalizeCommercialContainerType(isoOrType, sizeFt);
  const custom = customMap ? cleanOptionalText(customMap[commercial]) : '';
  if (custom) return custom.toUpperCase();
  return DEFAULT_TYPE_SHORT_CODE_MAP[commercial] ?? commercial;
}

/** Substitute {release_to}, {charges_by}, {line}, {count}, and {depot} cleanly. */
export function renderReleaseLetterBody(
  template: string,
  vars: {
    release_to?: string | null;
    charges_by?: string | null;
    line?: string | null;
    count?: number;
    depot?: string | null;
  }
): string {
  const src = cleanOptionalText(template) || DEFAULT_RL_BODY_TEMPLATE;
  const releaseTo = cleanOptionalText(vars.release_to);
  const chargesBy = cleanOptionalText(vars.charges_by) || releaseTo;
  const line = cleanOptionalText(vars.line);
  const depot = cleanOptionalText(vars.depot);
  const count = Number.isFinite(vars.count) ? String(vars.count) : '0';

  return src
    .replace(/\{release_to\}/g, releaseTo)
    .replace(/\{charges_by\}/g, chargesBy)
    .replace(/\{line\}/g, line)
    .replace(/\{count\}/g, count)
    .replace(/\{depot\}/g, depot)
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\s+\./g, '.')
    .trim();
}

export function buildReleaseLetterSubject(releaseTo: string | null | undefined): string {
  const party = cleanOptionalText(releaseTo);
  return party ? `Release of Empty Containers to ${party}` : 'Release of Empty Containers';
}

/** Format YYYY-MM-DD or ISO timestamp strictly in Asia/Kolkata as DD-MM-YYYY (or '' if absent). */
export function formatIstDdMmYyyy(isoOrDate: string | Date | null | undefined): string {
  const raw = isoOrDate instanceof Date ? isoOrDate.toISOString() : cleanOptionalText(isoOrDate);
  if (!raw) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const [yyyy, mm, dd] = raw.split('-');
    return `${dd}-${mm}-${yyyy}`;
  }
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).formatToParts(d);
  const dd = parts.find((p) => p.type === 'day')?.value ?? '';
  const mm = parts.find((p) => p.type === 'month')?.value ?? '';
  const yyyy = parts.find((p) => p.type === 'year')?.value ?? '';
  return dd && mm && yyyy ? `${dd}-${mm}-${yyyy}` : '';
}

/** Compute YYYY-MM-DD in IST offset by N days from base YYYY-MM-DD or today. */
export function addIstDays(baseDateYmd: string, days: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(cleanOptionalText(baseDateYmd));
  const baseMs = match
    ? Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
    : Date.now() + 330 * 60 * 1000;
  const target = new Date(baseMs + Math.round(days) * 86_400_000);
  const y = target.getUTCFullYear();
  const m = String(target.getUTCMonth() + 1).padStart(2, '0');
  const d = String(target.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function summarizeContainerTypeCounts(types: string[]): string {
  const cleaned = types.map((t) => cleanOptionalText(t).toUpperCase()).filter(Boolean);
  const total = cleaned.length;
  if (total === 0) return '0 containers';
  const counts = new Map<string, number>();
  for (const t of cleaned) {
    counts.set(t, (counts.get(t) ?? 0) + 1);
  }
  const breakdown = Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([code, n]) => `${n} × ${code}`)
    .join(', ');
  return `${total} ${total === 1 ? 'container' : 'containers'} (${breakdown})`;
}

export function formatBoxesTableSummary(types: string[]): string {
  const cleaned = types.map((t) => cleanOptionalText(t).toUpperCase()).filter(Boolean);
  if (cleaned.length === 0) return '0';
  const counts = new Map<string, number>();
  for (const t of cleaned) {
    counts.set(t, (counts.get(t) ?? 0) + 1);
  }
  const breakdown = Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([code, n]) => `${n}×${code}`)
    .join(' ');
  return `${cleaned.length} · ${breakdown}`;
}

/** Paginate equipment rows: max 18 on Page 1, max 30 per continuation page. */
export function paginateReleaseLetterLines<T>(
  lines: T[],
  page1Max: number = RL_PAGE1_MAX_ROWS,
  nextMax: number = RL_CONT_PAGE_MAX_ROWS
): T[][] {
  if (lines.length === 0) return [[]];
  const pages: T[][] = [];
  pages.push(lines.slice(0, page1Max));
  let offset = page1Max;
  while (offset < lines.length) {
    pages.push(lines.slice(offset, offset + nextMax));
    offset += nextMax;
  }
  return pages;
}

/** Build required download filename: RL-2612-0007_Release_to_<party>.pdf */
export function buildReleaseLetterFilename(
  letterNo: string | null | undefined,
  releaseToName: string | null | undefined
): string {
  const safeNo = cleanOptionalText(letterNo).replace(/[^A-Za-z0-9_-]/g, '_') || 'RL-DRAFT';
  const safeParty =
    cleanOptionalText(releaseToName)
      .replace(/[^A-Za-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 48) || 'Party';
  return `${safeNo}_Release_to_${safeParty}.pdf`;
}

export function computeDerivedLetterStatus(
  currentStatus: ReleaseLetterStatus,
  totalLines: number,
  gatedOutLines: number
): ReleaseLetterStatus {
  if (currentStatus === 'cancelled' || currentStatus === 'draft') return currentStatus;
  if (totalLines > 0 && gatedOutLines >= totalLines) return 'completed';
  if (gatedOutLines > 0) return 'partly_out';
  return 'issued';
}

export interface YardCandidateBox {
  visitId: string;
  containerId: string;
  containerNo: string;
  isoCode: string | null;
  sizeFt: number | null;
  lineId: string | null;
  lineName: string | null;
  grade: string | null;
  status: string;
  holdReason: string | null;
  outAt: string | null;
  slotCode: string | null;
  tier: number | null;
  blockCode: string | null;
  hasActiveHoldFlag?: boolean;
  activeLetterId?: string | null;
  activeLetterNo?: string | null;
  allocatedRoId?: string | null;
  allocatedRoNo?: string | null;
  gateInDone?: boolean;
}

/** True when a visit is still waiting at Gate In / Pending from Surveyor (not placed Empty In). */
export function isBoxWaitingAtGate(box: {
  outAt?: string | null;
  status?: string | null;
  slotCode?: string | null;
  gateInDone?: boolean;
}): boolean {
  if (box.outAt) return false;
  const st = cleanOptionalText(box.status);
  if (NON_YARD_STATUSES.has(st)) return false;
  if (WAITING_AT_GATE_STATUSES.has(st)) return true;
  if (box.gateInDone === false) return true;
  if (box.slotCode === null || box.slotCode === undefined) {
    // Only flag missing slot if explicitly checking candidate objects with slotCode key
    return 'slotCode' in box;
  }
  return false;
}

/** Human explanation when the Empty In picker shows 0 eligible containers. */
export function summarizeEmptyPickerReason(
  candidates: YardCandidateBox[],
  opts: { currentLetterId?: string | null; moveAllocated?: boolean; allowDamaged?: boolean } = {}
): string {
  const byLetter = new Map<string, number>();
  let waitingAtGate = 0;
  let allocated = 0;
  let onHold = 0;
  let inMr = 0;

  for (const b of candidates) {
    if (b.outAt || NON_YARD_STATUSES.has(b.status)) continue;
    if (isBoxWaitingAtGate(b)) {
      waitingAtGate += 1;
    } else if (b.activeLetterId && b.activeLetterId !== (opts.currentLetterId ?? null)) {
      const no = b.activeLetterNo || 'another letter';
      byLetter.set(no, (byLetter.get(no) ?? 0) + 1);
    } else if (b.allocatedRoId && !opts.moveAllocated) {
      allocated += 1;
    } else if (b.status === 'On hold' || b.hasActiveHoldFlag) {
      onHold += 1;
    } else if (!opts.allowDamaged && MR_STATUSES.has(b.status)) {
      inMr += 1;
    }
  }

  const parts: string[] = [];
  for (const [rlNo, n] of byLetter.entries()) {
    parts.push(`${n} box${n === 1 ? '' : 'es'} already on ${rlNo}`);
  }
  if (waitingAtGate > 0) parts.push(`${waitingAtGate} waiting at gate`);
  if (allocated > 0) parts.push(`${allocated} allocated to release orders`);
  if (onHold > 0) parts.push(`${onHold} on hold`);
  if (inMr > 0) parts.push(`${inMr} in M&R`);

  return parts.length > 0
    ? `No free Empty In containers available (${parts.join(' · ')}).`
    : 'No Empty In containers are currently in the yard.';
}

export interface RejectedPasteItem {
  raw: string;
  normalized: string;
  code: ReleaseLetterRefusalCode;
  reason: string;
  allocatedRoNo?: string | null;
  activeLetterNo?: string | null;
  box?: YardCandidateBox;
}

export function checkBoxEligibilityForReleaseLetter(
  box: YardCandidateBox,
  opts: {
    currentLetterId?: string | null;
    moveAllocated?: boolean;
    allowDamaged?: boolean;
  } = {}
): { ok: true } | { ok: false; code: ReleaseLetterRefusalCode; reason: string } {
  if (box.outAt || NON_YARD_STATUSES.has(box.status)) {
    const outLabel = box.outAt ? `gated out ${formatIstDdMmYyyy(box.outAt)}` : box.status;
    return {
      ok: false,
      code: 'NOT_IN_YARD',
      reason: `Not in yard (${outLabel})`,
    };
  }

  if (isBoxWaitingAtGate(box)) {
    return {
      ok: false,
      code: 'NOT_GATED_IN',
      reason: 'Not gated in yet (waiting at gate)',
    };
  }

  if (box.status === 'On hold' || box.hasActiveHoldFlag) {
    const detail = cleanOptionalText(box.holdReason);
    return {
      ok: false,
      code: 'ON_HOLD',
      reason: detail ? `On hold: ${detail}` : 'On hold',
    };
  }

  if (!opts.allowDamaged && MR_STATUSES.has(box.status)) {
    return {
      ok: false,
      code: 'NOT_IN_YARD',
      reason: `In M&R (${box.status})`,
    };
  }

  if (box.activeLetterId && box.activeLetterId !== (opts.currentLetterId ?? null)) {
    return {
      ok: false,
      code: 'ON_OTHER_LETTER',
      reason: `Already on ${box.activeLetterNo || 'another issued letter'}`,
    };
  }

  if (box.allocatedRoId && !opts.moveAllocated) {
    return {
      ok: false,
      code: 'ALLOCATED_ELSEWHERE',
      reason: `Allocated to ${box.allocatedRoNo || 'another release order'}`,
    };
  }

  return { ok: true };
}

/**
 * Tokenize pasted text separated by commas, semicolons, tabs, spaces, or newlines.
 * Preserves space- or hyphen-separated ISO container numbers such as "MSKU 483452-1"
 * or "MSKU 483452 1" before falling back to single tokens.
 */
export function tokenizeContainerNumbers(rawText: string): string[] {
  const text = String(rawText ?? '').trim();
  if (!text) return [];
  const results: string[] = [];
  const lines = text.split(/[\r\n,;|\t]+/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    // Match standard formatted container numbers with optional internal space/hyphen
    const pattern = /\b[A-Za-z]{4}[\s-]?[0-9]{6}[\s-]?[0-9]\b/g;
    let lastIndex = 0;
    let matched = false;
    for (const m of trimmed.matchAll(pattern)) {
      const start = m.index ?? 0;
      const prefix = trimmed.slice(lastIndex, start).trim();
      if (prefix) {
        for (const tok of prefix.split(/\s+/)) {
          if (tok) results.push(tok);
        }
      }
      results.push(m[0]);
      lastIndex = start + m[0].length;
      matched = true;
    }
    if (!matched) {
      for (const tok of trimmed.split(/\s+/)) {
        if (tok) results.push(tok);
      }
    } else {
      const tail = trimmed.slice(lastIndex).trim();
      if (tail) {
        for (const tok of tail.split(/\s+/)) {
          if (tok) results.push(tok);
        }
      }
    }
  }
  return results;
}

export function parseAndValidatePastedContainers(
  rawText: string,
  yardCandidates: Map<string, YardCandidateBox>,
  opts: {
    currentLetterId?: string | null;
    moveAllocated?: boolean;
    allowDamaged?: boolean;
    existingNumbers?: Set<string>;
  } = {}
): {
  accepted: YardCandidateBox[];
  rejected: RejectedPasteItem[];
} {
  const tokens = tokenizeContainerNumbers(rawText);
  const seen = new Set<string>(
    Array.from(opts.existingNumbers ?? []).map((n) => normalizeContainerNo(n))
  );
  const accepted: YardCandidateBox[] = [];
  const rejected: RejectedPasteItem[] = [];

  for (const raw of tokens) {
    const normalized = normalizeContainerNo(raw);
    if (!normalized) continue;

    if (seen.has(normalized)) {
      rejected.push({
        raw,
        normalized,
        code: 'DUPLICATE',
        reason: 'Already in list',
      });
      continue;
    }
    seen.add(normalized);

    const iso = validateIsoContainer(normalized);
    if (!iso.valid) {
      rejected.push({
        raw,
        normalized,
        code: 'BAD_CHECK_DIGIT',
        reason: `Wrong check digit (${iso.message})`,
      });
      continue;
    }

    const box = yardCandidates.get(normalized);
    if (!box) {
      rejected.push({
        raw,
        normalized,
        code: 'NOT_IN_YARD',
        reason: `Not in yard (${formatContainerNo(normalized)} has no open Empty In visit)`,
      });
      continue;
    }

    const check = checkBoxEligibilityForReleaseLetter(box, opts);
    if (!check.ok) {
      rejected.push({
        raw,
        normalized,
        code: check.code,
        reason: check.reason,
        allocatedRoNo: box.allocatedRoNo,
        activeLetterNo: box.activeLetterNo,
        box,
      });
      continue;
    }

    accepted.push(box);
  }

  return { accepted, rejected };
}
