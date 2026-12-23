// Pure login-ID helpers so depot staff can sign in with a short User ID (e.g. "dinesh")
// or a full email address. Zero React, zero Supabase.

export const LOCAL_LOGIN_DOMAIN = 'users.mapsecy.local';

/**
 * Convert a User ID or email into the canonical email stored in Supabase Auth.
 * - "ops@mapsecy.in" -> "ops@mapsecy.in"
 * - "Dinesh" -> "dinesh@users.mapsecy.local"
 * - "Surveyor_01" -> "surveyor_01@users.mapsecy.local"
 */
export function normalizeLoginIdToEmail(raw: string): string {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return '';
  if (trimmed.includes('@')) return trimmed;
  const safe = trimmed.replace(/[^a-z0-9._-]/g, '');
  if (!safe) return '';
  return `${safe}@${LOCAL_LOGIN_DOMAIN}`;
}

/**
 * Strip the synthetic local domain when showing a short User ID to operators.
 */
export function formatDisplayLoginId(email: string): string {
  const trimmed = email.trim().toLowerCase();
  const suffix = `@${LOCAL_LOGIN_DOMAIN}`;
  if (trimmed.endsWith(suffix)) {
    return trimmed.slice(0, -suffix.length);
  }
  return trimmed;
}
