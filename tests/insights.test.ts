import { describe, expect, it } from 'vitest';
import { analyze } from '../src/algo';
import { cohensD, computeInsights } from '../src/algo/insights';
import { addDays } from '../src/algo/time';
import type { Tag } from '../src/model/types';
import { generateScenario, localTime, type ScenarioEvent } from '../src/synthetic/generator';

const START = '2026-09-01'; // a Tuesday
const DAYS = 50;

function build(events: ScenarioEvent[]) {
  return analyze(generateScenario({ startDay: START, days: DAYS, seed: 11, events }), { tz: 0 });
}

describe('insights', () => {
  it('finds a real tag effect and the weekday peak, with n and effect size', () => {
    const events: ScenarioEvent[] = [];
    const tags: Tag[] = [];
    for (let i = 10; i < DAYS; i++) {
      const day = addDays(START, i);
      const dow = new Date(`${day}T12:00:00Z`).getUTCDay();
      if (dow >= 1 && dow <= 5) {
        // A stressful afternoon block every weekday at 14:00…
        events.push({ kind: 'stress', start: localTime(day, 14), minutes: 120, hrDelta: 10, hrvLnDelta: -0.3 });
      }
      if (i % 6 === 0) {
        // …and "exam" days with a long stressful morning.
        events.push({ kind: 'stress', start: localTime(day, 9, 30), minutes: 150, hrDelta: 14, hrvLnDelta: -0.4 });
        tags.push({ id: `t${i}`, name: 'exam', at: localTime(day, 9, 30) });
      }
    }
    const a = build(events);
    const r = computeInsights(a.days, a.bins, tags, 0);
    const exam = r.insights.find((x) => x.id === 'tag:exam')!;
    expect(exam).toBeDefined();
    expect(exam.diff).toBeGreaterThanOrEqual(5);
    expect(exam.title).toMatch(/^Exam-tagged days: \+\d+ \(n = \d+ vs \d+\)\.$/);
    expect(exam.stats).toMatch(/effect size d = /);
    expect(exam.rows.filter((x) => x.group === 'A')).toHaveLength(exam.nA);

    const peak = r.insights.find((x) => x.id === 'weekday-peak')!;
    expect(peak.title).toMatch(/peaks around 1[45]:00–1[67]:00 on weekdays/);
  });

  it('does not report an effect that is not there (short sleep with no stress change)', () => {
    const events: ScenarioEvent[] = [];
    for (let i = 10; i < DAYS; i += 3) events.push({ kind: 'shortSleep', night: addDays(START, i), minutes: 150 });
    const a = build(events);
    const r = computeInsights(a.days, a.bins, [], 0);
    expect(r.insights.find((x) => x.id === 'short-sleep')).toBeUndefined();
    expect(r.pending.find((x) => x.id === 'short-sleep')).toBeUndefined(); // enough data, just no effect
    expect(r.noEffect.find((x) => x.id === 'short-sleep')).toBeDefined();
  });

  it('keeps comparisons pending until both groups have enough days', () => {
    const a = build([]);
    const tags: Tag[] = [{ id: 'x', name: 'alcohol', at: localTime(addDays(START, 30), 20) }];
    const r = computeInsights(a.days, a.bins, tags, 0);
    expect(r.insights.find((x) => x.id === 'tag:alcohol')).toBeUndefined();
    expect(r.pending.find((x) => x.id === 'tag:alcohol')?.need).toMatch(/have 1 and/);
  });

  it("computes Cohen's d", () => {
    expect(cohensD([1, 2, 3], [1, 2, 3])).toBe(0);
    expect(cohensD([3, 4, 5], [1, 2, 3])).toBeCloseTo(2, 5);
  });
});
