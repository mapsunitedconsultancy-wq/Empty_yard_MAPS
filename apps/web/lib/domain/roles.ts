// Pure role-based navigation and route access helpers.
// Strictly scopes Surveyor accounts to field/surveyor modules (lesser than Super Admin).

export const SURVEYOR_ALLOWED_PATHS = [
  '/surveyor',
  '/gate-in',
  '/gate-out',
  '/surveys',
  '/logs',
  '/map',
  '/mark-location',
  '/photo-archive',
  '/pti',
  '/washing',
  '/mr',
  '/stock',
] as const;

export function isSurveyorOnlyRole(role: string | null | undefined): boolean {
  return role === 'surveyor';
}

export function isSurveyorOnlyMemberships(roles: string[]): boolean {
  if (!roles.includes('surveyor')) return false;
  return (
    !roles.includes('super_admin') &&
    !roles.includes('company_admin') &&
    !roles.includes('depot_manager')
  );
}

export function isPathAllowedForRole(
  role: string | null | undefined,
  rawHref: string
): boolean {
  if (!isSurveyorOnlyRole(role)) return true;
  const clean = (rawHref.split('?')[0] ?? rawHref).trim();
  if (clean.startsWith('/containers/')) return true;
  return (SURVEYOR_ALLOWED_PATHS as readonly string[]).includes(clean);
}
