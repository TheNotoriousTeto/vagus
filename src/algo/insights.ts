/**
 * Plain-English insights from the user's own data (spec §4.3).
 *
 * Guarding against p-hacking: a FIXED list of comparisons is evaluated (no
 * threshold searching), each needs a minimum number of days in both groups,
 * and a finding is only shown when the effect is both meaningful in points
 * (≥ MIN_DIFF) and in standardised size (Cohen's d ≥ MIN_D). Every insight
 * states n for both groups and the effect size, and links to its data.
 */
import { BIN_MS } from './config';
import { mean } from './stats';
import { dayKey, type Tz } from './time';
import type { Bin, DaySummary } from './types';
import type { Tag } from '../model/types';

export const INSIGHT_RULES = {
  MIN_DIFF: 5,
  MIN_D: 0.4,
  MIN_SCORED_MIN: 120,
  SHORT_SLEEP_MIN: 360,
  MIN_WEEKDAYS_FOR_PEAK: 10,
} as const;

export interface InsightRow {
  day: string;
  group: 'A' | 'B';
  score: number;
  note?: string;
}

export interface Insight {
  id: string;
  title: string;
  /** "n = 9 vs 21 days · effect size d = 0.8" */
  stats: string;
  /** Signed difference A − B in points. */
  diff: number;
  d: number;
  nA: number;
  nB: number;
  labelA: string;
  labelB: string;
  rows: InsightRow[];
}

export interface PendingInsight {
  id: string;
  label: string;
  need: string;
}

export interface InsightsResult {
  insights: Insight[];
  pending: PendingInsight[];
  /** Comparisons with enough data but no meaningful difference. */
  noEffect: { id: string; label: string; stats: string }[];
  checked: number;
  usableDays: number;
}

function sd(xs: number[]): number {
  const m = mean(xs);
  return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / Math.max(1, xs.length - 1));
}

/** Cohen's d with pooled SD. */
export function cohensD(a: number[], b: number[]): number {
  const pooled = Math.sqrt(((a.length - 1) * sd(a) ** 2 + (b.length - 1) * sd(b) ** 2) / Math.max(1, a.length + b.length - 2));
  return pooled > 0 ? (mean(a) - mean(b)) / pooled : 0;
}

interface Comparison {
  id: string;
  label: string;
  labelA: string;
  labelB: string;
  minA: number;
  minB: number;
  /** A, B, or null to leave the day out. */
  group: (d: DaySummary) => 'A' | 'B' | null;
  note?: (d: DaySummary) => string | undefined;
  /** Sentence given the rounded difference (positive = A higher). */
  sentence: (diff: number, nA: number, nB: number) => string;
}

const hl = (diff: number) => `${Math.abs(diff)} points ${diff > 0 ? 'higher' : 'lower'}`;

