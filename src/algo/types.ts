/** Output types of the algorithm. */

export type BinLabel = 'sleep' | 'workout' | 'active' | 'rest' | 'unknown';
export type Band = 'rest' | 'low' | 'medium' | 'high';
export const BANDS: readonly Band[] = ['rest', 'low', 'medium', 'high'];

/** One 5-minute bin. */
export interface Bin {
  /** Start, epoch ms. */
  t: number;
  /** Local day key of the bin start. */
  day: string;
  /** Local hour of the bin centre (0–24). */
  hour: number;
  label: BinLabel;
  /** Workout bins: true for the post-workout recovery tail. */
  recovery: boolean;
  /** Mean HR in the bin, or interpolated value, or null. */
  hr: number | null;
  /** Number of accepted HR samples inside the bin (0 = interpolated or none). */
  hrN: number;
  /** Rest bins: HR averaged with neighbouring rest bins (±SMOOTH_BINS). Used for scoring. */
  hrSmooth: number | null;
  /** Steps / active kcal in the bin (max across sources). */
  steps: number;
  kcal: number;
  /** Steps in the previous 15 min (covariate of the expected-HR model). */
  stepsPrev: number;

  // --- stress (rest bins only; null elsewhere) ---
  score: number | null;
  band: Band | null;
  /** 0–1. 0 when there is no score. */
  conf: number;
  expectedHr: number | null;
  zR: number | null;
  zH: number | null;
  /** Combined z-score S. */
  S: number | null;
  /** Minutes to the HRV sample used, or null. */
  hrvDistMin: number | null;
  /** Why a rest bin has no score. */
  noScore?: 'calibrating';
}

/** One awake or sleep HRV measurement after validation. */
export interface HrvPoint {
  /** Measurement midpoint, epoch ms. */
  t: number;
  ms: number;
  ln: number;
  day: string;
  hour: number;
  asleep: boolean;
  /** Taken while moving (active/workout bin): excluded from baselines and scoring. */
  moving: boolean;
}

export interface RobustStat {
  median: number;
  scale: number;
  n: number;
}

/** Fitted expected-HR model for a day. */
export interface HrModel {
  /** [b0, a1, b1, a2, b2, g]: intercept, harmonics, steps coefficient (per 1000 steps). */
  coef: number[];
  /** Robust SD of rest-bin residuals (bpm). */
  residualScale: number;
  n: number;
}

/** All baselines that apply to one day (computed from days D−30 … D−1). */
export interface Baselines {
  day: string;
  nights: number;
  restDays: number;
  calibrated: boolean;
  /** 0–1, grows with nights/days of data. */
  maturity: number;
  sleepLnHrv: RobustStat | null;
  awakeLnHrv: RobustStat | null;
  /** Per time-of-day bucket; null entries fall back to awakeLnHrv. */
  awakeLnHrvByBucket: (RobustStat | null)[];
  /** True when the awake baseline was derived from the sleep baseline (too few awake samples). */
  awakeFromSleep: boolean;
  overnightRhr: RobustStat | null;
  resp: RobustStat | null;
  wtemp: RobustStat | null;
  sleepMin: RobustStat | null;
  appleRhr: RobustStat | null;
  hrModel: HrModel | null;
}

export interface Night {
  /** Local day the session ends on (the "morning of"). */
  day: string;
  start: number;
  end: number;
  asleepMin: number;
  hrvN: number;
  /** Median ln(SDNN) over the night's HRV samples. */
  lnHrv: number | null;
  hrvMs: number | null;
  /** Mean HR over asleep bins. */
  overnightHr: number | null;
  /** Lowest 30-min rolling mean HR while asleep. */
  overnightRhr: number | null;
  resp: number | null;
  /** Raw wrist temperature value (absolute °C or deviation, as exported). */
  wtemp: number | null;
  /** Deviation from personal baseline (°C), when computable. */
  wtempDev: number | null;
}

export interface NightContext extends Night {
  /** Differences from baseline medians (tonight − baseline). */
  delta: {
    lnHrv: number | null;
    overnightRhr: number | null;
    resp: number | null;
    wtemp: number | null;
    sleepMin: number | null;
  };
  elevated: { rhr: boolean; resp: boolean; wtemp: boolean };
  /** "Possible illness/strain" physiological pattern. Not a diagnosis. */
  illness: boolean;
}

export interface Peak {
  start: number;
  end: number;
  mean: number;
}

export interface DaySummary {
  day: string;
  calibrating: boolean;
  /** Confidence-weighted mean of rest-bin scores, rounded. Null when nothing was scored. */
  score: number | null;
  band: Band | null;
  meanConf: number;
  scoredMin: number;
  bandMin: Record<Band, number>;
  /** Share of scored minutes per band, 0–1. */
  bandPct: Record<Band, number>;
  activityMin: number;
  /** Minutes inside recorded Workouts (excluding the recovery tail). */
  workoutMin: number;
  sleepMin: number;
  unknownMin: number;
  peaks: Peak[];
  night: NightContext | null;
  /** Apple's own daily resting HR sample for this day, if exported. */
  appleRhr: number | null;
  baselines: Baselines;
}

export interface WeekSummary {
  /** Monday, "YYYY-MM-DD". */
  start: string;
  days: { day: string; score: number | null; band: Band | null; bandPct: Record<Band, number> }[];
  /** Mean of daily scores (days with a score), rounded. */
  avg: number | null;
  bandPct: Record<Band, number>;
  scoredMin: number;
  prev: { avg: number | null; deltaAvg: number | null; deltaHighPct: number | null } | null;
}

export interface Analysis {
  bins: Bin[];
  days: DaySummary[];
  nights: NightContext[];
  weeks: WeekSummary[];
  hrv: HrvPoint[];
  /** Most recent scored bin, if any. */
  latest: Bin | null;
}
