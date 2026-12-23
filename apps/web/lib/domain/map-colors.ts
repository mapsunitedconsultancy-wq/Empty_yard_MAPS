// Exact Remix AI Studio Yard Map colour palette & helpers (pure TS, no React/Supabase).

export type ColorByMode =
  | 'Status'
  | 'Line'
  | 'Grade'
  | 'Dwell'
  | 'SizeType'
  | 'StackHeight'
  | 'Photos';

export interface LegendItem {
  label: string;
  color: string;
}

export interface ColorContext {
  status?: string | null;
  line?: string | null;
  grade?: string | null;
  dwellDays?: number | null;
  sizeType?: string | null;
  sizeFt?: number | null;
  stackHeight?: number;
  maxTiers?: number;
  photoStatus?: string | null;
  isPhotoOverdue?: boolean;
}

export const BLOCK_COLORS: Record<string, string> = {
  A: '#2563EB',
  B: '#1D4ED8',
  C: '#0D9488',
  D: '#0F766E',
  E: '#7C3AED',
  F: '#6D28D9',
  G: '#475569',
  H: '#334155',
  J: '#DC2626',
  K: '#B91C1C',
  L: '#D97706',
  N: '#0284C7',
  P: '#0369A1',
  Q: '#059669',
  R: '#4F46E5',
  T: '#E88B2A',
};

const FALLBACK_BLOCK_PALETTE = [
  '#2563EB',
  '#0D9488',
  '#7C3AED',
  '#475569',
  '#DC2626',
  '#D97706',
  '#0284C7',
  '#059669',
  '#4F46E5',
  '#E88B2A',
];

export function getBlockColor(blockCode: string): string {
  const known = BLOCK_COLORS[blockCode.toUpperCase()];
  if (known) return known;
  let hash = 0;
  for (let i = 0; i < blockCode.length; i++) {
    hash = (hash * 31 + blockCode.charCodeAt(i)) >>> 0;
  }
  return FALLBACK_BLOCK_PALETTE[hash % FALLBACK_BLOCK_PALETTE.length] ?? '#0A1628';
}

const KNOWN_LINE_COLORS: Record<string, string> = {
  MSK: '#0284C7',
  MAEU: '#0284C7',
  MAERSK: '#0284C7',
  MSC: '#D97706',
  MEDU: '#D97706',
  CMA: '#1D4ED8',
  CMAU: '#1D4ED8',
  HLC: '#EA580C',
  HLXU: '#EA580C',
  HAPAG: '#EA580C',
  ONE: '#DB2777',
  ONEY: '#DB2777',
  EVG: '#059669',
  EGLV: '#059669',
  EVERGREEN: '#059669',
  COS: '#0F766E',
  COSU: '#0F766E',
  COSCO: '#0F766E',
  ZIM: '#4F46E5',
  ZIMU: '#4F46E5',
  YML: '#7C3AED',
  YMLU: '#7C3AED',
  OOCL: '#991B1B',
  OOLU: '#991B1B',
};

const LINE_HASH_PALETTE = [
  '#0284C7',
  '#0D9488',
  '#7C3AED',
  '#DB2777',
  '#EA580C',
  '#059669',
  '#4F46E5',
  '#1D4ED8',
  '#B45309',
  '#6B6F9E',
];

export function getLineColor(lineCodeOrName?: string | null): string {
  if (!lineCodeOrName) return '#6B6F9E';
  const upper = lineCodeOrName.trim().toUpperCase();
  const direct = KNOWN_LINE_COLORS[upper];
  if (direct) return direct;
  const firstToken = upper.split(/[\s\-_/]/)[0] ?? upper;
  if (KNOWN_LINE_COLORS[firstToken]) return KNOWN_LINE_COLORS[firstToken]!;
  for (const [key, color] of Object.entries(KNOWN_LINE_COLORS)) {
    if (upper.includes(key)) return color;
  }
  let hash = 0;
  for (let i = 0; i < upper.length; i++) {
    hash = (hash * 31 + upper.charCodeAt(i)) >>> 0;
  }
  return LINE_HASH_PALETTE[hash % LINE_HASH_PALETTE.length] ?? '#6B6F9E';
}

export function getPhotoStateLabel(
  photoStatus?: string | null,
  isOverdue = false
): 'Complete' | 'Added later' | 'Pending' | 'Overdue' {
  const norm = (photoStatus ?? '').trim().toLowerCase();
  if (norm === 'pending' || norm === 'partial' || norm === 'awaiting_photos') {
    return isOverdue ? 'Overdue' : 'Pending';
  }
  if (norm === 'added_later' || norm === 'added later' || norm === 'complete_late') {
    return 'Added later';
  }
  return 'Complete';
}

/**
 * Exact Remix colour mapping for a container / slot stack.
 */