export function computeInsights(days: DaySummary[], bins: Bin[], tags: Tag[], tz: Tz): InsightsResult {
  const R = INSIGHT_RULES;
  const usable = days.filter((d) => !d.calibrating && d.score !== null && d.scoredMin >= R.MIN_SCORED_MIN);

  const tagDays = new Map<string, Set<string>>();
  for (const t of tags) {
    const k = dayKey(tz, t.at);
    if (!tagDays.has(t.name)) tagDays.set(t.name, new Set());
    tagDays.get(t.name)!.add(k);
  }
  const weekday = (day: string) => {
    const [y, m, dd] = day.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, dd)).getUTCDay(); // 0 = Sun
  };

  const comps: Comparison[] = [
    {
      id: 'short-sleep',
      label: 'Short sleep (< 6 h)',
      labelA: 'After < 6 h sleep',
      labelB: 'After ≥ 6 h sleep',
      minA: 5,
      minB: 5,
      group: (d) => (d.night ? (d.night.asleepMin < R.SHORT_SLEEP_MIN ? 'A' : 'B') : null),
      note: (d) => (d.night ? `${(d.night.asleepMin / 60).toFixed(1)} h sleep` : undefined),
      sentence: (diff, a, b) => `Stress averaged ${hl(diff)} on days after < 6 h sleep (n = ${a} vs ${b}).`,
    },
    {
      id: 'low-hrv-night',
      label: 'Low overnight HRV',
      labelA: 'Overnight HRV well below baseline',
      labelB: 'Normal overnight HRV',
      minA: 4,
      minB: 5,
      group: (d) => {
        const n = d.night;
        const b = d.baselines.sleepLnHrv;
        if (!n || n.lnHrv === null || !b) return null;
        return n.lnHrv - b.median <= -b.scale ? 'A' : 'B';
      },
      sentence: (diff, a, b) => `On days after a low-HRV night, stress was ${hl(diff)} (n = ${a} vs ${b}).`,
    },
    {
      id: 'illness',
      label: 'Possible illness/strain nights',
      labelA: 'After an illness/strain-pattern night',
      labelB: 'Other days',
      minA: 2,
      minB: 5,
      group: (d) => (d.night ? (d.night.illness ? 'A' : 'B') : null),
      sentence: (diff, a, b) => `Days after a possible illness/strain night averaged ${hl(diff)} (n = ${a} vs ${b}).`,
    },
    {
      id: 'workout-days',
      label: 'Workout days',
      labelA: 'Days with ≥ 20 min recorded workout',
      labelB: 'Days without',
      minA: 5,
      minB: 5,
      group: (d) => (d.workoutMin >= 20 ? 'A' : 'B'),
      sentence: (diff, a, b) => `Resting stress was ${hl(diff)} on days you exercised (n = ${a} vs ${b}).`,
    },
    {
      id: 'weekend',
      label: 'Weekends vs weekdays',
      labelA: 'Weekend days',
      labelB: 'Weekdays',
      minA: 4,
      minB: 8,
      group: (d) => ([0, 6].includes(weekday(d.day)) ? 'A' : 'B'),
      sentence: (diff, a, b) => `Weekends averaged ${hl(diff)} than weekdays (n = ${a} vs ${b}).`,
    },
  ];
  for (const name of [...tagDays.keys()].sort()) {
    const set = tagDays.get(name)!;
    comps.push({
      id: `tag:${name}`,
      label: `“${name}” days`,
      labelA: `Tagged “${name}”`,
      labelB: 'Not tagged',
      minA: 3,
      minB: 5,
      group: (d) => (set.has(d.day) ? 'A' : 'B'),
      sentence: (diff, a, b) =>
        `${name[0].toUpperCase()}${name.slice(1)}-tagged days: ${diff > 0 ? '+' : '−'}${Math.abs(diff)} (n = ${a} vs ${b}).`,
    });
  }

  const insights: Insight[] = [];
  const pending: PendingInsight[] = [];
  const noEffect: InsightsResult['noEffect'] = [];
  for (const c of comps) {
    const rows: InsightRow[] = [];
    for (const d of usable) {
      const g = c.group(d);
      if (g) rows.push({ day: d.day, group: g, score: d.score!, note: c.note?.(d) });
    }
    const a = rows.filter((r) => r.group === 'A').map((r) => r.score);
    const b = rows.filter((r) => r.group === 'B').map((r) => r.score);
    if (a.length < c.minA || b.length < c.minB) {
      pending.push({ id: c.id, label: c.label, need: `needs ${c.minA}+ and ${c.minB}+ days (have ${a.length} and ${b.length})` });
      continue;
    }
    const diff = Math.round(mean(a) - mean(b));
    const d = cohensD(a, b);
    if (Math.abs(diff) < R.MIN_DIFF || Math.abs(d) < R.MIN_D) {
      noEffect.push({ id: c.id, label: c.label, stats: `${diff > 0 ? '+' : ''}${diff} pts, d = ${Math.abs(d).toFixed(1)} (n = ${a.length} vs ${b.length})` });
      continue;
    }
    insights.push({
      id: c.id,
      title: c.sentence(diff, a.length, b.length),
      stats: `n = ${a.length} vs ${b.length} days · difference ${diff > 0 ? '+' : ''}${diff} · effect size d = ${Math.abs(d).toFixed(1)}`,
      diff,
      d,
      nA: a.length,
      nB: b.length,
      labelA: c.labelA,
      labelB: c.labelB,
      rows: rows.sort((x, y) => y.day.localeCompare(x.day)),
    });
  }

  // Time-of-day peak on weekdays: mean score per 2-h window over all weekday rest bins.
  const usableSet = new Set(usable.map((d) => d.day));
  const weekdayDays = usable.filter((d) => ![0, 6].includes(weekday(d.day)));
  if (weekdayDays.length >= R.MIN_WEEKDAYS_FOR_PEAK) {
    const sums = new Array<number>(24).fill(0);
    const counts = new Array<number>(24).fill(0);
    for (const b of bins) {
      if (b.score === null || !usableSet.has(b.day) || [0, 6].includes(weekday(b.day))) continue;
      const h = Math.floor(b.hour);
      sums[h] += b.score;
      counts[h] += 1;
    }
    let best = -1;
    let bestMean = -Infinity;
    for (let h = 7; h <= 21; h++) {
      const n = counts[h] + counts[h + 1];
      if (n < weekdayDays.length * 6) continue; // ≥ half the bins of 2 h per day on average
      const m = (sums[h] + sums[h + 1]) / n;
      if (m > bestMean) {
        bestMean = m;
        best = h;
      }
    }
    if (best >= 0) {
      const restSum = sums.reduce((s, x, i) => (i === best || i === best + 1 ? s : s + x), 0);
      const restN = counts.reduce((s, x, i) => (i === best || i === best + 1 ? s : s + x), 0);
      const restMean = restN ? restSum / restN : 0;
      const diff = Math.round(bestMean - restMean);
      if (diff >= R.MIN_DIFF) {
        const hh = (h: number) => `${String(h).padStart(2, '0')}:00`;
        const perDay: InsightRow[] = weekdayDays.map((d) => {
          const db = bins.filter((b) => b.day === d.day && b.score !== null && Math.floor(b.hour) >= best && Math.floor(b.hour) <= best + 1);
          return { day: d.day, group: 'A' as const, score: db.length ? Math.round(mean(db.map((b) => b.score!))) : NaN, note: `${db.length * (BIN_MS / 60000)} min measured` };
        }).filter((r) => Number.isFinite(r.score));
        insights.push({
          id: 'weekday-peak',
          title: `Your stress peaks around ${hh(best)}–${hh(best + 2)} on weekdays (avg ${Math.round(bestMean)} vs ${Math.round(restMean)} the rest of the day).`,
          stats: `n = ${weekdayDays.length} weekdays · difference +${diff}`,
          diff,
          d: NaN,
          nA: weekdayDays.length,
          nB: weekdayDays.length,
          labelA: `${hh(best)}–${hh(best + 2)} average`,
          labelB: '',
          rows: perDay.sort((x, y) => y.day.localeCompare(x.day)),
        });
      }
    }
  } else {
    pending.push({ id: 'weekday-peak', label: 'Weekday peak time', need: `needs ${R.MIN_WEEKDAYS_FOR_PEAK}+ weekdays (have ${weekdayDays.length})` });
  }

  insights.sort((x, y) => Math.abs(y.diff) - Math.abs(x.diff));
  return { insights, pending, noEffect, checked: comps.length + 1, usableDays: usable.length };
}
