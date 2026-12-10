import * as C from './config';
import { robust, solve } from './stats';
import { addDays } from './time';
import type { Baselines, Bin, HrModel, HrvPoint, Night, RobustStat } from './types';

/** Feature vector of the expected-HR model for a bin. */
export function hrFeatures(hour: number, stepsPrev: number): number[] {
  const w = (2 * Math.PI * hour) / 24;
  const f = [1];
  for (let k = 1; k <= C.EXPECTED_HR_HARMONICS; k++) f.push(Math.cos(k * w), Math.sin(k * w));
  f.push(Math.min(stepsPrev, C.STEPS_PREV_CAP) / 1000);
  return f;
}

export function predictHr(m: HrModel, hour: number, stepsPrev: number): number {
  const f = hrFeatures(hour, stepsPrev);
  let y = 0;
  for (let i = 0; i < f.length; i++) y += f[i] * m.coef[i];
  return y;
}

/**
 * Fit HR = b0 + harmonics(hour) + g·stepsPrev/1000 on measured rest bins, by
 * ridge-regularised Huber IRLS. The steps coefficient is constrained ≥ 0
 * (recent activity can only raise HR).
 */
export function fitHrModel(points: { hour: number; stepsPrev: number; hr: number }[]): HrModel | null {
  if (points.length < C.MIN_REST_BINS_FOR_MODEL) return null;
  const X = points.map((p) => hrFeatures(p.hour, p.stepsPrev));
  const y = points.map((p) => p.hr);
  const p = X[0].length;
  const ridge = new Array<number>(p).fill(C.EXPECTED_HR_RIDGE);
  ridge[0] = 0;
  ridge[p - 1] = 0;

  const fit = (weights: number[], useSteps: boolean): number[] | null => {
    const A = Array.from({ length: p }, () => new Array<number>(p).fill(0));
    const b = new Array<number>(p).fill(0);
    for (let r = 0; r < X.length; r++) {
      const w = weights[r];
      const x = X[r];
      for (let i = 0; i < p; i++) {
        if (!useSteps && i === p - 1) continue;
        b[i] += w * x[i] * y[r];
        for (let j = 0; j < p; j++) {
          if (!useSteps && j === p - 1) continue;
          A[i][j] += w * x[i] * x[j];
        }
      }
    }
    for (let i = 0; i < p; i++) A[i][i] += ridge[i];
    if (!useSteps) A[p - 1][p - 1] = 1; // pin g = 0
    return solve(A, b);
  };

  let weights = new Array<number>(X.length).fill(1);
  let coef: number[] | null = null;
  let scale: number = C.MIN_SCALE.hrResidual;
  for (let iter = 0; iter < C.EXPECTED_HR_IRLS_ITERS; iter++) {
    coef = fit(weights, true);
    if (coef && coef[p - 1] < 0) coef = fit(weights, false);
    if (!coef) return null;
    const res = X.map((x, r) => y[r] - x.reduce((s, xi, i) => s + xi * coef![i], 0));
    const rs = robust(res, C.MIN_SCALE.hrResidual)!;
    scale = rs.scale;
    const k = C.HUBER_K * scale;
    weights = res.map((e) => (Math.abs(e) <= k ? 1 : k / Math.abs(e)));
  }
  return { coef: coef!, residualScale: scale, n: points.length };
}

/** Per-day building blocks, computed once and combined into rolling windows. */
export interface DayInputs {
  day: string;
  awakeHrv: HrvPoint[];
  restPoints: { hour: number; stepsPrev: number; hr: number }[];
  measuredRestBins: number;
  night: Night | null;
  appleRhr: number | null;
}

export function collectDayInputs(
  days: string[],
  bins: Bin[],
  hrv: HrvPoint[],
  nights: Night[],
  appleRhrByDay: Map<string, number>,
): Map<string, DayInputs> {
  const map = new Map<string, DayInputs>();
  for (const d of days) {
    map.set(d, { day: d, awakeHrv: [], restPoints: [], measuredRestBins: 0, night: null, appleRhr: appleRhrByDay.get(d) ?? null });
  }
  for (const b of bins) {
    if (b.label !== 'rest' || b.hrN === 0 || b.hrSmooth === null) continue;
    const di = map.get(b.day);
    if (!di) continue;
    di.restPoints.push({ hour: b.hour, stepsPrev: b.stepsPrev, hr: b.hrSmooth });
    di.measuredRestBins++;
  }
  for (const h of hrv) {
    if (h.asleep || h.moving) continue;
    map.get(h.day)?.awakeHrv.push(h);
  }
  for (const n of nights) {
    const di = map.get(n.day);
    if (di) di.night = n;
  }
  return map;
}

