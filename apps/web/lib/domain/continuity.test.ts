import { describe, expect, it } from 'vitest';
import {
  SHEET_ORDER,
  buildIso6346InvalidExcelFormula,
  cleanContainerNo,
  cleanRupeesToPaise,
  cleanTruckNo,
  deterministicCommandId,
  formatBackupNumber,
  formatBackupRef,
  isBackupNumber,
  normalizeInMobile,
  parseBackupBool,
  parseBackupNumberSeq,
  parseIstDateTimeToIso,
  sortImportRowsByTime,
} from './continuity';

describe('continuity domain helpers', () => {
  it('cleans container numbers, truck numbers, and Indian mobiles', () => {
    expect(cleanContainerNo('MSKU 483452 1')).toBe('MSKU4834521');
    expect(cleanContainerNo('msku-4834521')).toBe('MSKU4834521');
    expect(cleanTruckNo('gj-12 ab 1234')).toBe('GJ12AB1234');
    expect(normalizeInMobile('+91 98765-43210')).toBe('9876543210');
    expect(normalizeInMobile('09876543210')).toBe('9876543210');
    expect(normalizeInMobile('919876543210')).toBe('9876543210');
    expect(normalizeInMobile('12345')).toBeNull();
  });

  it('converts DD-MM-YYYY + HH:MM IST cleanly to UTC ISO and rejects bad dates', () => {
    expect(parseIstDateTimeToIso('28-12-2026', '09:10')).toBe('2026-12-28T03:40:00.000Z');
    expect(parseIstDateTimeToIso('28-12-2026', 0.5)).toBe('2026-12-28T06:30:00.000Z');
    expect(parseIstDateTimeToIso('31-02-2026', '10:00')).toBeNull();
    expect(parseIstDateTimeToIso('28-12-2026', '25:00')).toBeNull();
  });

  it('formats and validates backup paper numbers', () => {
    expect(formatBackupNumber('GP_IN', 7)).toBe('GP-IN-BKP-0007');
    expect(formatBackupNumber('RCPT', 102)).toBe('RCPT-BKP-0102');
    expect(isBackupNumber('GP-IN-BKP-0007')).toBe(true);
    expect(isBackupNumber('GP-IN-2612-00021')).toBe(false);
    expect(parseBackupNumberSeq('GP_IN', 'gp-in-bkp-0007')).toBe(7);
    expect(parseBackupNumberSeq('GP_OUT', 'GP-IN-BKP-0007')).toBeNull();
  });

  it('converts rupees to bigint-safe integer paise and parses booleans', () => {
    expect(cleanRupeesToPaise('₹1,234.50')).toBe(123450);
    expect(cleanRupeesToPaise(500)).toBe(50000);
    expect(cleanRupeesToPaise('')).toBeNull();
    expect(parseBackupBool('Yes')).toBe(true);
    expect(parseBackupBool('હા')).toBe(true);
    expect(parseBackupBool('No')).toBe(false);
  });

  it('sorts rows strictly by occurred_at, sheet order, then row_no', () => {
    const sorted = sortImportRowsByTime([
      { id: 'out', occurred_at: '2026-12-28T05:30:00.000Z', sheet_order: SHEET_ORDER.Gate_Out, row_no: 1 },
      { id: 'in', occurred_at: '2026-12-28T03:40:00.000Z', sheet_order: SHEET_ORDER.Gate_In, row_no: 2 },
      { id: 'ro', occurred_at: '2026-12-28T03:40:00.000Z', sheet_order: SHEET_ORDER.Release_Orders, row_no: 1 },
      { id: 'mv', occurred_at: '2026-12-28T04:10:00.000Z', sheet_order: SHEET_ORDER.Moves, row_no: 1 },
    ]);
    expect(sorted.map((r) => r.id)).toEqual(['ro', 'in', 'mv', 'out']);
  });

  it('produces stable RFC 4122 UUID v5 command IDs for idempotent replay', () => {
    const a = deterministicCommandId('pack-1', 'Gate_In', 14, 'arrive');
    const b = deterministicCommandId('pack-1', 'Gate_In', 14, 'arrive');
    const c = deterministicCommandId('pack-1', 'Gate_In', 14, 'complete');
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it('generates a classic Excel/LibreOffice ISO 6346 invalid formula and backup provenance text', () => {
    const f = buildIso6346InvalidExcelFormula('D2');
    expect(f).toContain('INDEX(');
    expect(f).toContain('MOD(MOD(');
    expect(f).toContain('D2');
    expect(formatBackupRef('Rakesh', 'Gate_In', 14)).toBe(
      'entered from backup sheet by Rakesh · sheet row Gate_In 14'
    );
  });
});
