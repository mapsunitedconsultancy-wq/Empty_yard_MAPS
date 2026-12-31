// Pure Asia/Kolkata (IST) date & Indian Financial Year helpers.
// NOTE: Authoritative "today", expiry, and storage days are always computed in Postgres.
// These functions are strictly for display formatting and instant client previews.

const IST_OFFSET_MS = 330 * 60 * 1000; // UTC+05:30 (India has no DST)

function toIstDate(value: string | Date): Date | null {
  const d = typeof value === 'string' ? new Date(value) : value;
  if (Number.isNaN(d.getTime())) return null;
  return new Date(d.getTime() + IST_OFFSET_MS);
}

/** Returns YYYY-MM-DD in Asia/Kolkata. */
export function istDateKey(value: string | Date = new Date()): string {
  const ist = toIstDate(value);
  if (!ist) return '';
  const y = ist.getUTCFullYear();
  const m = String(ist.getUTCMonth() + 1).padStart(2, '0');
  const day = String(ist.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Display format required by AGENTS.md rule 10: DD-MM-YYYY. */
export function formatIstDate(value: string | Date | null | undefined): string {
  if (!value) return '—';
  const ist = toIstDate(value);
  if (!ist) return '—';
  const day = String(ist.getUTCDate()).padStart(2, '0');
  const mon = String(ist.getUTCMonth() + 1).padStart(2, '0');
  const yr = ist.getUTCFullYear();
  return `${day}-${mon}-${yr}`;
}

/** Display format: HH:mm (24-hour IST). */
export function formatIstTime(value: string | Date | null | undefined): string {
  if (!value) return '—';
  const ist = toIstDate(value);
  if (!ist) return '—';
  return `${String(ist.getUTCHours()).padStart(2, '0')}:${String(ist.getUTCMinutes()).padStart(2, '0')}`;
}

/** Display format required by AGENTS.md rule 10: DD-MM-YYYY HH:mm. */
export function formatIstDateTime(value: string | Date | null | undefined): string {
  if (!value) return '—';
  const ist = toIstDate(value);
  if (!ist) return '—';
  return `${formatIstDate(value)} ${formatIstTime(value)}`;
}

/** Indian Financial Year (April–March), mirroring app.indian_fy(date). */
export function indianFy(dateKeyOrDate: string | Date = new Date()): string {
  const key = typeof dateKeyOrDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateKeyOrDate)
    ? dateKeyOrDate
    : istDateKey(dateKeyOrDate);
  const parts = key.split('-').map(Number);
  const year = parts[0] ?? 2026;
  const month = parts[1] ?? 1;
  if (month >= 4) {
    return `${year}-${String((year + 1) % 100).padStart(2, '0')}`;
  }
  return `${year - 1}-${String(year % 100).padStart(2, '0')}`;
}

function dayNumberFromKey(dateKey: string): number {
  const parts = dateKey.split('-').map(Number);
  const y = parts[0] ?? 1970;
  const m = parts[1] ?? 1;
  const d = parts[2] ?? 1;
  return Math.floor(Date.UTC(y, m - 1, d) / 86_400_000);
}

/**
 * Inclusive IST calendar days between gate-in and as-of date.
 * Mirrors app.accrue_visit_storage: greatest(1, (as_of_date - in_date_ist) + 1).
 */
export function storageDaysIst(
  inAt: string | Date,
  asOf: string | Date = new Date()
): number {
  const inKey = typeof inAt === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(inAt) ? inAt : istDateKey(inAt);
  const asOfKey = typeof asOf === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(asOf) ? asOf : istDateKey(asOf);
  if (!inKey || !asOfKey) return 1;
  return Math.max(1, dayNumberFromKey(asOfKey) - dayNumberFromKey(inKey) + 1);
}

/** Whole IST calendar days from today until target YYYY-MM-DD (negative if past). */
export function daysUntilIst(
  targetDate: string | Date | null | undefined,
  todayKey: string = istDateKey(new Date())
): number | null {
  if (!targetDate) return null;
  const targetKey =
    typeof targetDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(targetDate)
      ? targetDate
      : istDateKey(targetDate);
  if (!targetKey || !todayKey) return null;
  return dayNumberFromKey(targetKey) - dayNumberFromKey(todayKey);
}

/** True when a YYYY-MM-DD validity date ends today or within `withinDays` days (inclusive). */
export function isEndingSoon(
  targetDate: string | Date | null | undefined,
  todayKey: string = istDateKey(new Date()),
  withinDays = 3
): boolean {
  const diff = daysUntilIst(targetDate, todayKey);
  return diff !== null && diff >= 0 && diff <= withinDays;
}

/** Formats a UTC ISO timestamp or Date as YYYY-MM-DDTHH:mm in Asia/Kolkata for datetime-local inputs. */
export function isoToIstDateTimeLocal(value: string | Date | null | undefined): string {
  if (!value) return '';
  const ist = toIstDate(value);
  if (!ist) return '';
  const y = ist.getUTCFullYear();
  const m = String(ist.getUTCMonth() + 1).padStart(2, '0');
  const d = String(ist.getUTCDate()).padStart(2, '0');
  const hh = String(ist.getUTCHours()).padStart(2, '0');
  const mm = String(ist.getUTCMinutes()).padStart(2, '0');
  return `${y}-${m}-${d}T${hh}:${mm}`;
}

/** Interprets a datetime-local string (YYYY-MM-DDTHH:mm) as Asia/Kolkata (+05:30) and returns UTC ISO. */
export function istDateTimeLocalToIso(raw: string | null | undefined): string | null {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (!m) return null;
  const sec = m[6] ?? '00';
  const dt = new Date(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${sec}+05:30`);
  if (Number.isNaN(dt.getTime())) return null;
  return dt.toISOString();
}
