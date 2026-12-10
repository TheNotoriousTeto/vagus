import { describe, expect, it } from 'vitest';
import { analyze } from '../src/algo';
import { mergeAnalysis } from '../src/algo/merge';
import { addDays, dayKey, dayStart } from '../src/algo/time';
import { detectGap, fillsGap, gapMessage } from '../src/data/continuity';
import { generateScenario, localTime } from '../src/synthetic/generator';

describe('incremental recomputation', () => {
  it('cached analysis + recompute from the new data equals a full recompute', () => {
    const all = generateScenario({
      startDay: '2026-10-01',
      days: 40,
      seed: 5,
      events: [{ kind: 'stress', start: localTime('2026-11-08', 15), minutes: 60, hrDelta: 12, hrvLnDelta: -0.4 }],
    });
    const cut = localTime('2026-11-05', 9, 0);
    const old = all.filter((s) => s.s < cut);
    const cached = analyze(old, { tz: 0 });

    // What the worker does after an import whose first sample is `cut − 3 h`.
    const dirtyFrom = cut - 3 * 3600_000;
    const fromDay = addDays(dayKey(0, dirtyFrom), -1);
    const window = all.filter((s) => s.s >= dayStart(0, addDays(fromDay, -32)));
    const fresh = analyze(window, { tz: 0, from: fromDay });
    const merged = mergeAnalysis(cached, fresh, fromDay, dayStart(0, fromDay));

    const full = analyze(all, { tz: 0 });
    expect(merged.days.map((d) => [d.day, d.score, d.calibrating])).toEqual(full.days.map((d) => [d.day, d.score, d.calibrating]));
    expect(JSON.stringify(merged.bins)).toBe(JSON.stringify(full.bins));
    expect(JSON.stringify(merged.weeks)).toBe(JSON.stringify(full.weeks));
    expect(merged.nights.map((n) => n.day)).toEqual(full.nights.map((n) => n.day));
    expect(merged.latest?.t).toBe(full.latest?.t);
  });
});

describe('continuity check', () => {
  const H = 3600_000;
  it('flags an empty DB and a hole before the payload, but not the normal 3-h overlap', () => {
    expect(detectGap(null, 100 * H, 0)).toEqual({ from: null, to: 100 * H, detectedAt: 0 });
    expect(detectGap({ first: 0, last: 50 * H }, 100 * H, 0)).toEqual({ from: 50 * H, to: 100 * H, detectedAt: 0 });
    expect(detectGap({ first: 0, last: 103 * H }, 100 * H, 0)).toBeNull(); // overlap
    expect(detectGap({ first: 0, last: 99.8 * H }, 100 * H, 0)).toBeNull(); // within slack
    expect(detectGap({ first: 0, last: 50 * H }, null, 0)).toBeNull();
  });
  it('clears once a backfill covers the hole', () => {
    const gap = { from: 50 * H, to: 100 * H, detectedAt: 0 };
    expect(fillsGap(gap, 0, 120 * H)).toBe(true);
    expect(fillsGap(gap, 80 * H, 120 * H)).toBe(false);
    expect(fillsGap({ from: null, to: 100 * H, detectedAt: 0 }, 0, 99 * H)).toBe(true);
    expect(fillsGap({ from: null, to: 100 * H, detectedAt: 0 }, 90 * H, 99 * H)).toBe(false);
  });
  it('tells the user exactly what to do', () => {
    const m = gapMessage({ from: 50 * H, to: 100 * H, detectedAt: 0 }, () => 'X');
    expect(m.title).toBe('Data missing since X');
    expect(m.body).toMatch(/Vagus Backfill/);
    expect(m.body).toMatch(/Import/);
    expect(m.body).toMatch(/backfill\.txt/);
  });
});
