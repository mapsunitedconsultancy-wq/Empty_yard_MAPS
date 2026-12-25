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
  'SPECIAL', // Specials (OT / FR / TK)
] as const;

export const TARIFF_MATRIX_LABELS: Record<(typeof TARIFF_MATRIX_COLS)[number], string> = {
  '22G1': '20GP',
  '42G1': '40GP',
  '45G1': '40HC',
  '22R1': '20RF',
  '45R1': '40RH',
  SPECIAL: 'Specials',
};

export interface TariffMatrixRowDef {
  chargeCode: string;
  label: string;
  unit: 'per_box' | 'per_day' | 'per_teu' | 'per_hour' | 'per_move';
  sac: string;
  slabFrom: number;
  slabTo: number | null;
  isLolo?: boolean;
  valueKind?: 'currency' | 'days' | 'pct';
}

export const TARIFF_MATRIX_ROWS: readonly TariffMatrixRowDef[] = [
  { chargeCode: 'LIFT_OFF', label: 'Lift-off (Gate In)', unit: 'per_box', sac: '996719', slabFrom: 1, slabTo: null, isLolo: true },
  { chargeCode: 'LIFT_ON', label: 'Lift-on (Gate Out)', unit: 'per_box', sac: '996719', slabFrom: 1, slabTo: null, isLolo: true },
  { chargeCode: 'FREE_DAYS', label: 'Free Days', unit: 'per_day', sac: '996729', slabFrom: 1, slabTo: null, valueKind: 'days' },
  { chargeCode: 'STORAGE', label: 'Storage Slab 1 (up to Day 30 / day)', unit: 'per_day', sac: '996729', slabFrom: 1, slabTo: 30 },
  { chargeCode: 'STORAGE', label: 'Storage Slab 2 (Day 31–60 / day)', unit: 'per_day', sac: '996729', slabFrom: 31, slabTo: 60 },
  { chargeCode: 'STORAGE', label: 'Storage Slab 3 (Day 61+ / day)', unit: 'per_day', sac: '996729', slabFrom: 61, slabTo: null },
  { chargeCode: 'SURVEY', label: 'Gate Survey / EIR', unit: 'per_box', sac: '996719', slabFrom: 1, slabTo: null },
  { chargeCode: 'SWEEP', label: 'Sweeping', unit: 'per_box', sac: '998533', slabFrom: 1, slabTo: null },
  { chargeCode: 'WASH_WATER', label: 'Water Wash', unit: 'per_box', sac: '998533', slabFrom: 1, slabTo: null },
  { chargeCode: 'WASH_CHEM', label: 'Chemical Wash', unit: 'per_box', sac: '998533', slabFrom: 1, slabTo: null },
  { chargeCode: 'WASH_FOOD', label: 'Food-grade Wash', unit: 'per_box', sac: '998533', slabFrom: 1, slabTo: null },
  { chargeCode: 'PTI', label: 'Reefer PTI', unit: 'per_box', sac: '998719', slabFrom: 1, slabTo: null },
  { chargeCode: 'REEFER_PLUG', label: 'Reefer Plug / Day', unit: 'per_day', sac: '996729', slabFrom: 1, slabTo: null },
  { chargeCode: 'REPAIR_LABOUR', label: 'Repair Labour / Hr', unit: 'per_hour', sac: '998719', slabFrom: 1, slabTo: null },
  { chargeCode: 'MATERIAL_MARKUP', label: 'Material Mark-up %', unit: 'per_box', sac: '998719', slabFrom: 1, slabTo: null, valueKind: 'pct' },
  { chargeCode: 'SHIFT', label: 'Yard Shift / Move', unit: 'per_move', sac: '996719', slabFrom: 1, slabTo: null },
  { chargeCode: 'DOCS_FEE', label: 'Documentation / EDI Fee', unit: 'per_box', sac: '996719', slabFrom: 1, slabTo: null },
  { chargeCode: 'NO_SHOW', label: 'Booking Cancellation / No-Show', unit: 'per_box', sac: '996719', slabFrom: 1, slabTo: null },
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
  { code: 'FREE_DAYS', service: 'Storage Free Days Allowance', sac: '996729', unit: 'days', gstPct: 0 },
  { code: 'STORAGE', service: 'Empty Container Yard Storage (Slab-wise)', sac: '996729', unit: 'per_day', gstPct: 18 },
  { code: 'SURVEY', service: 'IICL Gate-In / Gate-Out Condition Survey', sac: '996719', unit: 'per_box', gstPct: 18 },
  { code: 'SWEEP', service: 'Dry Broom Sweeping', sac: '998533', unit: 'per_box', gstPct: 18 },
  { code: 'WASH_WATER', service: 'Interior High-Pressure Water Wash', sac: '998533', unit: 'per_box', gstPct: 18 },
  { code: 'WASH_CHEM', service: 'Chemical / Odour Removal Wash', sac: '998533', unit: 'per_box', gstPct: 18 },
  { code: 'WASH_FOOD', service: 'Food-Grade Sanitized Wash', sac: '998533', unit: 'per_box', gstPct: 18 },
  { code: 'PTI', service: 'Reefer Pre-Trip Inspection (PTI)', sac: '998719', unit: 'per_box', gstPct: 18 },
  { code: 'REEFER_PLUG', service: 'Reefer Plug-in Electricity & Monitoring', sac: '996729', unit: 'per_day', gstPct: 18 },
  { code: 'REPAIR_LABOUR', service: 'M&R Repair Labour (Per Hour)', sac: '998719', unit: 'per_hour', gstPct: 18 },
  { code: 'MATERIAL_MARKUP', service: 'M&R Spare Parts / Material Mark-up %', sac: '998719', unit: 'pct', gstPct: 18 },
  { code: 'SHIFT', service: 'Internal Yard Shunting / Restacking', sac: '996719', unit: 'per_move', gstPct: 18 },
  { code: 'DOCS_FEE', service: 'Documentation / EDI Handling Fee', sac: '996719', unit: 'per_box', gstPct: 18 },
  { code: 'NO_SHOW', service: 'Booking Cancellation / Truck No-Show Fee', sac: '996719', unit: 'per_box', gstPct: 18 },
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
