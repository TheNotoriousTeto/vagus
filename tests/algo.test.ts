import { describe, expect, it } from 'vitest';
import { analyze } from '../src/algo';
import * as C from '../src/algo/config';
import { fitHrModel, predictHr } from '../src/algo/baseline';
import { filterHr, recoveryTailMin } from '../src/algo/preprocess';
import { bandOf, scoreFromS } from '../src/algo/stress';
import { isoWeekKey } from '../src/algo/time';
import type { Analysis, Bin } from '../src/algo/types';
import { sampleId } from '../src/data/dedupe';
import type { Sample } from '../src/model/types';
import { generateScenario, localTime, type ScenarioEvent, type ScenarioOptions } from '../src/synthetic/generator';

const START = '2026-11-01';
const DAY = '2026-11-21'; // 21st generated day: 20 days of baseline before it
const MIN = 60_000;

function run(events: ScenarioEvent[] = [], extra: Partial<ScenarioOptions> = {}): Analysis {
  const tz = extra.tzOffsetMin ?? 0;
  return analyze(generateScenario({ startDay: START, days: 21, seed: 7, events, ...extra }), { tz });
}
const at = (h: number, m = 0, tz = 0) => localTime(DAY, h, m, tz);
const binsIn = (a: Analysis, from: number, to: number): Bin[] => a.bins.filter((b) => b.t >= from && b.t < to);
const scored = (bins: Bin[]) => bins.filter((b) => b.score !== null);
const meanScore = (bins: Bin[]) => {
  const s = scored(bins);
  return s.reduce((x, b) => x + b.score!, 0) / s.length;
};

describe('score mapping', () => {
  it('puts a baseline state (S = 0) at 20–25 and S = +2 at ~75', () => {
    expect(scoreFromS(0)).toBeGreaterThanOrEqual(20);
    expect(scoreFromS(0)).toBeLessThanOrEqual(25);
    expect(scoreFromS(2)).toBeCloseTo(75, 0);
    expect(scoreFromS(-3)).toBeLessThan(5);
    expect(scoreFromS(4)).toBeGreaterThan(95);
  });
  it('uses the spec bands', () => {
    expect([0, 25, 26, 50, 51, 75, 76, 100].map(bandOf)).toEqual([
      'rest', 'rest', 'low', 'low', 'medium', 'medium', 'high', 'high',
    ]);
  });
});

describe('preprocessing', () => {
  it('rejects impossible HR and isolated sensor jumps, keeps real changes', () => {
    const mk = (min: number, v: number): Sample => {
      const base = { t: 'hr' as const, s: min * MIN, e: min * MIN, v };
      return { ...base, id: sampleId(base) };
    };
    const hr = [mk(0, 62), mk(3, 63), mk(6, 250), mk(9, 61), mk(12, 140), mk(15, 62), mk(18, 64)];
    const { kept } = filterHr(hr);
    expect(kept.map((s) => s.v)).toEqual([62, 63, 61, 62, 64]);
  });

  it('scales the recovery tail with workout duration and intensity, within 10–30 min', () => {
    expect(recoveryTailMin(10, 100)).toBeCloseTo(C.WORKOUT_TAIL_MIN + 0.4 * 10 * 0.3); // 11.2
    expect(recoveryTailMin(1, 80)).toBeCloseTo(C.WORKOUT_TAIL_MIN, 0);
    expect(recoveryTailMin(45, 160)).toBeGreaterThan(recoveryTailMin(45, 110));
    expect(recoveryTailMin(120, 170)).toBe(C.WORKOUT_TAIL_MAX);
  });

  it('fits the circadian expected-HR curve', () => {
    const pts = Array.from({ length: 2000 }, (_, i) => {
      const hour = 7 + (i % 160) / 10;
      return { hour, stepsPrev: (i % 5) * 100, hr: 66 + 4 * Math.sin((2 * Math.PI * (hour - 9)) / 24) + 0.004 * ((i % 5) * 100) };
    });
    const m = fitHrModel(pts)!;
    for (const h of [8, 12, 15, 20]) {
      expect(predictHr(m, h, 0)).toBeCloseTo(66 + 4 * Math.sin((2 * Math.PI * (h - 9)) / 24), 0);
    }
    expect(m.coef[m.coef.length - 1]).toBeGreaterThan(0); // recent steps raise expected HR
  });
});

