// Pure tariff resolution & storage accrual preview.
// Mirrors Postgres app.resolve_tariff(...) and app.accrue_visit_storage(...).
// All money values are bigint paise.

import { istDateKey, storageDaysIst } from './dates';

export interface TariffRateRow {
  id: string;
  tariffId: string;
  chargeCode: string;
  sizeType: string; // '20' | '40' | '45' | 'ALL'
  ratePaise: bigint;
  sac: string;
  gstPct: number;
  billTo: 'line' | 'party' | 'transporter';
}

export interface TariffRecord {
  id: string;
  partyId: string | null;
  relation: string | null; // e.g. 'consignee', 'cha', 'default'
  isDefault: boolean;
  validFrom: string; // YYYY-MM-DD
  validTo: string | null;
  active: boolean;
  rates: TariffRateRow[];
}

function isEffective(tariff: TariffRecord, asOfDateKey: string): boolean {
  if (!tariff.active) return false;
  if (tariff.validFrom > asOfDateKey) return false;
  if (tariff.validTo !== null && tariff.validTo < asOfDateKey) return false;
  return true;
}

function findRateInTariff(
  tariff: TariffRecord,
  chargeCode: string,
  sizeType: string
): TariffRateRow | null {
  const exact = tariff.rates.find(
    (r) => r.chargeCode === chargeCode && r.sizeType === sizeType
  );
  if (exact) return exact;
  return (
    tariff.rates.find((r) => r.chargeCode === chargeCode && r.sizeType === 'ALL') ?? null
  );
}

/**
 * Priority order:
 * 1) Explicit party + relation tariff
 * 2) Explicit party tariff
 * 3) Owning shipping line tariff
 * 4) Default / cash tariff
 */
export function resolveTariffRate(
  tariffs: TariffRecord[],
  opts: {
    partyId?: string | null;
    relation?: string | null;
    ownerLinePartyId?: string | null;
    chargeCode: string;
    sizeType: string;
    asOf?: string | Date;
  }
): TariffRateRow | null {
  const dateKey =
    typeof opts.asOf === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(opts.asOf)
      ? opts.asOf
      : istDateKey(opts.asOf ?? new Date());
  const effective = tariffs
    .filter((t) => isEffective(t, dateKey))
    .sort((a, b) => b.validFrom.localeCompare(a.validFrom));

  const tiers: TariffRecord[][] = [
    effective.filter((t) => opts.partyId && t.partyId === opts.partyId && opts.relation && t.relation === opts.relation),
    effective.filter((t) => opts.partyId && t.partyId === opts.partyId && !t.relation),
    effective.filter((t) => opts.ownerLinePartyId && t.partyId === opts.ownerLinePartyId),
    effective.filter((t) => t.isDefault),
  ];

  for (const group of tiers) {
    for (const tariff of group) {
      const rate = findRateInTariff(tariff, opts.chargeCode, opts.sizeType);
      if (rate) return rate;
    }
  }
  return null;
}

export function previewStoragePaise(opts: {
  inAt: string | Date;
  asOf?: string | Date;
  freeDays: number;
  ratePaisePerDay: bigint;
}): {
  totalDays: number;
  freeDays: number;
  chargeableDays: number;
  taxablePaise: bigint;
} {
  const totalDays = storageDaysIst(opts.inAt, opts.asOf ?? new Date());
  const freeDays = Math.max(0, opts.freeDays);
  const chargeableDays = Math.max(0, totalDays - freeDays);
  return {
    totalDays,
    freeDays,
    chargeableDays,
    taxablePaise: BigInt(chargeableDays) * opts.ratePaisePerDay,
  };
}
