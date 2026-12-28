import { describe, expect, it } from 'vitest';
import {
  LOCAL_LOGIN_DOMAIN,
  MTR_OPTIONS,
  calculateGstinCheckDigit,
  evaluatePasswordStrength,
  formatDisplayLoginId,
  isSyntheticStaffEmail,
  normalizeLoginIdToEmail,
  validateEmail,
  validateGstin,
  validateOtpToken,
  validatePan,
  validatePhoneIN,
} from './auth';

describe('auth login ID helpers', () => {
  it('converts short user IDs into canonical local emails', () => {
    expect(normalizeLoginIdToEmail('dinesh')).toBe(`dinesh@${LOCAL_LOGIN_DOMAIN}`);
    expect(normalizeLoginIdToEmail('  Surveyor_01  ')).toBe(
      `surveyor_01@${LOCAL_LOGIN_DOMAIN}`
    );
    expect(normalizeLoginIdToEmail('gate.02-in')).toBe(`gate.02-in@${LOCAL_LOGIN_DOMAIN}`);
  });

  it('preserves full email addresses untouched (lowercased)', () => {
    expect(normalizeLoginIdToEmail('OPS@MapsECY.in')).toBe('ops@mapsecy.in');
    expect(normalizeLoginIdToEmail('')).toBe('');
  });

  it('formats display login IDs cleanly', () => {
    expect(formatDisplayLoginId(`dinesh@${LOCAL_LOGIN_DOMAIN}`)).toBe('dinesh');
    expect(formatDisplayLoginId('ops@mapsecy.in')).toBe('ops@mapsecy.in');
  });

  it('validates email, Indian mobile, PAN, GSTIN mod-36 checksum, and password strength', () => {
    expect(validateEmail('admin@oceangate.in').isValid).toBe(true);
    expect(validateEmail('invalid').isValid).toBe(false);

    expect(validatePhoneIN('98250 12345')).toEqual({
      isValid: true,
      normalized: '+919825012345',
      message: 'Valid Indian mobile number',
    });
    expect(validatePhoneIN('5123456789').isValid).toBe(false);

    const prefix14 = '24AARCM6698J1Z';
    const check = calculateGstinCheckDigit(prefix14);
    const validGst = `${prefix14}${check}`;
    expect(validateGstin(validGst).isValid).toBe(true);
    expect(validateGstin(validGst).pan).toBe('AARCM6698J');
    expect(validateGstin(validGst).stateCode).toBe('24');

    const badChar = check === '0' ? '1' : '0';
    expect(validateGstin(`${prefix14}${badChar}`).isValid).toBe(false);
    expect(validatePan('AARCM6698J').isValid).toBe(true);
    expect(validatePan('BADPAN').isValid).toBe(false);

    expect(evaluatePasswordStrength('Strong123', 'Strong123').valid).toBe(true);
    expect(evaluatePasswordStrength('weakpass', 'weakpass').valid).toBe(false);
    expect(evaluatePasswordStrength('Strong123', 'Mismatch1').valid).toBe(false);

    expect(MTR_OPTIONS[0]?.name).toBe('Ocean Gate');
    expect(MTR_OPTIONS[0]?.stateCode).toBe('24');
  });

  it('detects synthetic local staff emails and validates 6/8-digit OTP tokens', () => {
    expect(isSyntheticStaffEmail(`dinesh@${LOCAL_LOGIN_DOMAIN}`)).toBe(true);
    expect(isSyntheticStaffEmail(`  SURVEYOR_01@${LOCAL_LOGIN_DOMAIN.toUpperCase()} `)).toBe(true);
    expect(isSyntheticStaffEmail('admin@oceangate.in')).toBe(false);
    expect(isSyntheticStaffEmail(null)).toBe(false);

    expect(validateOtpToken('123456')).toEqual({
      valid: true,
      token: '123456',
      message: 'Valid OTP code',
    });
    expect(validateOtpToken('1234-5678')).toEqual({
      valid: true,
      token: '12345678',
      message: 'Valid OTP code',
    });
    expect(validateOtpToken('12345').valid).toBe(false);
    expect(validateOtpToken('1234567').valid).toBe(false);
    expect(validateOtpToken('').valid).toBe(false);
  });
});
