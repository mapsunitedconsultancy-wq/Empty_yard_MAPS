// Pure shipping line display names & container/RO-line type matching rules.
// Zero React, zero Supabase — safe for UI, Gate Out FIFO, PDFs, and Vitest.

const CANONICAL_LINE_DISPLAY_NAMES: Array<{ match: RegExp; display: string }> = [
  { match: /\b(CMA\s*CGM|CMAU)\b/i, display: 'CMA CGM' },
  { match: /\b(HAPAG[-\s]*LLOYD|HAPAG|HLXU)\b/i, display: 'Hapag-Lloyd' },
  { match: /\b(MAERSK|MSKU|MRKU)\b/i, display: 'Maersk' },
  { match: /\b(MEDITERRANEAN\s+SHIPPING|MSC|MSCU|MEDU)\b/i, display: 'MSC' },
  { match: /\b(OCEAN\s+NETWORK\s+EXPRESS|ONE|ONEU)\b/i, display: 'ONE' },
];

/**
 * Single short display name per shipping line across every list, dropdown, and print.
 * Legal name stays ONLY in Parties master.
 */
export function formatLineDisplayName(
  partyOrName:
    | { name?: string | null; short_name?: string | null }
    | string
    | null
    | undefined
): string {
  const rawShort = typeof partyOrName === 'string' ? '' : (partyOrName?.short_name ?? '').trim();
  const rawName = typeof partyOrName === 'string' ? partyOrName.trim() : (partyOrName?.name ?? '').trim();
  const candidate = rawShort || rawName;
  if (!candidate) return '—';

  for (const entry of CANONICAL_LINE_DISPLAY_NAMES) {
    if (entry.match.test(rawShort) || entry.match.test(rawName)) {
      return entry.display;
    }
  }
  return candidate;
}

/** True when a container or type string denotes a reefer (22R1, 45R1, 20RF, 40RH, RF). */
export function isReeferContainer(box: {
  iso_code?: string | null;
  type_group?: string | null;
  isoCode?: string | null;
  typeGroup?: string | null;
}): boolean {
  const tg = String(box.type_group ?? box.typeGroup ?? '').trim().toUpperCase();
  if (tg === 'RF' || tg === 'RH' || tg === 'REEFER') return true;
  const iso = String(box.iso_code ?? box.isoCode ?? '').trim().toUpperCase();
  return /^\d{2}R\w$/.test(iso) || iso.endsWith('RF') || iso.endsWith('RH') || iso.includes('REEFER');
}

export function isReeferLineType(sizeType: string | null | undefined): boolean {
  const st = String(sizeType ?? '').trim().toUpperCase();
  return st.includes('RF') || st.includes('RH') || st.includes('HR') || /^\d{2}R/.test(st) || st.includes('REEFER');
}

/**
 * Checks if a container matches a Release Order line `size_type`.
 * Supports both legacy size-only lines ('20', '40', '45') AND printed type lines
 * ('20DC', '20RF', '40DC', '40HC', '40RH', etc.).
 * STRICT RULE: Never matches a reefer container to a dry line!
 */
export function matchesRoLineType(
  box: {
    size_ft?: number | null;
    iso_code?: string | null;
    type_group?: string | null;
  },
  roSizeType: string | null | undefined
): boolean {
  const st = String(roSizeType ?? '').trim().toUpperCase();
  if (!st) return true;

  const boxIsReefer = isReeferContainer(box);
  const lineIsReefer = isReeferLineType(st);

  // Never allow a reefer on a dry line, or a dry box on a reefer line.
  if (boxIsReefer !== lineIsReefer) return false;

  // Match size (20 / 40 / 45)
  const m = st.match(/^(\d{2})/);
  const reqSize = m ? Number(m[1]) : Number(st);
  if (Number.isFinite(reqSize) && reqSize > 0 && box.size_ft) {
    if (box.size_ft !== reqSize) return false;
  }

  // If line specifies High Cube vs Standard DC/GP, respect it
  const iso = String(box.iso_code ?? '').trim().toUpperCase();
  const tg = String(box.type_group ?? '').trim().toUpperCase();
  const isHc = tg === 'HC' || iso.startsWith('45') || iso.startsWith('L5');
  if (st.includes('HC') && !isHc && box.size_ft === 40) return false;
  if ((st === '40DC' || st === '40GP') && isHc) return false;

  return true;
}

export function formatRoSizeTypeLabel(sizeType: string | null | undefined): string {
  const st = String(sizeType ?? '').trim().toUpperCase();
  if (!st) return '—';
  if (/^\d{2}$/.test(st)) return `${st}' dry`;
  return st;
}
