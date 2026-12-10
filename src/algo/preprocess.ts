import type { Sample } from '../model/types';
import * as C from './config';
import { median } from './stats';
import { dayKey, dayStart, addDays, localHour, type Tz } from './time';
import type { Bin, HrvPoint } from './types';

/** Samples split by type, validated and sorted by start. */
export interface Prepared {
  hr: Sample[];
  hrv: Sample[];
  rhr: Sample[];
  steps: Sample[];
  energy: Sample[];
  sleep: Sample[];
  resp: Sample[];
  wtemp: Sample[];
  workout: Sample[];
  mindful: Sample[];
  /** HR samples dropped as outliers / re-wear settling. */
  rejectedHr: number;
}

function inRange(v: number | undefined, [lo, hi]: readonly [number, number]): boolean {
  return typeof v === 'number' && v >= lo && v <= hi;
}

/**
 * Drop physiologically impossible HR, isolated jumps (sensor glitches), and HR
 * in the first minutes after the watch is put back on.
 */
export function filterHr(hr: Sample[]): { kept: Sample[]; rejected: number } {
  const valid = hr.filter((s) => inRange(s.v, C.VALID_RANGE.hr)).sort((a, b) => a.s - b.s);
  const win = C.HR_JUMP_WINDOW_MIN * 60_000;
  const kept: Sample[] = [];
  let lo = 0;
  let hi = 0;
  let settleUntil = -Infinity;
  const gapMs = C.MAX_INTERP_GAP_MIN * 60_000;
  for (let i = 0; i < valid.length; i++) {
    const s = valid[i];
    // Re-wear settling: the first minutes after a long gap are unreliable.
    if (i > 0 && s.s - valid[i - 1].s > gapMs) settleUntil = s.s + C.WEAR_ON_SETTLE_MIN * 60_000;
    if (s.s < settleUntil) continue;
    while (valid[lo].s < s.s - win) lo++;
    while (hi + 1 < valid.length && valid[hi + 1].s <= s.s + win) hi++;
    const neighbours: number[] = [];
    for (let j = lo; j <= hi; j++) if (j !== i) neighbours.push(valid[j].v!);
    if (neighbours.length >= C.HR_JUMP_MIN_NEIGHBOURS && Math.abs(s.v! - median(neighbours)) > C.HR_JUMP_MAX_BPM) {
      continue;
    }
    kept.push(s);
  }
  return { kept, rejected: hr.length - kept.length };
}

export function prepare(samples: Sample[]): Prepared {
  const by: Record<string, Sample[]> = {};
  for (const s of samples) (by[s.t] ??= []).push(s);
  const sorted = (t: string, pred: (s: Sample) => boolean = () => true) =>
    (by[t] ?? []).filter(pred).sort((a, b) => a.s - b.s);
  const { kept, rejected } = filterHr(by.hr ?? []);
  return {
    hr: kept,
    hrv: sorted('hrv', (s) => inRange(s.v, C.VALID_RANGE.hrv)),
    rhr: sorted('rhr', (s) => inRange(s.v, C.VALID_RANGE.rhr)),
    steps: sorted('steps', (s) => typeof s.v === 'number' && s.v >= 0),
    energy: sorted('energy', (s) => typeof s.v === 'number' && s.v >= 0),
    sleep: sorted('sleep'),
    resp: sorted('resp', (s) => inRange(s.v, C.VALID_RANGE.resp)),
    wtemp: sorted('wtemp', (s) => typeof s.v === 'number' && Number.isFinite(s.v)),
    workout: sorted('workout'),
    mindful: sorted('mindful'),
    rejectedHr: rejected,
  };
}

/** Day keys spanned by the samples (full local days). */
export function spanDays(p: Prepared, tz: Tz): { first: string; last: string } | null {
  let lo = Infinity;
  let hi = -Infinity;
  for (const list of [p.hr, p.hrv, p.sleep, p.steps, p.energy, p.workout, p.resp, p.wtemp, p.rhr]) {
    for (const s of list) {
      if (s.s < lo) lo = s.s;
      if (s.e > hi) hi = s.e;
    }
  }
  if (!Number.isFinite(lo)) return null;
  return { first: dayKey(tz, lo), last: dayKey(tz, hi) };
}

export interface Timeline {
  bins: Bin[];
  t0: number;
  /** Index of the bin containing ms, or -1. */
  index(ms: number): number;
}

