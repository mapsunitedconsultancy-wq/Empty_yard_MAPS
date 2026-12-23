import { describe, expect, it } from 'vitest';
import {
  LOCAL_LOGIN_DOMAIN,
  formatDisplayLoginId,
  normalizeLoginIdToEmail,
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
});
