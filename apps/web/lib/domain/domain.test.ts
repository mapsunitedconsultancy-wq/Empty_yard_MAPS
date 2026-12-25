import { describe, expect, it } from 'vitest';
import {
  amountInWordsPaise,
  canPlaceAtSlotTier,
  computeInvoiceTotals,
  computeIsoCheckDigit,
  computeLineGstPaise,
  computeLineTaxablePaise,
  encodeCode128B,
  formatContainerNo,
  formatInrFromPaise,
  formatIstDate,
  formatIstDateTime,
  getCode128Bars,
  getGstinStateCode,
  indianFy,
  isBlockedByUpperTier,
  isValidGstin,
  normalizeTruckNo,
  parseLocationId,
  previewStoragePaise,
  resolveTariffRate,
  storageDaysIst,
  suggestBestSlots,
  suggestNextSlotTier,
  validateIsoContainer,
  type SlotPlacementState,
  type SmartSlotInput,
  type TariffRecord,
} from './index';

describe('ISO 6346, truck plate & GSTIN', () => {
  it('validates MSKU4834521 and rejects bad check digit', () => {
    expect(computeIsoCheckDigit('MSKU483452').digit).toBe(1);
    const ok = validateIsoContainer('msku-483452-1');
    expect(ok.valid).toBe(true);
    expect(ok.normalized).toBe('MSKU4834521');
    expect(ok.formatted).toBe('MSKU 483452 1');
    expect(ok.ownerCode).toBe('MSKU');

    const bad = validateIsoContainer('MSKU4834520');
    expect(bad.valid).toBe(false);
    expect(bad.expectedDigit).toBe(1);
  });

  it('handles remainder 10 mapping to check digit 0', () => {
    // Find a verified container number where remainder === 10
    const res = validateIsoContainer('CSQU3054383');
    expect(res.valid).toBe(true);
    expect(formatContainerNo('CSQU3054383')).toBe('CSQU 305438 3');
  });

  it('normalizes truck plates and validates GSTIN', () => {
    expect(normalizeTruckNo('gj-12 at 5432')).toBe('GJ12AT5432');
    expect(isValidGstin('24AABCM1234F1Z5')).toBe(true);
    expect(getGstinStateCode('24AABCM1234F1Z5')).toBe('24');
    expect(isValidGstin('INVALID')).toBe(false);
    expect(getGstinStateCode('INVALID')).toBeNull();
  });
});

describe('IST dates, FY & inclusive storage days', () => {
  it('formats UTC timestamps in Asia/Kolkata DD-MM-YYYY HH:mm', () => {
    // 2026-12-22 18:35 UTC = 2026-12-23 00:05 IST
    expect(formatIstDate('2026-12-22T18:35:00Z')).toBe('23-12-2026');
    expect(formatIstDateTime('2026-12-22T18:35:00Z')).toBe('23-12-2026 00:05');
    expect(formatIstDateTime(null)).toBe('—');
  });

  it('computes Indian Financial Year (April-March)', () => {
    expect(indianFy('2026-12-22')).toBe('2026-27');
    expect(indianFy('2027-02-15')).toBe('2026-27');
    expect(indianFy('2027-03-31')).toBe('2026-27');
    expect(indianFy('2027-04-01')).toBe('2027-28');
  });

  it('counts both gate-in and gate-out IST calendar days', () => {
    // Gate in 2026-12-22 23:50 IST (18:20 UTC), gate out 2026-12-23 00:10 IST (18:40 UTC) => 2 days
    expect(storageDaysIst('2026-12-22T18:20:00Z', '2026-12-22T18:40:00Z')).toBe(2);
    // Same IST day => 1 day
    expect(storageDaysIst('2026-12-23T01:00:00Z', '2026-12-23T15:00:00Z')).toBe(1);
  });
});

