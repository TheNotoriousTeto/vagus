/**
 * Data preparation for the Today timeline (pure, no DOM, unit-tested).
 *
 * The chart draws:
 * - the stress score as a line through the algorithm's 5-min bins, broken at
 *   every bin without a score (sleep, activity, no data): never a line across;
 * - low-confidence stretches flagged so they're drawn dashed;
 * - separate Sleep and Activity lanes, and hatched no-data spans;
 * - heart rate instead of stress while the baseline is still calibrating.
 */
import { BIN_MS, LOW_CONFIDENCE } from '../algo/config';
import type { Band, Bin } from '../algo/types';

export interface StressPoint {
  /** Bin centre, epoch ms. */
  x: number;
  score: number;
  band: Band;
  /** Low confidence (no recent HRV reading, early baseline): drawn dashed. */
  low: boolean;
  /** Index into the day's bins. */
  i: number;
}

export interface HrPoint {
  x: number;
  hr: number;
  i: number;
}

export interface Span {
  start: number;
  end: number;
}

export interface ActivitySpan extends Span {
  /** Logged workout (drawn darker) vs everyday activity or workout recovery. */
  workout: boolean;
}

export interface TimelineModel {
  /** 'hr' while calibrating (or when no bin has a score): grey heart-rate line instead of stress. */
  mode: 'stress' | 'hr';
  /** Runs of consecutive scored bins. The line breaks between runs. */
  segments: StressPoint[][];
  /** Runs of consecutive bins with heart rate (used in 'hr' mode). */
  hrSegments: HrPoint[][];
  hrRange: [number, number] | null;
  sleep: Span[];
  activity: ActivitySpan[];
  /** No data: bins labelled unknown and missing bins between the first and last bin. */
  gaps: Span[];
}

/**
 * A stress line may bridge up to this many unscored bins when they are only
 * everyday activity (a few steps). Sleep, workouts and no-data always break it.
 */
export const MAX_BRIDGE_BINS = 2;

/** Append [start, end) to spans, merging with the previous span when they touch. */
function pushSpan<T extends Span>(spans: T[], span: T, same: (a: T, b: T) => boolean = () => true) {
  const last = spans[spans.length - 1];
  if (last && last.end === span.start && same(last, span)) last.end = span.end;
  else spans.push(span);
}

export function buildTimeline(bins: Bin[], opts: { calibrating?: boolean; now?: number } = {}): TimelineModel {
  // Bins in the future (today, after now) aren't "no data", they just haven't happened.
  if (opts.now !== undefined) {
    const now = opts.now;
    bins = bins.filter((b) => b.t < now);
  }
  const segments: StressPoint[][] = [];
  const hrSegments: HrPoint[][] = [];
  const sleep: Span[] = [];
  const activity: ActivitySpan[] = [];
  const gaps: Span[] = [];
  let seg: StressPoint[] | null = null;
  // Bins since the last scored bin, and whether any of them must break the line.
  let breakBins = 0;
  let hardBreak = false;
  let hrSeg: HrPoint[] | null = null;
  let hrLo = Infinity;
  let hrHi = -Infinity;

  for (let i = 0; i < bins.length; i++) {
    const b = bins[i];
    const prev = bins[i - 1];
    // Missing bins between two bins are a gap too, and break any line.
    if (prev && b.t - prev.t > BIN_MS) {
      pushSpan(gaps, { start: prev.t + BIN_MS, end: b.t });
      hardBreak = true;
      hrSeg = null;
    }
    const span = { start: b.t, end: b.t + BIN_MS };
    const x = b.t + BIN_MS / 2;

    if (b.label === 'sleep') pushSpan(sleep, span);
    else if (b.label === 'workout' || b.label === 'active') {
      const workout = b.label === 'workout' && !b.recovery;
      pushSpan(activity, { ...span, workout }, (a, c) => a.workout === c.workout);
    } else if (b.label === 'unknown') pushSpan(gaps, span);

    if (b.score !== null && b.band) {
      if (!seg || hardBreak || breakBins > MAX_BRIDGE_BINS) segments.push((seg = []));
      seg.push({ x, score: b.score, band: b.band, low: b.conf < LOW_CONFIDENCE, i });
      breakBins = 0;
      hardBreak = false;
    } else {
      breakBins++;
      if (b.label !== 'active') hardBreak = true;
    }

    const hr = b.hrSmooth ?? b.hr;
    if (hr !== null && b.label !== 'unknown') {
      if (!hrSeg) hrSegments.push((hrSeg = []));
      hrSeg.push({ x, hr, i });
      if (hr < hrLo) hrLo = hr;
      if (hr > hrHi) hrHi = hr;
    } else hrSeg = null;
  }

  const mode = opts.calibrating || (segments.length === 0 && hrSegments.length > 0) ? 'hr' : 'stress';
  return {
    mode,
    segments,
    hrSegments,
    hrRange: Number.isFinite(hrLo) ? [hrLo, hrHi] : null,
    sleep,
    activity,
    gaps,
  };
}