function stat(xs: number[], minScale: number): RobustStat | null {
  return robust(xs, minScale);
}

export function bucketOf(hour: number): number {
  for (let i = 0; i < C.TOD_BUCKETS.length; i++) {
    const [a, b] = C.TOD_BUCKETS[i];
    if (hour >= a && hour < b) return i;
  }
  return C.TOD_BUCKETS.length - 1;
}

/** Baselines for `day` from the previous BASELINE_WINDOW_DAYS days. */
export function baselinesFor(day: string, inputs: Map<string, DayInputs>): Baselines {
  const window: DayInputs[] = [];
  for (let k = 1; k <= C.BASELINE_WINDOW_DAYS; k++) {
    const di = inputs.get(addDays(day, -k));
    if (di) window.push(di);
  }
  const nightsArr = window.map((w) => w.night).filter((n): n is Night => n !== null);
  const restDays = window.filter((w) => w.measuredRestBins >= C.MIN_REST_BINS_PER_DAY).length;
  const nights = nightsArr.length;
  const calibrated = nights >= C.CALIBRATION_MIN_NIGHTS && restDays >= C.CALIBRATION_MIN_DAYS;
  const maturity = 0.5 * Math.min(1, nights / C.MATURE_NIGHTS) + 0.5 * Math.min(1, restDays / C.MATURE_DAYS);

  const nightVals = (f: (n: Night) => number | null) => nightsArr.map(f).filter((x): x is number => x !== null);
  const sleepLnHrv = stat(nightVals((n) => n.lnHrv), C.MIN_SCALE.lnHrv);
  const overnightRhr = stat(nightVals((n) => n.overnightRhr), C.MIN_SCALE.rhr);
  const resp = stat(nightVals((n) => n.resp), C.MIN_SCALE.resp);
  const wtemp = stat(nightVals((n) => n.wtemp), C.MIN_SCALE.wtemp);
  const sleepMin = stat(nightVals((n) => n.asleepMin), C.MIN_SCALE.sleepMin);
  const appleRhr = stat(
    window.map((w) => w.appleRhr).filter((x): x is number => x !== null),
    C.MIN_SCALE.rhr,
  );

  // Awake HRV: global, per time-of-day bucket, or derived from the sleep anchor.
  const awake = window.flatMap((w) => w.awakeHrv);
  let awakeLnHrv: RobustStat | null = null;
  let awakeFromSleep = false;
  if (awake.length >= C.MIN_AWAKE_HRV_SAMPLES) {
    awakeLnHrv = stat(
      awake.map((h) => h.ln),
      C.MIN_SCALE.lnHrv,
    );
  } else if (sleepLnHrv) {
    awakeFromSleep = true;
    awakeLnHrv = {
      median: sleepLnHrv.median + C.AWAKE_FROM_SLEEP_LN_OFFSET,
      scale: Math.max(sleepLnHrv.scale * C.AWAKE_FROM_SLEEP_SCALE_MULT, C.MIN_SCALE.lnHrv),
      n: 0,
    };
  }
  const awakeLnHrvByBucket = C.TOD_BUCKETS.map((_, bi) => {
    const xs = awake.filter((h) => bucketOf(h.hour) === bi).map((h) => h.ln);
    return xs.length >= C.MIN_BUCKET_HRV_SAMPLES ? stat(xs, C.MIN_SCALE.lnHrv) : null;
  });

  const hrModel = fitHrModel(window.flatMap((w) => w.restPoints));

  return {
    day,
    nights,
    restDays,
    calibrated,
    maturity,
    sleepLnHrv,
    awakeLnHrv,
    awakeLnHrvByBucket,
    awakeFromSleep,
    overnightRhr,
    resp,
    wtemp,
    sleepMin,
    appleRhr,
    hrModel,
  };
}

/** Awake HRV baseline for a given hour: its bucket if mature, else global. */
export function awakeBaselineAt(b: Baselines, hour: number): RobustStat | null {
  return b.awakeLnHrvByBucket[bucketOf(hour)] ?? b.awakeLnHrv;
}

