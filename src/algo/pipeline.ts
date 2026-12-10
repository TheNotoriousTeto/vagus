import type { Sample } from '../model/types';
import { baselinesFor, collectDayInputs } from './baseline';
import { findNights, nightContext } from './nightly';
import { buildTimeline, hrvPoints, prepare, spanDays } from './preprocess';
import { median } from './stats';
import { scoreBin } from './stress';
import { summarizeDay, summarizeWeeks } from './summary';
import { dayKey, dayRange, type Tz } from './time';
import type { Analysis, Baselines, Bin, NightContext } from './types';

export interface AnalyzeOptions {
  tz: Tz;
  /**
   * Only summarize days in [from, to] (inclusive day keys). Samples must still
   * cover the 30 days before `from` so baselines are complete. Used for
   * incremental recomputation after an import.
   */
  from?: string;
  to?: string;
}

/**
 * Run the whole algorithm over a set of samples. Pure and deterministic: the
 * same samples and options always give the same result.
 */
export function analyze(samples: Sample[], opts: AnalyzeOptions): Analysis {
  const { tz } = opts;
  const p = prepare(samples);
  const span = spanDays(p, tz);
  if (!span) return { bins: [], days: [], nights: [], weeks: [], hrv: [], latest: null };

  const allDays = dayRange(span.first, span.last);
  const tl = buildTimeline(p, tz, span.first, span.last);
  const hrv = hrvPoints(p, tl, tz);
  const nights = findNights(p, tl, hrv, tz);

  const rhrByDay = new Map<string, number[]>();
  for (const s of p.rhr) {
    const k = dayKey(tz, s.s);
    if (!rhrByDay.has(k)) rhrByDay.set(k, []);
    rhrByDay.get(k)!.push(s.v!);
  }
  const appleRhr = new Map([...rhrByDay].map(([k, v]) => [k, median(v)]));
  const inputs = collectDayInputs(allDays, tl.bins, hrv, nights, appleRhr);

  const from = opts.from ?? span.first;
  const to = opts.to ?? span.last;
  const days = allDays.filter((d) => d >= from && d <= to);

  const baselines = new Map<string, Baselines>();
  for (const d of days) baselines.set(d, baselinesFor(d, inputs));

  // Score rest bins.
  const awake = hrv.filter((h) => !h.asleep && !h.moving);
  const binsByDay = new Map<string, Bin[]>();
  for (const b of tl.bins) {
    if (!binsByDay.has(b.day)) binsByDay.set(b.day, []);
    binsByDay.get(b.day)!.push(b);
  }
  for (const d of days) {
    const bl = baselines.get(d)!;
    for (const b of binsByDay.get(d) ?? []) scoreBin(b, bl, awake);
  }

  // Overnight context, compared against baselines from previous nights.
  const nightCtx = new Map<string, NightContext>();
  for (const n of nights) {
    const bl = baselines.get(n.day);
    if (bl) nightCtx.set(n.day, nightContext(n, bl));
  }

  const summaries = days.map((d) => ({
    ...summarizeDay(d, binsByDay.get(d) ?? [], baselines.get(d)!, nightCtx.get(d) ?? null),
    appleRhr: appleRhr.get(d) ?? null,
  }));

  const outBins = tl.bins.filter((b) => b.day >= from && b.day <= to);
  let latest: Bin | null = null;
  for (let i = outBins.length - 1; i >= 0; i--) {
    if (outBins[i].score !== null) {
      latest = outBins[i];
      break;
    }
  }

  return {
    bins: outBins,
    days: summaries,
    nights: [...nightCtx.values()],
    weeks: summarizeWeeks(summaries),
    hrv,
    latest,
  };
}