function emptyBin(t: number, tz: Tz): Bin {
  return {
    t,
    day: dayKey(tz, t),
    hour: localHour(tz, t + C.BIN_MS / 2),
    label: 'unknown',
    recovery: false,
    hr: null,
    hrN: 0,
    hrSmooth: null,
    steps: 0,
    kcal: 0,
    stepsPrev: 0,
    score: null,
    band: null,
    conf: 0,
    expectedHr: null,
    zR: null,
    zH: null,
    S: null,
    hrvDistMin: null,
  };
}

/** Spread an interval quantity over the bins it overlaps, proportionally. Returns per-bin sums per source. */
function prorate(
  samples: Sample[],
  tl: { t0: number; n: number },
): Float64Array {
  // Sum per (source, bin), then take the max across sources so iPhone + Watch
  // step samples for the same walk don't double count.
  const bySource = new Map<string, Float64Array>();
  for (const s of samples) {
    const key = s.src ?? '';
    let arr = bySource.get(key);
    if (!arr) bySource.set(key, (arr = new Float64Array(tl.n)));
    const start = s.s;
    const end = Math.max(s.e, s.s + 1);
    const dur = end - start;
    const i0 = Math.max(0, Math.floor((start - tl.t0) / C.BIN_MS));
    const i1 = Math.min(tl.n - 1, Math.floor((end - 1 - tl.t0) / C.BIN_MS));
    for (let i = i0; i <= i1; i++) {
      const bs = tl.t0 + i * C.BIN_MS;
      const overlap = Math.min(end, bs + C.BIN_MS) - Math.max(start, bs);
      if (overlap > 0) arr[i] += (s.v! * overlap) / dur;
    }
  }
  const out = new Float64Array(tl.n);
  for (const arr of bySource.values()) for (let i = 0; i < tl.n; i++) if (arr[i] > out[i]) out[i] = arr[i];
  return out;
}

/** Recovery tail length after a workout, minutes. */
export function recoveryTailMin(durationMin: number, meanHr: number | null): number {
  const intensity =
    meanHr === null
      ? 0.6
      : Math.min(
          1,
          Math.max(
            C.WORKOUT_INTENSITY_FLOOR,
            (meanHr - C.WORKOUT_INTENSITY_HR_LOW) / (C.WORKOUT_INTENSITY_HR_HIGH - C.WORKOUT_INTENSITY_HR_LOW),
          ),
        );
  const tail = C.WORKOUT_TAIL_MIN + C.WORKOUT_TAIL_PER_WORKOUT_MIN * durationMin * intensity;
  return Math.min(C.WORKOUT_TAIL_MAX, Math.max(C.WORKOUT_TAIL_MIN, tail));
}

/**
 * Build the 5-minute timeline over whole local days [firstDay, lastDay] and
 * label each bin sleep / workout / active / rest / unknown.
 */