/** What the user was doing in a bin, for the inspect tooltip. */
export function binState(b: Bin): string {
  switch (b.label) {
    case 'sleep':
      return 'Asleep';
    case 'workout':
      return b.recovery ? 'Recovering after a workout' : 'Workout';
    case 'active':
      return 'Active';
    case 'unknown':
      return 'No data: watch charging?';
    default:
      return b.noScore === 'calibrating' ? 'At rest · calibrating' : 'At rest';
  }
}

// ---------------------------------------------------------------- range

export type RangeKey = '24h' | '12h' | '6h' | 'waking';
export const RANGE_LABEL: Record<RangeKey, string> = { '24h': '24 h', '12h': '12 h', '6h': '6 h', waking: 'Waking' };
const H = 3_600_000;

/** Number of aligned windows per day for 12 h / 6 h (00–12, 12–24 / 00–06, …). */
export function windowCount(key: RangeKey): number {
  return key === '12h' ? 2 : key === '6h' ? 4 : 1;
}

/**
 * Default window index for 12 h / 6 h: the one containing "now" (today) or
 * the last bin with data (past days).
 */
export function defaultWindowIndex(key: RangeKey, dayStartMs: number, bins: Bin[], now: number): number {
  const n = windowCount(key);
  if (n === 1) return 0;
  const lastData = [...bins].reverse().find((b) => b.label !== 'unknown');
  const ref = now >= dayStartMs && now < dayStartMs + 24 * H ? now : lastData ? lastData.t : dayStartMs + 12 * H;
  const len = 24 / n;
  return Math.max(0, Math.min(n - 1, Math.floor((ref - dayStartMs) / (len * H))));
}

/**
 * Waking hours: from the end of the night's sleep (before noon) to the start
 * of the evening's sleep (after 18:00). Falls back to 07:00 and the end of
 * the day (or a little past now, for today).
 */
export function wakingWindow(bins: Bin[], dayStartMs: number, now: number): Span {
  const noon = dayStartMs + 12 * H;
  const evening = dayStartMs + 18 * H;
  const dayEnd = dayStartMs + 24 * H;
  let wake = dayStartMs + 7 * H;
  let lastMorningSleep: Bin | undefined;
  for (const b of bins) if (b.label === 'sleep' && b.t < noon) lastMorningSleep = b;
  if (lastMorningSleep) wake = lastMorningSleep.t + BIN_MS;
  const bed = bins.find((b) => b.label === 'sleep' && b.t >= evening);
  let end = bed ? bed.t : dayEnd;
  if (!bed && now >= dayStartMs && now < dayEnd) end = Math.min(dayEnd, Math.max(now + H, wake + 3 * H));
  if (end - wake < 2 * H) return { start: dayStartMs, end: dayEnd };
  return { start: wake, end };
}

export function rangeWindow(key: RangeKey, index: number, dayStartMs: number, bins: Bin[], now: number): Span {
  if (key === 'waking') return wakingWindow(bins, dayStartMs, now);
  const n = windowCount(key);
  const len = (24 / n) * H;
  const i = Math.max(0, Math.min(n - 1, index));
  return { start: dayStartMs + i * len, end: dayStartMs + (i + 1) * len };
}

/** Axis ticks: every 3 h (every hour for windows of 6 h or less), on whole local hours. */
export function hourTicks(win: Span, dayStartMs: number): number[] {
  const step = win.end - win.start <= 6 * H ? H : 3 * H;
  const first = dayStartMs + Math.ceil((win.start - dayStartMs) / step) * step;
  const out: number[] = [];
  for (let t = first; t <= win.end; t += step) out.push(t);
  return out;
}

// ---------------------------------------------------------------- drawing helpers

/**
 * Monotone cubic (Fritsch–Carlson) tangents. The curve passes through every
 * point and never overshoots, so peaks are drawn at their true height.
 */
export function monotoneTangents(xs: number[], ys: number[]): number[] {
  const n = xs.length;
  if (n < 2) return new Array(n).fill(0);
  const d: number[] = [];
  for (let i = 0; i < n - 1; i++) d.push((ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i] || 1));
  const m = new Array<number>(n);
  m[0] = d[0];
  m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) {
      m[i] = 0;
      m[i + 1] = 0;
      continue;
    }
    const a = m[i] / d[i];
    const b = m[i + 1] / d[i];
    const s = a * a + b * b;
    if (s > 9) {
      const t = 3 / Math.sqrt(s);
      m[i] = t * a * d[i];
      m[i + 1] = t * b * d[i];
    }
  }
  return m;
}
