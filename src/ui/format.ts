import type { Band, BinLabel } from '../algo/types';

export const BAND_LABEL: Record<Band, string> = { rest: 'Rest', low: 'Low', medium: 'Medium', high: 'High' };

/** Read a CSS colour token (they switch with light/dark mode). */
export function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || '#888';
}

export function bandColor(b: Band): string {
  return cssVar(`--${b}`);
}

export function labelText(l: BinLabel, recovery = false): string {
  switch (l) {
    case 'sleep':
      return 'Sleep';
    case 'workout':
      return recovery ? 'Workout recovery' : 'Workout';
    case 'active':
      return 'Activity';
    case 'rest':
      return 'Rest';
    default:
      return 'No data';
  }
}

const timeFmt = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });
const dayFmt = new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
const shortDayFmt = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
const weekdayFmt = new Intl.DateTimeFormat(undefined, { weekday: 'narrow' });
const monthDayFmt = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });
const dateTimeFmt = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export const fmtTime = (ms: number) => timeFmt.format(ms);
export const fmtDateTime = (ms: number) => dateTimeFmt.format(ms);

/** Day key → Date at local noon (safe for formatting). */
export function keyToDate(key: string): Date {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d, 12);
}
export const fmtDay = (key: string) => dayFmt.format(keyToDate(key));
export const fmtShortDay = (key: string) => shortDayFmt.format(keyToDate(key));
export const fmtWeekday = (key: string) => weekdayFmt.format(keyToDate(key));
export const fmtMonthDay = (key: string) => monthDayFmt.format(keyToDate(key));

export function fmtAgo(ms: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} h ago`;
  return `${Math.round(h / 24)} days ago`;
}

export function fmtMinutes(min: number): string {
  if (min < 60) return `${Math.round(min)} min`;
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  return m ? `${h} h ${m} min` : `${h} h`;
}

export const pct = (x: number) => `${Math.round(x * 100)}%`;

export function signed(n: number, digits = 0): string {
  const v = n.toFixed(digits);
  return n > 0 ? `+${v}` : v;
}

export const EXPLAINER =
  'Measures nervous-system arousal at rest relative to your baseline. Caffeine, illness, excitement and heat can raise it too.';