export function buildTimeline(p: Prepared, tz: Tz, firstDay: string, lastDay: string): Timeline {
  const t0 = dayStart(tz, firstDay);
  const tEnd = dayStart(tz, addDays(lastDay, 1));
  const n = Math.ceil((tEnd - t0) / C.BIN_MS);
  const bins: Bin[] = new Array(n);
  for (let i = 0; i < n; i++) bins[i] = emptyBin(t0 + i * C.BIN_MS, tz);
  const index = (ms: number) => {
    const i = Math.floor((ms - t0) / C.BIN_MS);
    return i >= 0 && i < n ? i : -1;
  };

  // --- HR: mean of samples in each bin.
  const sum = new Float64Array(n);
  for (const s of p.hr) {
    const i = index(s.s);
    if (i < 0) continue;
    sum[i] += s.v!;
    bins[i].hrN++;
  }
  for (let i = 0; i < n; i++) if (bins[i].hrN > 0) bins[i].hr = sum[i] / bins[i].hrN;

  // --- Steps and active energy.
  const steps = prorate(p.steps, { t0, n });
  const kcal = prorate(p.energy, { t0, n });
  const prevBins = Math.round(C.STEPS_PREV_WINDOW_MIN / C.BIN_MIN);
  for (let i = 0; i < n; i++) {
    bins[i].steps = steps[i];
    bins[i].kcal = kcal[i];
    let sp = 0;
    for (let j = Math.max(0, i - prevBins); j < i; j++) sp += steps[j];
    bins[i].stepsPrev = sp;
  }

  // --- Sleep: bins whose centre lies inside a sleep-stage sample.
  const isSleep = new Uint8Array(n);
  for (const s of p.sleep) {
    if (!C.SLEEP_STAGES.has(s.str ?? '')) continue;
    const i0 = Math.max(0, Math.floor((s.s - t0) / C.BIN_MS) - 1);
    for (let i = i0; i < n && bins[i].t + C.BIN_MS / 2 < s.e; i++) {
      if (bins[i].t + C.BIN_MS / 2 >= s.s) isSleep[i] = 1;
    }
  }

  // --- Workouts plus recovery tail.
  const isWorkout = new Uint8Array(n);
  const isRecovery = new Uint8Array(n);
  for (const w of p.workout) {
    const hrIn = p.hr.filter((h) => h.s >= w.s && h.s <= w.e).map((h) => h.v!);
    const meanHr = hrIn.length ? hrIn.reduce((a, b) => a + b, 0) / hrIn.length : null;
    const tail = recoveryTailMin((w.e - w.s) / 60_000, meanHr) * 60_000;
    for (let i = Math.max(0, index(w.s)); i >= 0 && i < n && bins[i].t < w.e + tail; i++) {
      if (bins[i].t + C.BIN_MS <= w.s) continue;
      if (bins[i].t < w.e) isWorkout[i] = 1;
      else isRecovery[i] = 1;
    }
  }

  // --- Activity flags (needed before interpolation).
  const isActive = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    isActive[i] = Number(
      steps[i] > C.ACTIVE_STEPS_PER_BIN ||
        (i > 0 && steps[i - 1] > C.ACTIVE_STEPS_PER_BIN) ||
        kcal[i] > C.ACTIVE_KCAL_PER_BIN ||
        (i > 0 && kcal[i - 1] > C.ACTIVE_KCAL_PER_BIN),
    );
  }
  const moving = (i: number) => isWorkout[i] === 1 || isRecovery[i] === 1 || isActive[i] === 1;

  // --- HR: linear interpolation into empty bins, only across gaps ≤ MAX_INTERP_GAP_MIN,
  // and never from a sample taken while moving (that would leak exercise HR into rest bins).
  const maxGap = C.MAX_INTERP_GAP_MIN * 60_000;
  for (let k = 0; k + 1 < p.hr.length; k++) {
    const a = p.hr[k];
    const b = p.hr[k + 1];
    if (b.s - a.s > maxGap || b.s - a.s <= 0) continue;
    const ia = index(a.s);
    const ib = index(b.s);
    if (ia < 0 || ib < 0 || moving(ia) || moving(ib)) continue;
    for (let i = ia + 1; i < ib; i++) {
      if (bins[i].hrN > 0 || bins[i].hr !== null) continue;
      const tc = bins[i].t + C.BIN_MS / 2;
      const f = (tc - a.s) / (b.s - a.s);
      bins[i].hr = a.v! + f * (b.v! - a.v!);
    }
  }

  // --- Labels. Precedence: workout > sleep > active > rest > unknown.
  for (let i = 0; i < n; i++) {
    const b = bins[i];
    if (isWorkout[i] || isRecovery[i]) {
      b.label = 'workout';
      b.recovery = !isWorkout[i];
    } else if (isSleep[i]) b.label = 'sleep';
    else if (isActive[i]) b.label = 'active';
    else if (b.hr !== null) b.label = 'rest';
    else b.label = 'unknown';
  }

  // --- Smoothed HR for rest bins (centred window over neighbouring rest bins).
  for (let i = 0; i < n; i++) {
    if (bins[i].label !== 'rest') continue;
    let sum = 0;
    let cnt = 0;
    for (let j = Math.max(0, i - C.SMOOTH_BINS); j <= Math.min(n - 1, i + C.SMOOTH_BINS); j++) {
      if (bins[j].label === 'rest' && bins[j].hr !== null) {
        sum += bins[j].hr!;
        cnt++;
      }
    }
    bins[i].hrSmooth = sum / cnt;
  }

  return { bins, t0, index };
}

/** Classify HRV samples by the bin they fall in. */
export function hrvPoints(p: Prepared, tl: Timeline, tz: Tz): HrvPoint[] {
  const out: HrvPoint[] = [];
  for (const s of p.hrv) {
    const t = (s.s + s.e) / 2;
    const i = tl.index(t);
    const label = i >= 0 ? tl.bins[i].label : 'unknown';
    out.push({
      t,
      ms: s.v!,
      ln: Math.log(s.v!),
      day: dayKey(tz, t),
      hour: localHour(tz, t),
      asleep: label === 'sleep',
      moving: label === 'active' || label === 'workout',
    });
  }
  return out;
}
