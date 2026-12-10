/**
 * Deterministic synthetic Apple Watch data, used by the algorithm tests and by
 * the app's "Demo data" mode. It models a Series 11 wearer who sleeps with the
 * watch on, charges it after waking, has sparse awake HRV, dense workout HR,
 * and a circadian resting HR.
 */
import { sampleId } from '../data/dedupe';
import type { Sample, SampleType } from '../model/types';
import { gaussian, mulberry32 } from '../algo/stats';
import { addDays } from '../algo/time';

export type ScenarioEvent =
  /** Workout (recorded as a Workout sample) at constant HR, with a realistic HR decay afterwards. */
  | { kind: 'run'; start: number; minutes: number; hr: number; type?: string }
  /** Sitting still with HR raised and HRV lowered (e.g. an exam). One HRV sample is taken mid-window. */
  | { kind: 'stress'; start: number; minutes: number; hrDelta: number; hrvLnDelta: number }
  /** Watch off: no samples at all. */
  | { kind: 'gap'; start: number; minutes: number }
  /** The night that ends on `night` (wake-up day) shows an illness pattern. */
  | { kind: 'illness'; night: string; rhrDelta: number; respDelta: number; tempDelta: number; hrvLnDelta?: number }
  /** Shorter sleep on the night ending `night`: wake-up time unchanged, bedtime later. */
  | { kind: 'shortSleep'; night: string; minutes: number };

export interface ScenarioOptions {
  /** First wake-up day, "YYYY-MM-DD". The night before it is included. */
  startDay: string;
  days: number;
  /** Fixed UTC offset of the synthetic user (minutes). */
  tzOffsetMin?: number;
  seed?: number;
  /** Awake HRV samples per day (Apple takes a few background readings). */
  awakeHrvPerDay?: number;
  /** HRV samples per night. */
  sleepHrvPerNight?: number;
  /** Morning charging gap (local start hour, minutes), or null for none. */
  chargeGap?: { hour: number; minutes: number } | null;
  /** Daily walks that should be labelled "active". */
  walks?: boolean;
  restHr?: number;
  sleepHr?: number;
  awakeHrvMs?: number;
  sleepHrvMs?: number;
  /** Std. dev. of per-sample HR noise at rest (bpm). */
  hrNoise?: number;
  events?: ScenarioEvent[];
  src?: string;
}

const MIN = 60_000;
const H = 60 * MIN;

/** UTC instant of a local wall-clock time on `day` for a fixed offset. */
export function localTime(day: string, hour: number, minute = 0, tzOffsetMin = 0): number {
  const [y, m, d] = day.split('-').map(Number);
  return Date.UTC(y, m - 1, d, hour, minute) - tzOffsetMin * MIN;
}

const SLEEP_CYCLE: [string, number][] = [
  ['Core', 40],
  ['Deep', 20],
  ['Core', 10],
  ['REM', 18],
  ['Awake', 2],
];
const WALKS: [number, number, number][] = [
  // [hour, minute, duration min]
  [8, 45, 15],
  [12, 30, 15],
  [17, 30, 20],
];

