import { describe, expect, it } from 'vitest';
import { BIN_MS } from '../src/algo/config';
import type { Bin, BinLabel } from '../src/algo/types';
import { bandOf } from '../src/algo/stress';
import { binState, buildTimeline, hourTicks, monotoneTangents, rangeWindow, wakingWindow } from '../src/ui/timeline';

const DAY = Date.UTC(2026, 11, 10);
const H = 3_600_000;

function bin(i: number, label: BinLabel, score: number | null = null, conf = 0.8, extra: Partial<Bin> = {}): Bin {
  return {
    t: DAY + i * BIN_MS,
    day: '2026-12-10',
    hour: 0,
    label,
    recovery: false,
    hr: label === 'unknown' ? null : 60,
    hrN: 1,
    hrSmooth: null,
    steps: 0,
    kcal: 0,
    stepsPrev: 0,
    score,
    band: score === null ? null : bandOf(score),
    conf: score === null ? 0 : conf,
    expectedHr: null,
    zR: null,
    zH: null,
    S: null,
    hrvDistMin: null,
    ...extra,
  };
}

describe('buildTimeline', () => {
  it('breaks the line at a no-data gap and never connects across it', () => {
    const bins = [bin(0, 'rest', 20), bin(1, 'rest', 30), bin(2, 'unknown'), bin(3, 'rest', 40), bin(4, 'rest', 50)];
    const m = buildTimeline(bins);
    expect(m.segments.map((s) => s.map((p) => p.score))).toEqual([
      [20, 30],
      [40, 50],
    ]);
    expect(m.gaps).toEqual([{ start: DAY + 2 * BIN_MS, end: DAY + 3 * BIN_MS }]);
  });

  it('treats missing bins between two bins as a gap too', () => {
    const m = buildTimeline([bin(0, 'rest', 20), bin(5, 'rest', 22)]);
    expect(m.segments).toHaveLength(2);
    expect(m.gaps).toEqual([{ start: DAY + BIN_MS, end: DAY + 5 * BIN_MS }]);
  });

  it('breaks at sleep and workouts, bridges only a short everyday-activity blip', () => {
    const blip = buildTimeline([bin(0, 'rest', 20), bin(1, 'active'), bin(2, 'rest', 25)]);
    expect(blip.segments).toHaveLength(1);
    const long = buildTimeline([bin(0, 'rest', 20), bin(1, 'active'), bin(2, 'active'), bin(3, 'active'), bin(4, 'rest', 25)]);
    expect(long.segments).toHaveLength(2);
    expect(buildTimeline([bin(0, 'rest', 20), bin(1, 'workout'), bin(2, 'rest', 25)]).segments).toHaveLength(2);
    expect(buildTimeline([bin(0, 'rest', 20), bin(1, 'sleep'), bin(2, 'rest', 25)]).segments).toHaveLength(2);
  });

  it('flags low-confidence points', () => {
    const m = buildTimeline([bin(0, 'rest', 20, 0.9), bin(1, 'rest', 22, 0.3), bin(2, 'rest', 24, 0.49), bin(3, 'rest', 26, 0.5)]);
    expect(m.segments[0].map((p) => p.low)).toEqual([false, true, true, false]);
  });

  it('builds the Sleep and Activity lanes, workouts separate from activity and recovery', () => {
    const bins = [
      bin(0, 'sleep'),
      bin(1, 'sleep'),
      bin(2, 'rest', 20),
      bin(3, 'active'),
      bin(4, 'workout'),
      bin(5, 'workout'),
      bin(6, 'workout', null, 0, { recovery: true }),
      bin(7, 'active'),
      bin(8, 'sleep'),
    ];
    const m = buildTimeline(bins);
    expect(m.sleep).toEqual([
      { start: DAY, end: DAY + 2 * BIN_MS },
      { start: DAY + 8 * BIN_MS, end: DAY + 9 * BIN_MS },
    ]);
    expect(m.activity).toEqual([
      { start: DAY + 3 * BIN_MS, end: DAY + 4 * BIN_MS, workout: false },
      { start: DAY + 4 * BIN_MS, end: DAY + 6 * BIN_MS, workout: true },
      { start: DAY + 6 * BIN_MS, end: DAY + 8 * BIN_MS, workout: false },
    ]);
    expect(m.gaps).toEqual([]);
  });

  it('shows heart rate while calibrating, and leaves the future out', () => {
    const bins = [bin(0, 'rest', null, 0, { noScore: 'calibrating', hr: 70 }), bin(1, 'rest', null, 0, { hr: 74 }), bin(2, 'unknown'), bin(3, 'unknown')];
    const m = buildTimeline(bins, { calibrating: true, now: DAY + 2 * BIN_MS });
    expect(m.mode).toBe('hr');
    expect(m.hrSegments.map((s) => s.map((p) => p.hr))).toEqual([[70, 74]]);
    expect(m.hrRange).toEqual([70, 74]);
    expect(m.gaps).toEqual([]);
    expect(buildTimeline([bin(0, 'rest', 20)]).mode).toBe('stress');
  });

  it('describes the state of a bin for the tooltip', () => {
    expect(binState(bin(0, 'sleep'))).toBe('Asleep');
    expect(binState(bin(0, 'active'))).toBe('Active');
    expect(binState(bin(0, 'unknown'))).toBe('No data: watch charging?');
  });
});

describe('ranges and axis', () => {
  it('splits 12 h / 6 h into aligned windows and ticks every 3 h (1 h for 6 h)', () => {
    expect(rangeWindow('12h', 1, DAY, [], 0)).toEqual({ start: DAY + 12 * H, end: DAY + 24 * H });
    expect(rangeWindow('6h', 2, DAY, [], 0)).toEqual({ start: DAY + 12 * H, end: DAY + 18 * H });
    expect(hourTicks({ start: DAY, end: DAY + 24 * H }, DAY).map((t) => (t - DAY) / H)).toEqual([0, 3, 6, 9, 12, 15, 18, 21, 24]);
    expect(hourTicks({ start: DAY + 6 * H, end: DAY + 12 * H }, DAY)).toHaveLength(7);
  });

  it('finds waking hours from sleep', () => {
    const bins = Array.from({ length: 288 }, (_, i) => bin(i, i < 84 || i >= 276 ? 'sleep' : 'rest'));
    expect(wakingWindow(bins, DAY, 0)).toEqual({ start: DAY + 7 * H, end: DAY + 23 * H });
  });

  it('draws peaks at their true height (monotone tangents are flat at extremes)', () => {
    const m = monotoneTangents([0, 1, 2, 3, 4], [10, 20, 90, 20, 10]);
    expect(m[2]).toBe(0);
  });
});
