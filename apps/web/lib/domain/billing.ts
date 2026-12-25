// Pure billing helpers shared across Invoices, Tariff Master, Collections, and Damage Recovery.
// Zero React, zero Node, zero Supabase. All amounts in bigint paise.

import { computeLineGstPaise } from './money';

export function parseRupeesToPaise(raw: string): number | null {
  const cleaned = raw.trim().replace(/,/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const [rupeesPart = '0', paisePart = ''] = cleaned.split('.');
  return Number(rupeesPart) * 100 + Number(paisePart.padEnd(2, '0'));
}

export function downloadCsvUtf8(
  filename: string,
  headers: string[],
  rows: Array<Array<string | number | null | undefined>>
): void {
  const esc = (v: string | number | null | undefined) => {
    const s = String(v ?? '');
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [
    headers.map(esc).join(','),
    ...rows.map((r) => r.map(esc).join(',')),
  ].join('\n');
  const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename.endsWith('.csv') ? filename : `${filename}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export const TARIFF_MATRIX_COLS = [
  '22G1', // 20GP
  '42G1', // 40GP
  '45G1', // 40HC
  '22R1', // 20RF
  '45R1', // 40RH
  '22U1', // 20OT
  '22T1', // 20TK
] as const;

export const TARIFF_MATRIX_LABELS: Record<(typeof TARIFF_MATRIX_COLS)[number], string> = {
  '22G1': '20GP',
  '42G1': '40GP',
  '45G1': '40HC',
  '22R1': '20RF',
  '45R1': '40RH',
  '22U1': '20OT',
  '22T1': '20TK',
};

export interface TariffMatrixRowDef {
  chargeCode: string;
  label: string;
  unit: 'per_box' | 'per_day' | 'per_teu' | 'per_hour' | 'per_move';
  sac: string;
  slabFrom: number;
  slabTo: number | null;
  isLolo?: boolean;
}

export const TARIFF_MATRIX_ROWS: readonly TariffMatrixRowDef[] = [
  { chargeCode: 'LIFT_OFF', label: 'Lift-off (Gate In LOLO)', unit: 'per_box', sac: '996719', slabFrom: 1, slabTo: null, isLolo: true },
  { chargeCode: 'LIFT_ON', label: 'Lift-on (Gate Out LOLO)', unit: 'per_box', sac: '996719', slabFrom: 1, slabTo: null, isLolo: true },
  { chargeCode: 'STORAGE', label: 'Storage — Slab 1 (Days 1–7)', unit: 'per_day', sac: '996729', slabFrom: 1, slabTo: 7 },
  { chargeCode: 'STORAGE', label: 'Storage — Slab 2 (Days 8–30)', unit: 'per_day', sac: '996729', slabFrom: 8, slabTo: 30 },
  { chargeCode: 'STORAGE', label: 'Storage — Slab 3 (Days 31+)', unit: 'per_day', sac: '996729', slabFrom: 31, slabTo: null },
  { chargeCode: 'SURVEY', label: 'Gate-In / Gate-Out Survey', unit: 'per_box', sac: '996719', slabFrom: 1, slabTo: null },
  { chargeCode: 'WASH_WATER', label: 'Water Wash', unit: 'per_box', sac: '998533', slabFrom: 1, slabTo: null },
  { chargeCode: 'WASH_CHEM', label: 'Chemical Wash', unit: 'per_box', sac: '998533', slabFrom: 1, slabTo: null },
  { chargeCode: 'PTI', label: 'Reefer PTI Check', unit: 'per_box', sac: '998719', slabFrom: 1, slabTo: null },
  { chargeCode: 'SHIFT', label: 'Internal Yard Shift', unit: 'per_move', sac: '996719', slabFrom: 1, slabTo: null },
];

export const SAC_REFERENCE_ROWS: ReadonlyArray<{
  code: string;
  service: string;
  sac: string;
  unit: string;
  gstPct: number;
}> = [
  { code: 'LIFT_OFF', service: 'LOLO Lift-Off (Gate In Empty Return)', sac: '996719', unit: 'per_box', gstPct: 18 },
  { code: 'LIFT_ON', service: 'LOLO Lift-On (Gate Out Release)', sac: '996719', unit: 'per_box', gstPct: 18 },
  { code: 'STORAGE', service: 'Empty Container Yard Storage (Slab-wise)', sac: '996729', unit: 'per_day', gstPct: 18 },
  { code: 'SURVEY', service: 'IICL Gate-In / Gate-Out Condition Survey', sac: '996719', unit: 'per_box', gstPct: 18 },
  { code: 'WASH_WATER', service: 'Interior High-Pressure Water Wash', sac: '998533', unit: 'per_box', gstPct: 18 },
  { code: 'WASH_CHEM', service: 'Chemical / Odour Removal Wash', sac: '998533', unit: 'per_box', gstPct: 18 },
  { code: 'MR_REPAIR', service: 'M&R Structural Repair / Welding / Patch', sac: '998719', unit: 'per_job', gstPct: 18 },
  { code: 'PTI', service: 'Reefer Pre-Trip Inspection (PTI)', sac: '998719', unit: 'per_box', gstPct: 18 },
  { code: 'REEFER_PWR', service: 'Reefer Plug-in Electricity & Monitoring', sac: '996729', unit: 'per_day', gstPct: 18 },
  { code: 'SHIFT', service: 'Internal Yard Shunting / Restacking', sac: '996719', unit: 'per_move', gstPct: 18 },
];

export interface TariffRateLite {
  tariff_id: string;
  charge_code: string;
  size_type: string;
  slab_from_day: number;
  slab_to_day: number | null;
  rate_paise: number;
  sac: string;
  gst_pct: number;
  valid_from: string;
  valid_to: string | null;
}

export function getExpiryBadge(validTo: string | null | undefined, todayIso: string): {
  expired: boolean;
  expiringSoon: boolean;
  daysLeft: number | null;
} {
  if (!validTo) return { expired: false, expiringSoon: false, daysLeft: null };
  const ms = new Date(`${validTo}T00:00:00Z`).getTime() - new Date(`${todayIso}T00:00:00Z`).getTime();
  const days = Math.ceil(ms / 86_400_000);
  return {
    expired: days < 0,
    expiringSoon: days >= 0 && days <= 30,
    daysLeft: days,
  };
}

/**
 * Pure live charge calculator using real Postgres tariff_rates rows.
 * Computes exact slab-wise bigint paise + GST + formula string.
 */
export function computeBillPreviewFromRates(params: {
  rates: TariffRateLite[];
  chargeCode: 'STORAGE' | 'LIFT_OFF' | 'LIFT_ON' | 'SURVEY' | 'WASH_WATER' | 'WASH_CHEM' | 'PTI';
  sizeType: string;
  dwellDays: number;
  preferredTariffId?: string | null;
}): {
  netPaise: bigint;
  gstPaise: bigint;
  grandPaise: bigint;
  sac: string;
  gstPct: number;
  formula: string;
  matchedCount: number;
} {
  const { rates, chargeCode, sizeType, dwellDays, preferredTariffId } = params;
  const sizeFt = sizeType.startsWith('4') ? '40' : sizeType.startsWith('L') ? '45' : '20';

  // Pick newest matching rows (prefer party tariff if provided)
  const pool = rates.filter((r) => {
    const code = r.charge_code.toUpperCase();
    const codeMatch =
      code === chargeCode ||
      (chargeCode === 'LIFT_OFF' && code === 'LOLO_IN') ||
      (chargeCode === 'LIFT_ON' && code === 'LOLO_OUT');
    if (!codeMatch) return false;
    const sz = r.size_type.toUpperCase();
    return sz === sizeType.toUpperCase() || sz === sizeFt || sz === 'ALL' || sz === '*';
  });

  const scoped =
    preferredTariffId && pool.some((r) => r.tariff_id === preferredTariffId)
      ? pool.filter((r) => r.tariff_id === preferredTariffId)
      : pool;

  // Dedupe by slab (highest priority: exact size_type, newest valid_from)
  const rankSize = (sz: string) => {
    const u = sz.toUpperCase();
    if (u === sizeType.toUpperCase()) return 3;
    if (u === sizeFt) return 2;
    return 1;
  };

  if (chargeCode !== 'STORAGE') {
    const best = [...scoped].sort((a, b) => {
      const sd = rankSize(b.size_type) - rankSize(a.size_type);
      if (sd !== 0) return sd;
      return b.valid_from.localeCompare(a.valid_from);
    })[0];
    if (!best) {
      return {
        netPaise: 0n,
        gstPaise: 0n,
        grandPaise: 0n,
        sac: '996719',
        gstPct: 18,
        formula: `No ${chargeCode} tariff rate configured for ${sizeType}.`,
        matchedCount: 0,
      };
    }
    const net = BigInt(best.rate_paise);
    const gst = computeLineGstPaise(net, best.gst_pct, true);
    return {
      netPaise: net,
      gstPaise: gst.gstPaise,
      grandPaise: gst.totalPaise,
      sac: best.sac,
      gstPct: best.gst_pct,
      formula: `1 × ₹${(best.rate_paise / 100).toFixed(2)} (${best.size_type})`,
      matchedCount: 1,
    };
  }

  // Storage: slab-wise calculation
  const slabMap = new Map<string, TariffRateLite>();
  for (const r of [...scoped].sort((a, b) => {
    const sd = rankSize(b.size_type) - rankSize(a.size_type);
    if (sd !== 0) return sd;
    return b.valid_from.localeCompare(a.valid_from);
  })) {
    const key = `${r.slab_from_day}-${r.slab_to_day ?? 'INF'}`;
    if (!slabMap.has(key)) slabMap.set(key, r);
  }
  const slabs = Array.from(slabMap.values()).sort((a, b) => a.slab_from_day - b.slab_from_day);

  if (slabs.length === 0) {
    return {
      netPaise: 0n,
      gstPaise: 0n,
      grandPaise: 0n,
      sac: '996729',
      gstPct: 18,
      formula: `No STORAGE slab rate configured for ${sizeType}.`,
      matchedCount: 0,
    };
  }

  const days = Math.max(0, Math.floor(dwellDays));
  let netPaise = 0n;
  const parts: string[] = [];
  for (const s of slabs) {
    if (days < s.slab_from_day) continue;
    const upper = s.slab_to_day ?? days;
    const billDays = Math.min(days, upper) - s.slab_from_day + 1;
    if (billDays > 0) {
      netPaise += BigInt(billDays) * BigInt(s.rate_paise);
      parts.push(`${billDays}d × ₹${(s.rate_paise / 100).toFixed(0)}`);
    }
  }
  const first = slabs[0]!;
  const gst = computeLineGstPaise(netPaise, first.gst_pct, true);
  return {
    netPaise,
    gstPaise: gst.gstPaise,
    grandPaise: gst.totalPaise,
    sac: first.sac,
    gstPct: first.gst_pct,
    formula: parts.length > 0 ? parts.join(' + ') : `0 billable days (free / below slab 1)`,
    matchedCount: slabs.length,
  };
}