export function generateScenario(opts: ScenarioOptions): Sample[] {
  const tz = opts.tzOffsetMin ?? 0;
  const rand = mulberry32(opts.seed ?? 1);
  const g = () => gaussian(rand);
  const restHr = opts.restHr ?? 66;
  const sleepHr = opts.sleepHr ?? 54;
  const awakeLn = Math.log(opts.awakeHrvMs ?? 42);
  const sleepLn = Math.log(opts.sleepHrvMs ?? 60);
  const hrNoise = opts.hrNoise ?? 2.5;
  const awakeHrvN = opts.awakeHrvPerDay ?? 6;
  const sleepHrvN = opts.sleepHrvPerNight ?? 6;
  const charge = opts.chargeGap === undefined ? { hour: 7.5, minutes: 60 } : opts.chargeGap;
  const walks = opts.walks ?? true;
  const events = opts.events ?? [];
  const src = opts.src ?? 'Apple Watch';

  const out: Sample[] = [];
  const push = (t: SampleType, s: number, e: number, v?: number, str?: string) => {
    const base: Omit<Sample, 'id'> = { t, s: Math.round(s), e: Math.round(e), src, o: tz };
    if (v !== undefined) base.v = Math.round(v * 100) / 100;
    if (str !== undefined) base.str = str;
    out.push({ ...base, id: sampleId(base) });
  };

  const runs = events.filter((e): e is Extract<ScenarioEvent, { kind: 'run' }> => e.kind === 'run');
  const stresses = events.filter((e): e is Extract<ScenarioEvent, { kind: 'stress' }> => e.kind === 'stress');
  const gaps = events.filter((e): e is Extract<ScenarioEvent, { kind: 'gap' }> => e.kind === 'gap');
  const illness = new Map(
    events
      .filter((e): e is Extract<ScenarioEvent, { kind: 'illness' }> => e.kind === 'illness')
      .map((e) => [e.night, e]),
  );
  const shortSleep = new Map(
    events
      .filter((e): e is Extract<ScenarioEvent, { kind: 'shortSleep' }> => e.kind === 'shortSleep')
      .map((e) => [e.night, e.minutes]),
  );

  const inGap = (t: number) => gaps.some((x) => t >= x.start && t < x.start + x.minutes * MIN);

  for (let di = 0; di < opts.days; di++) {
    const day = addDays(opts.startDay, di);
    const prev = addDays(day, -1);
    const ill = illness.get(day);

    // ---- Night ending on `day`: 23:30 → 07:00, unless shortened.
    const wake = localTime(day, 7, 0, tz);
    const shortBy = shortSleep.get(day) ?? 0;
    const bed = localTime(prev, 23, 30, tz) + shortBy * MIN;
    let t = bed;
    let ci = 0;
    while (t < wake) {
      const [stage, len] = SLEEP_CYCLE[ci++ % SLEEP_CYCLE.length];
      const end = Math.min(wake, t + len * MIN);
      if (!inGap(t)) push('sleep', t, end, undefined, stage);
      t = end;
    }
    for (let st = bed; st < wake; st += 5 * MIN) {
      const ts = st + (rand() - 0.5) * 60_000;
      if (inGap(ts)) continue;
      const frac = (ts - bed) / (wake - bed);
      const dip = -3 * Math.sin(Math.PI * frac); // HR lowest mid-night
      push('hr', ts, ts, sleepHr + dip + (ill?.rhrDelta ?? 0) + g() * 2);
    }
    for (let k = 0; k < sleepHrvN; k++) {
      const ts = bed + ((k + 0.5) / sleepHrvN) * (wake - bed);
      if (inGap(ts)) continue;
      push('hrv', ts, ts + MIN, Math.exp(sleepLn + (ill?.hrvLnDelta ?? 0) + g() * 0.12));
    }
    for (let st = bed; st < wake; st += 30 * MIN) {
      if (inGap(st)) continue;
      push('resp', st, st + MIN, 14.5 + (ill?.respDelta ?? 0) + g() * 0.4);
    }
    push('wtemp', bed, wake, (ill?.tempDelta ?? 0) + g() * 0.12);
    push('rhr', localTime(day, 12, 0, tz), localTime(day, 12, 0, tz), restHr - 8 + (ill?.rhrDelta ?? 0) + g());

    // ---- Waking day: 07:00 → 23:30.
    const dayEnd = localTime(day, 23, 30, tz);
    const chargeStart = charge ? localTime(day, 0, 0, tz) + charge.hour * H : Infinity;
    const chargeEnd = charge ? chargeStart + charge.minutes * MIN : -Infinity;
    const off = (ts: number) => (ts >= chargeStart && ts < chargeEnd) || inGap(ts);
    const walkWin = walks
      ? WALKS.map(([h, m, d]) => [localTime(day, h, m, tz), localTime(day, h, m, tz) + d * MIN] as const)
      : [];
    const inWalk = (ts: number) => walkWin.some(([a, b]) => ts >= a && ts < b);
    const runAt = (ts: number) => runs.find((r) => ts >= r.start && ts < r.start + r.minutes * MIN);
    const afterRun = (ts: number) => runs.find((r) => ts >= r.start + r.minutes * MIN && ts < r.start + r.minutes * MIN + 40 * MIN);
    const stressAt = (ts: number) => stresses.find((s) => ts >= s.start && ts < s.start + s.minutes * MIN);

    const restHrAt = (ts: number) => {
      const h = (ts - localTime(day, 0, 0, tz)) / H;
      return restHr + 4 * Math.sin((2 * Math.PI * (h - 9)) / 24);
    };

    let ts = wake;
    while (ts < dayEnd) {
      if (off(ts)) {
        ts += MIN;
        continue;
      }
      const run = runAt(ts);
      if (run) {
        const sinceStart = (ts - run.start) / MIN;
        const ramp = Math.min(1, sinceStart / 3);
        push('hr', ts, ts, restHrAt(ts) + (run.hr - restHrAt(ts)) * ramp + g() * 3);
        ts += 10_000;
        continue;
      }
      if (inWalk(ts)) {
        push('hr', ts, ts, restHrAt(ts) + 25 + g() * 3);
        ts += MIN;
        continue;
      }
      const ar = afterRun(ts);
      let hr = restHrAt(ts) + g() * hrNoise;
      if (ar) {
        const dt = (ts - (ar.start + ar.minutes * MIN)) / MIN;
        hr += (ar.hr - restHrAt(ts)) * Math.exp(-dt / 4);
      }
      const st = stressAt(ts);
      if (st) hr += st.hrDelta;
      push('hr', ts, ts, hr);
      ts += 5 * MIN + Math.round((rand() - 0.5) * 2) * MIN;
    }

    // Workouts, steps and energy.
    for (const r of runs) {
      if (r.start < wake || r.start >= dayEnd) continue;
      push('workout', r.start, r.start + r.minutes * MIN, undefined, r.type ?? 'Running');
    }
    for (let st = wake; st < dayEnd; st += 5 * MIN) {
      if (off(st)) continue;
      let steps = 0;
      let kcal = 1.2;
      if (runAt(st)) {
        steps = 800;
        kcal = 60;
      } else if (inWalk(st)) {
        steps = 500;
        kcal = 20;
      } else if (rand() < 0.3) steps = Math.floor(rand() * 40);
      if (steps > 0) push('steps', st, st + 5 * MIN, steps);
      push('energy', st, st + 5 * MIN, kcal);
    }

    // Awake HRV: a few background readings at rest, plus one inside each stress window.
    let placed = 0;
    let tries = 0;
    while (placed < awakeHrvN && tries++ < 500) {
      const h = 9 + rand() * 13; // 09:00–22:00
      const ts0 = localTime(day, 0, 0, tz) + h * H;
      if (off(ts0) || inWalk(ts0) || runAt(ts0) || afterRun(ts0) || stressAt(ts0)) continue;
      push('hrv', ts0, ts0 + MIN, Math.exp(awakeLn + g() * 0.18));
      placed++;
    }
    for (const s of stresses) {
      if (s.start < wake || s.start >= dayEnd) continue;
      const mid = s.start + (s.minutes / 2) * MIN;
      if (!off(mid)) push('hrv', mid, mid + MIN, Math.exp(awakeLn + s.hrvLnDelta + g() * 0.1));
    }
  }
  return out.sort((a, b) => a.s - b.s);
}

