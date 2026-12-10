import { summarizeWeeks } from './summary';
import type { Analysis, Bin } from './types';

/**
 * Combine a cached analysis with a fresh one that covers days ≥ `fromDay`.
 * Days, bins and nights before `fromDay` come from the cache; everything from
 * `fromDay` on comes from the fresh result. Weeks are recomputed.
 */
export function mergeAnalysis(cached: Analysis, fresh: Analysis, fromDay: string, fromMs: number): Analysis {
  const days = [...cached.days.filter((d) => d.day < fromDay), ...fresh.days];
  const bins = [...cached.bins.filter((b) => b.day < fromDay), ...fresh.bins];
  const nights = [...cached.nights.filter((n) => n.day < fromDay), ...fresh.nights];
  const hrv = [...cached.hrv.filter((h) => h.t < fromMs), ...fresh.hrv.filter((h) => h.t >= fromMs)];
  let latest: Bin | null = null;
  for (let i = bins.length - 1; i >= 0; i--) {
    if (bins[i].score !== null) {
      latest = bins[i];
      break;
    }
  }
  return { bins, days, nights, hrv, weeks: summarizeWeeks(days), latest };
}
