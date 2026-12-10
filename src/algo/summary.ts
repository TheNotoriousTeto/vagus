import * as C from './config';
import { bandOf } from './stress';
import { addDays, weekStart } from './time';
import { BANDS, type Band, type Baselines, type Bin, type DaySummary, type NightContext, type Peak, type WeekSummary } from './types';

function zeroBands(): Record<Band, number> {
  return { rest: 0, low: 0, medium: 0, high: 0 };
}

/** Top non-overlapping 30-min windows by mean score (≥ PEAK_MIN_SCORE). */
export function findPeaks(dayBins: Bin[]): Peak[] {
  const w = Math.round(C.PEAK_WINDOW_MIN / C.BIN_MIN);
  const minScored = Math.ceil(w * 2 / 3);
  const cands: Peak[] = [];
  for (let i = 0; i + w <= dayBins.length; i++) {
    let sum = 0;
    let n = 0;
    for (let j = i; j < i + w; j++) {
      const s = dayBins[j].score;
      if (s !== null) {
        sum += s;
        n++;
      }
    }
    if (n < minScored) continue;
    const mean = sum / n;
    if (mean >= C.PEAK_MIN_SCORE) cands.push({ start: dayBins[i].t, end: dayBins[i + w - 1].t + C.BIN_MS, mean });
  }
  cands.sort((a, b) => b.mean - a.mean);
  const out: Peak[] = [];
  for (const c of cands) {
    if (out.some((p) => c.start < p.end && p.start < c.end)) continue;
    out.push({ ...c, mean: Math.round(c.mean) });
    if (out.length === C.PEAK_COUNT) break;
  }
  return out.sort((a, b) => a.start - b.start);
}

export function summarizeDay(day: string, dayBins: Bin[], baselines: Baselines, night: NightContext | null): DaySummary {
  const bandMin = zeroBands();
  let wsum = 0;
  let wtot = 0;
  let confSum = 0;
  let scored = 0;
  let activityMin = 0;
  let workoutMin = 0;
  let sleepMin = 0;
  let unknownMin = 0;
  for (const b of dayBins) {
    if (b.label === 'workout' && !b.recovery) workoutMin += C.BIN_MIN;
    if (b.label === 'workout' || b.label === 'active') activityMin += C.BIN_MIN;
    else if (b.label === 'sleep') sleepMin += C.BIN_MIN;
    else if (b.label === 'unknown') unknownMin += C.BIN_MIN;
    if (b.score === null || b.band === null) continue;
    bandMin[b.band] += C.BIN_MIN;
    wsum += b.score * b.conf;
    wtot += b.conf;
    confSum += b.conf;
    scored++;
  }
  const scoredMin = scored * C.BIN_MIN;
  const bandPct = zeroBands();
  for (const k of BANDS) bandPct[k] = scoredMin ? bandMin[k] / scoredMin : 0;
  const score = wtot > 0 ? Math.round(wsum / wtot) : null;
  return {
    day,
    calibrating: !baselines.calibrated,
    score,
    band: score === null ? null : bandOf(score),
    meanConf: scored ? Math.round((confSum / scored) * 100) / 100 : 0,
    scoredMin,
    bandMin,
    bandPct,
    activityMin,
    workoutMin,
    sleepMin,
    unknownMin,
    peaks: findPeaks(dayBins),
    night,
    appleRhr: null,
    baselines,
  };
}

/** Group days into Monday-based weeks, with comparison to the previous week. */
export function summarizeWeeks(days: DaySummary[]): WeekSummary[] {
  const byWeek = new Map<string, DaySummary[]>();
  for (const d of days) {
    const k = weekStart(d.day);
    if (!byWeek.has(k)) byWeek.set(k, []);
    byWeek.get(k)!.push(d);
  }
  const weeks: WeekSummary[] = [];
  for (const [start, ds] of [...byWeek.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const scores = ds.map((d) => d.score).filter((s): s is number => s !== null);
    const bandMin = zeroBands();
    let scoredMin = 0;
    for (const d of ds) {
      for (const k of BANDS) bandMin[k] += d.bandMin[k];
      scoredMin += d.scoredMin;
    }
    const bandPct = zeroBands();
    for (const k of BANDS) bandPct[k] = scoredMin ? bandMin[k] / scoredMin : 0;
    weeks.push({
      start,
      days: ds.map((d) => ({ day: d.day, score: d.score, band: d.band, bandPct: d.bandPct })),
      avg: scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null,
      bandPct,
      scoredMin,
      prev: null,
    });
  }
  for (let i = 0; i < weeks.length; i++) {
    const prevStart = addDays(weeks[i].start, -7);
    const prev = weeks.find((w) => w.start === prevStart);
    if (!prev) continue;
    const cur = weeks[i];
    weeks[i].prev = {
      avg: prev.avg,
      deltaAvg: cur.avg !== null && prev.avg !== null ? cur.avg - prev.avg : null,
      deltaHighPct: cur.scoredMin && prev.scoredMin ? cur.bandPct.high - prev.bandPct.high : null,
    };
  }
  return weeks;
}