/** Serialize samples as Shortcut-style NDJSON lines (ISO times with the given offset). */
export function toNdjson(samples: Sample[], tzOffsetMin = 0): string {
  const iso = (ms: number) => {
    const d = new Date(ms + tzOffsetMin * MIN).toISOString().slice(0, 19);
    const sign = tzOffsetMin >= 0 ? '+' : '-';
    const a = Math.abs(tzOffsetMin);
    return `${d}${sign}${String(Math.floor(a / 60)).padStart(2, '0')}:${String(a % 60).padStart(2, '0')}`;
  };
  return samples
    .map((s) => {
      const o: Record<string, unknown> = { t: s.t, s: iso(s.s), e: iso(s.e) };
      if (s.v !== undefined) o.v = s.v;
      if (s.str !== undefined) o.v = s.str;
      if (s.src) o.src = s.src;
      return JSON.stringify(o);
    })
    .join('\n');
}

/**
 * Write samples the way the current Shortcut does: one `#type` block per Health
 * type with `#s` / `#e` / `#v` / `#src` columns (one value per line).
 * `decimalComma` mimics a device language that writes 42,1.
 */
export function toColumns(samples: Sample[], tzOffsetMin = 0, opts: { decimalComma?: boolean } = {}): string {
  const iso = (ms: number) => {
    const d = new Date(ms + tzOffsetMin * MIN).toISOString().slice(0, 19);
    const sign = tzOffsetMin >= 0 ? '+' : '-';
    const a = Math.abs(tzOffsetMin);
    return `${d}${sign}${String(Math.floor(a / 60)).padStart(2, '0')}:${String(a % 60).padStart(2, '0')}`;
  };
  const byType = new Map<string, Sample[]>();
  for (const s of samples) {
    const list = byType.get(s.t) ?? [];
    list.push(s);
    byType.set(s.t, list);
  }
  const value = (s: Sample) => {
    if (s.str !== undefined) return s.str;
    if (s.v === undefined) return '';
    const txt = String(s.v);
    return opts.decimalComma ? txt.replace('.', ',') : txt;
  };
  const out: string[] = [];
  for (const [t, list] of byType) {
    out.push(`#type ${t}`, '#s', ...list.map((s) => iso(s.s)), '#e', ...list.map((s) => iso(s.e)));
    out.push('#v', ...list.map(value), '#src', ...list.map((s) => s.src ?? ''));
  }
  return out.join('\n');
}

/** A realistic 60-day demo dataset ending today, with a few events for the charts and insights. */
export function demoScenario(today: string, tzOffsetMin: number): Sample[] {
  const start = addDays(today, -59);
  const events: ScenarioEvent[] = [];
  for (let i = 0; i < 60; i++) {
    const day = addDays(start, i);
    if (i % 3 === 1) events.push({ kind: 'run', start: localTime(day, 18, 0, tzOffsetMin), minutes: 30 + (i % 4) * 10, hr: 150 + (i % 3) * 5 });
    if (i % 7 === 2) events.push({ kind: 'stress', start: localTime(day, 14, 0, tzOffsetMin), minutes: 90, hrDelta: 12, hrvLnDelta: -0.4 });
    if (i % 9 === 4) events.push({ kind: 'shortSleep', night: day, minutes: 120 });
  }
  events.push({ kind: 'illness', night: addDays(today, -12), rhrDelta: 7, respDelta: 2.5, tempDelta: 0.7, hrvLnDelta: -0.35 });
  return generateScenario({ startDay: start, days: 60, tzOffsetMin, seed: 42, events });
}
