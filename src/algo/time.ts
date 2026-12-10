/**
 * Local-time helpers. The algorithm works on UTC instants. A `Tz` gives the
 * UTC offset (minutes) in effect at an instant, so day boundaries and
 * time-of-day follow the user's local clock, including across DST changes.
 */
export type Tz = number | ((ms: number) => number);

/** The device's timezone (browser). */
export const deviceTz: Tz = (ms) => -new Date(ms).getTimezoneOffset();

export function offsetAt(tz: Tz, ms: number): number {
  return typeof tz === 'number' ? tz : tz(ms);
}

/** Local wall-clock as a fake-UTC ms value (use getUTC* on it). */
export function localWall(tz: Tz, ms: number): number {
  return ms + offsetAt(tz, ms) * 60_000;
}

/** Local hour of day as a fraction, 0 ≤ h < 24. */
export function localHour(tz: Tz, ms: number): number {
  const w = localWall(tz, ms);
  const d = new Date(w);
  return d.getUTCHours() + d.getUTCMinutes() / 60 + d.getUTCSeconds() / 3600;
}

/** Local date key "YYYY-MM-DD". */
export function dayKey(tz: Tz, ms: number): string {
  return new Date(localWall(tz, ms)).toISOString().slice(0, 10);
}

/** UTC instant of local midnight starting the given day key. */
export function dayStart(tz: Tz, key: string): number {
  const [y, m, d] = key.split('-').map(Number);
  const wall = Date.UTC(y, m - 1, d);
  // Two passes handle a DST change near midnight.
  let ms = wall - offsetAt(tz, wall) * 60_000;
  ms = wall - offsetAt(tz, ms) * 60_000;
  return ms;
}

export function addDays(key: string, n: number): string {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** Inclusive list of day keys from a to b. */
export function dayRange(a: string, b: string): string[] {
  const out: string[] = [];
  for (let k = a; k <= b; k = addDays(k, 1)) out.push(k);
  return out;
}

/** ISO week key "YYYY-Www" (weeks start Monday). */
export function isoWeekKey(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  const dow = (date.getUTCDay() + 6) % 7; // Mon = 0
  date.setUTCDate(date.getUTCDate() - dow + 3); // Thursday of this week
  const year = date.getUTCFullYear();
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const week = 1 + Math.round(((date.getTime() - jan4.getTime()) / 86_400_000 - 3 + ((jan4.getUTCDay() + 6) % 7)) / 7);
  return `${year}-W${String(week).padStart(2, '0')}`;
}

/** Monday of the week containing `day`. */
export function weekStart(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  const dow = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
  return addDays(day, -dow);
}