describe('algorithm scenarios (spec 3.5)', () => {
  it('a baseline day is mostly Rest/Low', () => {
    const a = run();
    const day = a.days.find((d) => d.day === DAY)!;
    expect(day.calibrating).toBe(false);
    expect(day.bandPct.rest + day.bandPct.low).toBeGreaterThan(0.8);
    expect(day.bandPct.high).toBeLessThan(0.05);
    expect(day.score!).toBeLessThanOrEqual(30);
    expect(day.night?.illness).toBe(false);
  });

  it('a 45-min run at HR 160 is grey activity, not stress, and values are normal after the recovery tail', () => {
    const start = at(18);
    const a = run([{ kind: 'run', start, minutes: 45, hr: 160 }]);
    const during = binsIn(a, start, start + 45 * MIN);
    expect(during.every((b) => b.label === 'workout' && b.score === null)).toBe(true);
    // Recovery tail is labelled workout too.
    const tail = binsIn(a, start + 45 * MIN, start + 45 * MIN + 10 * MIN);
    expect(tail.every((b) => b.label === 'workout' && b.recovery)).toBe(true);
    // No spike anywhere around the run, and normal values in the hour after the tail.
    const tailMin = recoveryTailMin(45, 160);
    const after = binsIn(a, start + (45 + tailMin) * MIN, start + (45 + tailMin + 60) * MIN);
    expect(scored(after).length).toBeGreaterThanOrEqual(8);
    expect(meanScore(after)).toBeLessThan(40);
    expect(scored(binsIn(a, start - 30 * MIN, start + (45 + tailMin + 60) * MIN)).every((b) => b.band !== 'high')).toBe(true);
  });

  it('sitting still with HR +15 and low HRV reads Medium/High', () => {
    const start = at(14);
    const a = run([{ kind: 'stress', start, minutes: 60, hrDelta: 15, hrvLnDelta: -0.5 }]);
    const win = scored(binsIn(a, start, start + 60 * MIN));
    expect(win.length).toBeGreaterThanOrEqual(10);
    const medHigh = win.filter((b) => b.band === 'medium' || b.band === 'high').length;
    expect(medHigh / win.length).toBeGreaterThanOrEqual(0.8);
    expect(meanScore(win)).toBeGreaterThan(70);
    // It shows up as the day's peak.
    const day = a.days.find((d) => d.day === DAY)!;
    expect(day.peaks.some((p) => p.start < start + 60 * MIN && p.end > start)).toBe(true);
  });

  it('a night with RHR +8, raised respiratory rate and temperature sets the illness flag', () => {
    const a = run([{ kind: 'illness', night: DAY, rhrDelta: 8, respDelta: 3, tempDelta: 0.8 }]);
    const night = a.nights.find((n) => n.day === DAY)!;
    expect(night.elevated).toEqual({ rhr: true, resp: true, wtemp: true });
    expect(night.illness).toBe(true);
    expect(night.delta.overnightRhr!).toBeGreaterThan(5);
    expect(a.days.find((d) => d.day === DAY)!.night?.illness).toBe(true);
    // No false flags on the normal nights.
    expect(a.nights.filter((n) => n.day !== DAY).some((n) => n.illness)).toBe(false);
  });

  it('a 60-min morning charging gap: no scores inside, no false spike after', () => {
    const a = run(); // the generator charges 07:30–08:30 every day
    const gap = binsIn(a, at(7, 30), at(8, 30));
    expect(gap).toHaveLength(12);
    expect(gap.every((b) => b.score === null && b.hr === null && b.label === 'unknown')).toBe(true);
    const after = scored(binsIn(a, at(8, 30), at(8, 45))); // before the 08:45 walk
    expect(after.length).toBeGreaterThan(0);
    expect(after.every((b) => b.score! <= 50)).toBe(true);
    // Settling rule: the first bin after re-wear has no HR.
    expect(a.bins.find((b) => b.t === at(8, 30))!.hr).toBeNull();
  });

  it('a 3-hour gap has no interpolated scores inside it', () => {
    const a = run([{ kind: 'gap', start: at(13), minutes: 180 }]);
    const inside = binsIn(a, at(13), at(16));
    expect(inside).toHaveLength(36);
    expect(inside.every((b) => b.hr === null && b.score === null && b.label === 'unknown')).toBe(true);
    expect(scored(binsIn(a, at(16, 10), at(17))).length).toBeGreaterThan(0);
  });

  it('sparse HRV (2 samples/day): scores still exist, confidence drops', () => {
    const dense = run([], { awakeHrvPerDay: 8 }).days.find((d) => d.day === DAY)!;
    const sparse = run([], { awakeHrvPerDay: 2 }).days.find((d) => d.day === DAY)!;
    expect(sparse.scoredMin).toBeGreaterThan(8 * 60);
    expect(sparse.score).not.toBeNull();
    expect(sparse.meanConf).toBeLessThan(dense.meanConf);
    expect(sparse.meanConf).toBeGreaterThan(0.4);
  });

  it('with no awake HRV at all, falls back to HR-only scoring and the sleep-derived baseline', () => {
    const day = run([], { awakeHrvPerDay: 0 }).days.find((d) => d.day === DAY)!;
    expect(day.score).not.toBeNull();
    expect(day.baselines.awakeFromSleep).toBe(true);
    expect(day.meanConf).toBeLessThanOrEqual(C.CONF_HR_ONLY + 0.01);
  });

  it('shows Calibrating (and no scores) until 5 nights + 3 days of data', () => {
    const a = analyze(generateScenario({ startDay: START, days: 8, seed: 3 }), { tz: 0 });
    const byDay = new Map(a.days.map((d) => [d.day, d]));
    expect(byDay.get('2026-11-03')!.calibrating).toBe(true);
    expect(byDay.get('2026-11-03')!.score).toBeNull();
    expect(a.bins.some((b) => b.day === '2026-11-03' && b.noScore === 'calibrating')).toBe(true);
    expect(byDay.get('2026-11-07')!.calibrating).toBe(false);
    expect(byDay.get('2026-11-07')!.score).not.toBeNull();
    // Confidence grows with baseline maturity.
    expect(run().days.find((d) => d.day === DAY)!.meanConf).toBeGreaterThan(byDay.get('2026-11-07')!.meanConf);
  });

  it('never scores bins without data, and only scores rest bins', () => {
    const a = run([{ kind: 'run', start: at(18), minutes: 45, hr: 160 }]);
    for (const b of a.bins) {
      if (b.score !== null) {
        expect(b.label).toBe('rest');
        expect(b.hr).not.toBeNull();
        expect(b.conf).toBeGreaterThan(0);
        expect(b.conf).toBeLessThanOrEqual(1);
      }
    }
  });

  it('works in a non-UTC timezone (day boundaries and time-of-day follow local time)', () => {
    const tz = 120;
    const start = at(14, 0, tz);
    const a = run([{ kind: 'stress', start, minutes: 60, hrDelta: 15, hrvLnDelta: -0.5 }], { tzOffsetMin: tz });
    const gap = binsIn(a, at(7, 30, tz), at(8, 30, tz));
    expect(gap.every((b) => b.label === 'unknown' && b.day === DAY)).toBe(true);
    expect(meanScore(binsIn(a, start, start + 60 * MIN))).toBeGreaterThan(70);
  });

  it('is deterministic', () => {
    expect(JSON.stringify(run().days)).toBe(JSON.stringify(run().days));
  });
});

