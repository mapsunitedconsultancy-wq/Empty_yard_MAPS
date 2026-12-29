import { describe, expect, it } from 'vitest';
import {
  encodeGateOutRemarks,
  parseGateOutSurveyDetails,
} from './gate-out-survey';

describe('gate-out survey metadata codec', () => {
  it('encodes all check & slot fields into a readable header plus notes', () => {
    const encoded = encodeGateOutRemarks('Seal intact, slight scuff on left door', {
      release_order_no: 'RO-2612-0009',
      release_order_line_id: 'line-123',
      truck_no: 'GJ12AT5432',
      driver_name: 'Ramesh Patel',
      driver_mobile: '9876543210',
      seal_no: 'MSC-9901',
      appointment_slot: '10:00-10:30',
    });

    expect(encoded).toContain('[GATE-OUT] RO: RO-2612-0009');
    expect(encoded).toContain('Truck: GJ12AT5432');
    expect(encoded).toContain('Driver: Ramesh Patel');
    expect(encoded).toContain('Mobile: 9876543210');
    expect(encoded).toContain('Seal: MSC-9901');
    expect(encoded).toContain('Window: 10:00-10:30');
    expect(encoded).toContain('Seal intact, slight scuff on left door');

    const parsed = parseGateOutSurveyDetails(null, encoded, null);
    expect(parsed.meta).toEqual({
      release_order_line_id: 'line-123',
      release_order_no: 'RO-2612-0009',
      truck_no: 'GJ12AT5432',
      driver_name: 'Ramesh Patel',
      driver_mobile: '9876543210',
      seal_no: 'MSC-9901',
      appointment_slot: '10:00-10:30',
    });
    expect(parsed.notes).toBe('Seal intact, slight scuff on left door');
  });

  it('prefers JSONB gate_out_meta over remarks fallback', () => {
    const parsed = parseGateOutSurveyDetails(
      {
        truck_no: 'GJ12BT9999',
        driver_name: 'Mahesh',
        driver_mobile: '9998887776',
        release_order_no: 'RO-NEW',
        release_order_line_id: 'line-new',
        appointment_slot: '14:00-14:30',
      },
      '[GATE-OUT] Truck: GJ12AT0001 | Driver: Old\nCheck hinges',
      'SEAL-XYZ'
    );

    expect(parsed.meta.truck_no).toBe('GJ12BT9999');
    expect(parsed.meta.driver_name).toBe('Mahesh');
    expect(parsed.meta.driver_mobile).toBe('9998887776');
    expect(parsed.meta.seal_no).toBe('SEAL-XYZ');
    expect(parsed.meta.appointment_slot).toBe('14:00-14:30');
    expect(parsed.notes).toBe('Check hinges');
  });

  it('returns clean nulls and preserves plain remarks for legacy rows', () => {
    const parsed = parseGateOutSurveyDetails(null, 'No damages noticed', null);
    expect(parsed.meta).toEqual({
      release_order_line_id: null,
      release_order_no: null,
      truck_no: null,
      driver_name: null,
      driver_mobile: null,
      seal_no: null,
      appointment_slot: null,
    });
    expect(parsed.notes).toBe('No damages noticed');
  });
});
