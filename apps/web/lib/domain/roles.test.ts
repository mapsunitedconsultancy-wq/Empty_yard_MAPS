import { describe, expect, it } from 'vitest';
import {
  isPathAllowedForRole,
  isSurveyorOnlyMemberships,
  isSurveyorOnlyRole,
} from './roles';

describe('surveyor role & route scoping', () => {
  it('identifies surveyor-only users without blocking admins or managers', () => {
    expect(isSurveyorOnlyRole('surveyor')).toBe(true);
    expect(isSurveyorOnlyRole('super_admin')).toBe(false);
    expect(isSurveyorOnlyRole('depot_manager')).toBe(false);

    expect(isSurveyorOnlyMemberships(['surveyor'])).toBe(true);
    expect(isSurveyorOnlyMemberships(['surveyor', 'depot_manager'])).toBe(false);
    expect(isSurveyorOnlyMemberships(['surveyor', 'super_admin'])).toBe(false);
    expect(isSurveyorOnlyMemberships(['surveyor', 'company_admin'])).toBe(false);
  });

  it('allows only field/surveyor routes for surveyor role', () => {
    for (const allowed of [
      '/surveyor',
      '/map',
      '/surveys',
      '/mark-location',
      '/photo-archive',
      '/pti',
      '/washing',
      '/mr',
      '/stock?mode=find',
      '/containers/MSCU4829104',
    ]) {
      expect(isPathAllowedForRole('surveyor', allowed)).toBe(true);
    }

    for (const blocked of [
      '/dashboard',
      '/gate-in',
      '/gate-out',
      '/invoices',
      '/tariff',
      '/collections',
      '/damage-recovery',
      '/settings',
      '/settings?tab=roles',
      '/parties',
      '/masters',
      '/contracts',
      '/edi',
      '/mis',
      '/release-orders',
    ]) {
      expect(isPathAllowedForRole('surveyor', blocked)).toBe(false);
      expect(isPathAllowedForRole('super_admin', blocked)).toBe(true);
    }
  });
});
