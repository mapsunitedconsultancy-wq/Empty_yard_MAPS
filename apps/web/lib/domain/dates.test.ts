import { describe, expect, it } from 'vitest';
import { isoToIstDateTimeLocal, istDateTimeLocalToIso } from './dates';

describe('IST datetime-local helpers for custom Gate-In / Gate-Out timestamps', () => {
  it('converts datetime-local values as Asia/Kolkata (+05:30) to UTC ISO', () => {
    expect(istDateTimeLocalToIso('2026-12-31T14:30')).toBe('2026-12-31T09:00:00.000Z');
    expect(istDateTimeLocalToIso('2026-12-31T00:15')).toBe('2026-12-30T18:45:00.000Z');
    expect(istDateTimeLocalToIso('')).toBeNull();
    expect(istDateTimeLocalToIso('invalid')).toBeNull();
  });

  it('round-trips UTC ISO timestamps to IST datetime-local strings', () => {
    expect(isoToIstDateTimeLocal('2026-12-31T09:00:00.000Z')).toBe('2026-12-31T14:30');
    expect(isoToIstDateTimeLocal('2026-12-30T18:45:00.000Z')).toBe('2026-12-31T00:15');
    expect(isoToIstDateTimeLocal(null)).toBe('');
  });
});