export function getSlotFillColor(ctx: ColorContext, mode: ColorByMode): string {
  if (mode === 'Photos') {
    const st = getPhotoStateLabel(ctx.photoStatus, ctx.isPhotoOverdue);
    if (st === 'Overdue') return '#DC2626';
    if (st === 'Pending') return '#D97706';
    return '#9AA0A8';
  }

  if (mode === 'Status') {
    const s = (ctx.status ?? '').trim().toLowerCase();
    if (s === 'available' || s === 'ready' || s === 'clean' || s === 'in stack' || s === 'in yard') {
      return '#9AA0A8';
    }
    if (s === 'allocated' || s === 'reserved') return '#3E5C8A';
    if (
      s === 'awaiting survey' ||
      s === 'awaiting wash' ||
      s === 'in wash' ||
      s === 'surveyed' ||
      s === 'washing' ||
      s === 'wash pending'
    ) {
      return '#2C7A72';
    }
    if (
      s === 'awaiting estimate' ||
      s === 'estimate sent' ||
      s === 'under repair' ||
      s === 'awaiting re-inspection' ||
      s === 'damaged' ||
      s === 'pending repair' ||
      s === 'repair' ||
      s === 'estimate'
    ) {
      return '#A9483E';
    }
    if (s === 'on hold' || s === 'hold' || s === 'pending approval') return '#D99A2B';
    if (s === 'awaiting pti' || s === 'pti' || s === 'reefer') return '#3F8FB0';
    if (s === 'off-hire pending' || s === 'off hire pending' || s === 'off_hire_pending') {
      return '#6B6F9E';
    }
    return '#9AA0A8';
  }

  if (mode === 'Line') {
    return getLineColor(ctx.line);
  }

  if (mode === 'Grade') {
    const s = (ctx.status ?? '').trim().toLowerCase();
    if (
      s === 'awaiting estimate' ||
      s === 'estimate sent' ||
      s === 'under repair' ||
      s === 'awaiting re-inspection' ||
      s === 'damaged'
    ) {
      return '#A9483E';
    }
    const g = (ctx.grade ?? '').trim().toUpperCase();
    if (g === 'A' || g === 'IICL' || g === 'CW') return '#4C8C5A';
    if (g === 'B' || g === 'WW') return '#3E5C8A';
    if (g === 'DMG' || g === 'D') return '#A9483E';
    return '#D99A2B';
  }

  if (mode === 'Dwell') {
    const d = Number(ctx.dwellDays ?? 0);
    if (d <= 7) return '#BFDBFE';
    if (d <= 15) return '#60A5FA';
    if (d <= 30) return '#2563EB';
    if (d <= 60) return '#1E40AF';
    return '#172554';
  }

  if (mode === 'SizeType') {
    const t = (ctx.sizeType ?? '').trim().toUpperCase();
    if (t === '20GP' || t === '22G1' || t === '20') return '#7A8B99';
    if (t === '40GP' || t === '42G1') return '#3E5C8A';
    if (t === '40HC' || t === '45G1') return '#2C7A72';
    if (t.includes('RF') || t.includes('RH') || t.includes('R1')) return '#3F8FB0';
    if (ctx.sizeFt === 20) return '#7A8B99';
    if (ctx.sizeFt === 40) return '#3E5C8A';
    return '#6B6F9E';
  }

  if (mode === 'StackHeight') {
    const h = ctx.stackHeight ?? 0;
    const max = Math.max(1, ctx.maxTiers ?? 2);
    if (h >= max && max >= 2) return '#1E3A5F';
    if (h >= 2) return '#3E5C8A';
    if (h === 1) return '#60A5FA';
    return '#9AA0A8';
  }

  return '#7D8590';
}

/**
 * Additive channel shading so negative deltas (-24, -38) darken RGB faces cleanly
 * for 3D side/front bevels instead of clamping to black.
 */
export function shadeHex(hex: string, delta: number): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return hex;
  const num = parseInt(clean, 16);
  if (Number.isNaN(num)) return hex;
  const r = Math.min(255, Math.max(0, ((num >> 16) & 255) + Math.round(delta)));
  const g = Math.min(255, Math.max(0, ((num >> 8) & 255) + Math.round(delta)));
  const b = Math.min(255, Math.max(0, (num & 255) + Math.round(delta)));
  return `rgb(${r}, ${g}, ${b})`;
}

export function getLegendItems(
  mode: ColorByMode,
  lineNames?: readonly string[]
): LegendItem[] {
  switch (mode) {
    case 'Photos':
      return [
        { label: 'Complete / Added later', color: '#9AA0A8' },
        { label: 'Pending', color: '#D97706' },
        { label: 'Overdue', color: '#DC2626' },
      ];
    case 'Grade':
      return [
        { label: 'Grade A / IICL', color: '#4C8C5A' },
        { label: 'Grade B', color: '#3E5C8A' },
        { label: 'Grade C', color: '#D99A2B' },
        { label: 'M&R / DMG', color: '#A9483E' },
      ];
    case 'Dwell':
      return [
        { label: '0–7d', color: '#BFDBFE' },
        { label: '8–15d', color: '#60A5FA' },
        { label: '16–30d', color: '#2563EB' },
        { label: '31–60d', color: '#1E40AF' },
        { label: '60+d', color: '#172554' },
      ];
    case 'SizeType':
      return [
        { label: '20GP', color: '#7A8B99' },
        { label: '40GP', color: '#3E5C8A' },
        { label: '40HC', color: '#2C7A72' },
        { label: 'Reefer', color: '#3F8FB0' },
        { label: 'Special', color: '#6B6F9E' },
      ];
    case 'StackHeight':
      return [
        { label: 'Tier 1', color: '#60A5FA' },
        { label: 'Tier 2', color: '#3E5C8A' },
        { label: 'Full stack', color: '#1E3A5F' },
      ];
    case 'Line': {
      const unique = Array.from(new Set((lineNames ?? []).filter(Boolean))).slice(0, 8);
      if (unique.length === 0) {
        return [
          { label: 'MSC / MSK / CMA / HLC', color: '#0284C7' },
          { label: 'Other lines', color: '#6B6F9E' },
        ];
      }
      return unique.map((l) => ({ label: l, color: getLineColor(l) }));
    }
    case 'Status':
    default:
      return [
        { label: 'Available', color: '#9AA0A8' },
        { label: 'Allocated', color: '#3E5C8A' },
        { label: 'Wash/Survey', color: '#2C7A72' },
        { label: 'M&R', color: '#A9483E' },
        { label: 'Hold', color: '#D99A2B' },
        { label: 'PTI', color: '#3F8FB0' },
        { label: 'Off-hire', color: '#6B6F9E' },
      ];
  }
}