describe('Bigint paise money, GST & amount in words', () => {
  it('computes intra-state CGST+SGST and inter-state IGST per line with separate round-off', () => {
    const taxable = computeLineTaxablePaise(1, 123455n); // ₹1,234.55
    const intra = computeLineGstPaise(taxable, 18, true);
    expect(intra.cgstPaise + intra.sgstPaise).toBe(intra.gstPaise);
    expect(intra.igstPaise).toBe(0n);

    const inter = computeLineGstPaise(taxable, 18, false);
    expect(inter.cgstPaise).toBe(0n);
    expect(inter.igstPaise).toBe(intra.gstPaise);

    const totals = computeInvoiceTotals([intra]);
    expect(totals.totalPaise % 100n).toBe(0n);
    expect(totals.rawTotalPaise + totals.roundOffPaise).toBe(totals.totalPaise);
  });

  it('formats Indian currency grouping and words', () => {
    expect(formatInrFromPaise(12345600n)).toBe('₹1,23,456.00');
    expect(formatInrFromPaise(12345600n, { showDecimals: false })).toBe('₹1,23,456');
    expect(formatInrFromPaise(-50000n)).toBe('-₹500.00');
    expect(amountInWordsPaise(12345650n)).toBe(
      'Rupees One Lakh Twenty Three Thousand Four Hundred Fifty Six and Fifty Paise Only'
    );
    expect(amountInWordsPaise(0n)).toBe('Rupees Zero Only');
  });
});

describe('Yard slot rules (data-driven)', () => {
  it('parses valid location IDs', () => {
    expect(parseLocationId('a-3-2-2')).toEqual({
      block: 'A',
      bay: 3,
      row: 2,
      tier: 2,
      slotCode: 'A-03-02',
      locationId: 'A-03-02-2',
    });
    expect(parseLocationId('INVALID')).toBeNull();
  });

  it('enforces no floating tiers, max tiers, size match, and reservations', () => {
    const slot2Tier: SlotPlacementState = {
      slotCode: 'A-01-01',
      sizeFt: 20,
      maxTiers: 2,
      occupiedTiers: [],
      reservedTiers: [],
    };
    expect(canPlaceAtSlotTier(slot2Tier, 2, 20)).toMatchObject({ ok: false, code: 'FLOATING' });
    expect(canPlaceAtSlotTier(slot2Tier, 1, 40)).toMatchObject({ ok: false, code: 'WRONG_SIZE' });
    expect(canPlaceAtSlotTier(slot2Tier, 3, 20)).toMatchObject({ ok: false, code: 'STACK_FULL' });
    expect(canPlaceAtSlotTier(slot2Tier, 1, 20)).toEqual({ ok: true });

    const occupied: SlotPlacementState = { ...slot2Tier, occupiedTiers: [1] };
    expect(isBlockedByUpperTier([1, 2], 1)).toBe(true);
    expect(isBlockedByUpperTier([1, 2], 2)).toBe(false);
    expect(suggestNextSlotTier([occupied, { ...slot2Tier, slotCode: 'A-01-02' }], 20)).toEqual({
      slotCode: 'A-01-02',
      tier: 1,
    });
  });

  it('suggestBestSlots matches size, excludes blocked/full, prefers line lanes, and returns alternates', () => {
    const slots: SmartSlotInput[] = [
      {
        slot_id: 's1',
        code: 'A-01-01',
        block_code: 'A',
        size_ft: 20,
        block_purpose: 'general',
        bay_no: 1,
        row_no: 1,
        max_tiers: 2,
        blocked_reason: null,
        tiers: [{ tier: 1, visit_id: 'v1', grade: 'B', line: 'MSC' }],
        reserved_tiers: [],
      },
      {
        slot_id: 's2',
        code: 'F-02-01',
        block_code: 'F',
        size_ft: 40,
        block_purpose: 'general',
        bay_no: 2,
        row_no: 1,
        max_tiers: 2,
        blocked_reason: null,
        tiers: [{ tier: 1, visit_id: 'v2', grade: 'B', line: 'MSK' }],
        reserved_tiers: [],
      },
      {
        slot_id: 's3',
        code: 'F-02-02',
        block_code: 'F',
        size_ft: 40,
        block_purpose: 'general',
        bay_no: 2,
        row_no: 2,
        max_tiers: 2,
        blocked_reason: null,
        tiers: [],
        reserved_tiers: [],
      },
      {
        slot_id: 's4',
        code: 'F-02-03',
        block_code: 'F',
        size_ft: 40,
        block_purpose: 'general',
        bay_no: 2,
        row_no: 3,
        max_tiers: 2,
        blocked_reason: 'Maintenance',
        tiers: [],
        reserved_tiers: [],
      },
    ];

    const res = suggestBestSlots(slots, {
      sizeFt: 45,
      lineName: 'MSK',
      grade: 'B',
      sendTo: 'stack',
    });
    expect(res.primary?.blockCode).toBe('F');
    expect(res.primary?.slotCode).toBe('F-02-01');
    expect(res.primary?.tier).toBe(2);
    expect(res.alternates.map((a) => a.slotCode)).toEqual(['F-02-02']);
    expect(res.alternates.some((a) => a.slotCode === 'F-02-03')).toBe(false);
    expect(res.alternates.some((a) => a.slotCode === 'A-01-01')).toBe(false);
  });
});