describe('robust across random seeds (not tuned to one dataset)', () => {
  it.each([1, 2, 3, 4, 5, 6, 8, 9, 10, 11, 12])('seed %i: baseline Rest/Low, no spike near run or after charging, stress detected', (seed) => {
    const runStart = at(18);
    const stressStart = at(14);
    const a = analyze(
      generateScenario({
        startDay: START,
        days: 21,
        seed,
        events: [
          { kind: 'run', start: runStart, minutes: 45, hr: 160 },
          { kind: 'stress', start: stressStart, minutes: 60, hrDelta: 15, hrvLnDelta: -0.5 },
        ],
      }),
      { tz: 0 },
    );
    // Previous (event-free) day is a baseline day.
    const prev = a.days.find((d) => d.day === '2026-11-20')!;
    expect(prev.bandPct.rest + prev.bandPct.low).toBeGreaterThan(0.8);
    // The run causes no elevated stress: post-tail hour averages calm, and High bins stay at
    // the background noise rate (isolated noisy samples can produce a High bin anywhere).
    const tailEnd = runStart + (45 + recoveryTailMin(45, 160)) * MIN;
    const afterRun = scored(binsIn(a, tailEnd, tailEnd + 60 * MIN));
    expect(meanScore(afterRun)).toBeLessThan(40);
    expect(afterRun.filter((b) => b.band === 'high').length / afterRun.length).toBeLessThanOrEqual(0.2);
    // No spike right after the morning charge.
    expect(scored(binsIn(a, at(8, 30), at(8, 45))).every((b) => b.score! <= 50)).toBe(true);
    // The stress hour is detected.
    const win = scored(binsIn(a, stressStart, stressStart + 60 * MIN));
    expect(win.filter((b) => b.band === 'medium' || b.band === 'high').length / win.length).toBeGreaterThanOrEqual(0.8);
    expect(a.nights.some((n) => n.illness)).toBe(false);
  });
});

describe('daily and weekly metrics', () => {
  it('daily score is the confidence-weighted mean and band minutes add up', () => {
    const a = run();
    const d = a.days.find((x) => x.day === DAY)!;
    const bins = scored(a.bins.filter((b) => b.day === DAY));
    const w = bins.reduce((s, b) => s + b.conf, 0);
    expect(d.score).toBe(Math.round(bins.reduce((s, b) => s + b.score! * b.conf, 0) / w));
    const total = d.bandMin.rest + d.bandMin.low + d.bandMin.medium + d.bandMin.high;
    expect(total).toBe(d.scoredMin);
    expect(d.scoredMin + d.activityMin + d.sleepMin + d.unknownMin).toBe(24 * 60);
  });

  it('weekly summary averages days and compares with the previous week', () => {
    const calm = run();
    const stressedEvents: ScenarioEvent[] = ['2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20', DAY].map((d) => ({
      kind: 'stress',
      start: localTime(d, 10),
      minutes: 240,
      hrDelta: 12,
      hrvLnDelta: -0.4,
    }));
    const stressed = run(stressedEvents);
    const lastCalm = calm.weeks.at(-1)!;
    const lastStressed = stressed.weeks.at(-1)!;
    expect(lastStressed.start).toBe('2026-11-16');
    expect(lastStressed.prev).not.toBeNull();
    expect(lastStressed.prev!.deltaAvg!).toBeGreaterThan(lastCalm.prev!.deltaAvg!);
    expect(lastStressed.bandPct.high).toBeGreaterThan(lastCalm.bandPct.high);
    expect(isoWeekKey('2026-11-16')).toBe('2026-W47');
  });
});
