import * as C from './config';
import { awakeBaselineAt, predictHr } from './baseline';
import { clamp } from './stats';
import type { Band, Baselines, Bin, HrvPoint } from './types';

/** Logistic map from combined z-score S to 0–100. */
export function scoreFromS(S: number): number {
  return 100 / (1 + Math.exp(-C.LOGISTIC_K * (S - C.LOGISTIC_C)));
}

export function bandOf(score: number): Band {
  const s = Math.round(score);
  if (s <= C.BAND_EDGES.rest) return 'rest';
  if (s <= C.BAND_EDGES.low) return 'low';
  if (s <= C.BAND_EDGES.medium) return 'medium';
  return 'high';
}

/** Index of the HRV point nearest to t (points sorted by t), or -1. */
function nearest(points: HrvPoint[], t: number): number {
  if (points.length === 0) return -1;
  let lo = 0;
  let hi = points.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (points[mid].t < t) lo = mid + 1;
    else hi = mid;
  }
  if (lo > 0 && Math.abs(points[lo - 1].t - t) <= Math.abs(points[lo].t - t)) return lo - 1;
  return lo;
}

/**
 * Score one rest bin in place. `awakeHrv` must be sorted by time and contain
 * only awake, non-moving HRV points.
 */
export function scoreBin(bin: Bin, b: Baselines, awakeHrv: HrvPoint[]): void {
  if (bin.label !== 'rest' || bin.hrSmooth === null) return;
  if (!b.calibrated || !b.hrModel) {
    bin.noScore = 'calibrating';
    return;
  }
  const m = b.hrModel;
  const expected = predictHr(m, bin.hour, bin.stepsPrev);
  const zR = clamp((bin.hrSmooth - expected) / m.residualScale, -C.Z_CLAMP, C.Z_CLAMP);

  // Nearest awake HRV sample within ±45 min, weight halving every 20 min.
  const centre = bin.t + C.BIN_MS / 2;
  let zH: number | null = null;
  let decay = 0;
  let distMin: number | null = null;
  const k = nearest(awakeHrv, centre);
  if (k >= 0) {
    const dist = Math.abs(awakeHrv[k].t - centre) / 60_000;
    const base = awakeBaselineAt(b, awakeHrv[k].hour);
    if (dist <= C.HRV_MAX_DISTANCE_MIN && base) {
      zH = clamp(-(awakeHrv[k].ln - base.median) / base.scale, -C.Z_CLAMP, C.Z_CLAMP);
      decay = Math.pow(0.5, dist / C.HRV_HALF_LIFE_MIN);
      distMin = dist;
    }
  }

  const wH = zH === null ? 0 : C.W_HRV * decay;
  const S = wH * (zH ?? 0) + (1 - wH) * zR;
  const score = Math.round(scoreFromS(S));

  const density = bin.hrN > 0 ? 1 : C.CONF_INTERPOLATED;
  const hrvFactor = C.CONF_HR_ONLY + (1 - C.CONF_HR_ONLY) * decay;
  const conf = Math.round(b.maturity * density * hrvFactor * 100) / 100;

  bin.expectedHr = expected;
  bin.zR = zR;
  bin.zH = zH;
  bin.S = S;
  bin.hrvDistMin = distMin;
  bin.score = score;
  bin.band = bandOf(score);
  bin.conf = conf;
}