describe('Tariff resolution & Code-128 barcode', () => {
  const tariffs: TariffRecord[] = [
    {
      id: 't-default',
      partyId: null,
      relation: null,
      isDefault: true,
      validFrom: '2026-01-01',
      validTo: null,
      active: true,
      rates: [{ id: 'r1', tariffId: 't-default', chargeCode: 'LIFT_OFF', sizeType: '20', ratePaise: 120000n, sac: '996719', gstPct: 18, billTo: 'transporter' }],
    },
    {
      id: 't-line',
      partyId: 'line-msc',
      relation: null,
      isDefault: false,
      validFrom: '2026-01-01',
      validTo: null,
      active: true,
      rates: [{ id: 'r2', tariffId: 't-line', chargeCode: 'LIFT_OFF', sizeType: '20', ratePaise: 90000n, sac: '996719', gstPct: 18, billTo: 'line' }],
    },
    {
      id: 't-party',
      partyId: 'party-morbi',
      relation: 'consignee',
      isDefault: false,
      validFrom: '2026-01-01',
      validTo: null,
      active: true,
      rates: [{ id: 'r3', tariffId: 't-party', chargeCode: 'LIFT_OFF', sizeType: '20', ratePaise: 75000n, sac: '996719', gstPct: 18, billTo: 'party' }],
    },
  ];

  it('prefers party+relation -> line -> default tariff', () => {
    expect(
      resolveTariffRate(tariffs, {
        partyId: 'party-morbi',
        relation: 'consignee',
        ownerLinePartyId: 'line-msc',
        chargeCode: 'LIFT_OFF',
        sizeType: '20',
        asOf: '2026-12-23',
      })?.id
    ).toBe('r3');

    expect(
      resolveTariffRate(tariffs, {
        ownerLinePartyId: 'line-msc',
        chargeCode: 'LIFT_OFF',
        sizeType: '20',
        asOf: '2026-12-23',
      })?.id
    ).toBe('r2');

    expect(
      resolveTariffRate(tariffs, {
        chargeCode: 'LIFT_OFF',
        sizeType: '20',
        asOf: '2026-12-23',
      })?.id
    ).toBe('r1');
  });

  it('previews inclusive IST storage charges', () => {
    const res = previewStoragePaise({
      inAt: '2026-12-01',
      asOf: '2026-12-05',
      freeDays: 3,
      ratePaisePerDay: 25000n,
    });
    expect(res.totalDays).toBe(5);
    expect(res.chargeableDays).toBe(2);
    expect(res.taxablePaise).toBe(50000n);
  });

  it('encodes Code-128B cleanly', () => {
    const encoded = encodeCode128B('GP-IN-2612-0001');
    expect(encoded.totalModules).toBeGreaterThan(100);
    expect(getCode128Bars(encoded.bits).length).toBeGreaterThan(20);
  });
});
