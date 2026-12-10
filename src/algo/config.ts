/**
 * Every tunable constant of the stress algorithm, in one place.
 * ALGORITHM.md explains how they fit together.
 */

// ---- Timeline ------------------------------------------------------------

/** Bin width. 5 min matches Apple Watch's resting HR cadence (one sample every few minutes). */
export const BIN_MIN = 5;
export const BIN_MS = BIN_MIN * 60_000;

/** Never interpolate HR across a gap longer than this (spec 3.1). */
export const MAX_INTERP_GAP_MIN = 30;

/**
 * After a gap of at least MAX_INTERP_GAP_MIN (e.g. the morning charge), ignore
 * HR for this long. A freshly re-worn optical sensor can read high for a
 * minute or two, and this avoids a false spike right after charging.
 */
export const WEAR_ON_SETTLE_MIN = 5;

/**
 * Rest-bin HR is averaged with up to this many neighbouring rest bins on each
 * side (a 15-min centred window) before scoring. A single Apple Watch HR sample
 * carries a few bpm of optical-sensor noise. Without smoothing, that noise
 * alone puts ~2% of calm bins in "High". Sustained arousal (≥ 15 min) passes
 * through almost unchanged.
 */
export const SMOOTH_BINS = 1;

// ---- Outlier rejection ------------------------------------------------------

/** Physiologically plausible ranges. Values outside are dropped as sensor errors. */
export const VALID_RANGE = {
  hr: [30, 220],
  hrv: [5, 250], // SDNN, ms
  rhr: [30, 120],
  resp: [5, 40], // breaths/min
} as const;

/** An HR sample further than this from the median of its neighbours (±window) is a sensor glitch. */
export const HR_JUMP_MAX_BPM = 35;
export const HR_JUMP_WINDOW_MIN = 10;
/** Need at least this many neighbours to judge a jump. With fewer, keep the sample. */
export const HR_JUMP_MIN_NEIGHBOURS = 2;

// ---- Bin labelling --------------------------------------------------------

/**
 * A bin is "active" if steps in it or the previous bin exceed this. 150 steps
 * per 5 min (30 steps/min) is pottering about. Real walking is about 100/min.
 */
export const ACTIVE_STEPS_PER_BIN = 150;
/** ...or active energy above this (kcal per 5-min bin, ~1 kcal/min ≈ light activity). */
export const ACTIVE_KCAL_PER_BIN = 5;

/**
 * Post-workout recovery tail: HR stays elevated for a while after exercise,
 * and that's not stress. tail = clamp(MIN + PER_MIN·duration·intensity, MIN, MAX).
 */
export const WORKOUT_TAIL_MIN = 10;
export const WORKOUT_TAIL_MAX = 30;
export const WORKOUT_TAIL_PER_WORKOUT_MIN = 0.4;
/** Intensity = clamp((mean workout HR − LOW)/(HIGH − LOW), FLOOR, 1). */
export const WORKOUT_INTENSITY_HR_LOW = 90;
export const WORKOUT_INTENSITY_HR_HIGH = 160;
export const WORKOUT_INTENSITY_FLOOR = 0.3;

/** Sleep stage samples that make a bin "sleep". InBed alone doesn't (it's time in bed, awake or not). */
export const SLEEP_STAGES = new Set(['Asleep', 'Core', 'Deep', 'REM', 'Awake']);
export const ASLEEP_STAGES = new Set(['Asleep', 'Core', 'Deep', 'REM']);

/** Sleep samples closer than this are one session. */
export const SLEEP_SESSION_MERGE_GAP_MIN = 90;
/** A session needs at least this much actual sleep to count as a "night" (shorter ones are naps). */
export const NIGHT_MIN_ASLEEP_MIN = 180;

// ---- Baselines ------------------------------------------------------------

/** Rolling window for every baseline (spec 3.2). Baselines for day D use days D−30 … D−1. */
export const BASELINE_WINDOW_DAYS = 30;

/** MAD → SD for normal data. */
export const MAD_TO_SD = 1.4826;

/**
 * Floors on robust scales. With very consistent data the MAD can be tiny, and
 * any small change then becomes a huge z-score. Values are roughly the
 * day-to-day measurement noise of each signal.
 */
export const MIN_SCALE = {
  lnHrv: 0.12, // ≈ ±12% SDNN
  hrResidual: 2.0, // bpm
  rhr: 1.5, // bpm
  resp: 0.4, // breaths/min
  wtemp: 0.15, // °C
  sleepMin: 20, // minutes
} as const;

/** Time-of-day buckets (local hours) for awake HRV, spec 3.2. */
export const TOD_BUCKETS: readonly [number, number][] = [
  [0, 6],
  [6, 12],
  [12, 18],
  [18, 24],
];
/** Minimum awake HRV samples in a bucket before it gets its own baseline; else use the global awake one. */
export const MIN_BUCKET_HRV_SAMPLES = 8;
/** Minimum awake HRV samples overall before using an awake baseline at all. */
export const MIN_AWAKE_HRV_SAMPLES = 6;
/**
 * Fallback when there are too few awake HRV samples: derive the awake
 * baseline from the sleep (anchor) baseline. Awake SDNN typically runs ~20–30%
 * below overnight SDNN (ln offset ≈ −0.25), and is more variable.
 */
export const AWAKE_FROM_SLEEP_LN_OFFSET = -0.25;
export const AWAKE_FROM_SLEEP_SCALE_MULT = 1.5;

// ---- Expected HR model ----------------------------------------------------

/**
 * HR_expected(t) = b0 + Σ_{k=1..2}(a_k cos(2πk·h/24) + b_k sin(2πk·h/24)) + g·stepsPrev15/1000.
 * Two harmonics capture the circadian shape without overfitting.
 */
export const EXPECTED_HR_HARMONICS = 2;
/** Ridge penalty on the harmonic terms (not the intercept), keeping the fit sane when only part of the day has data. */
export const EXPECTED_HR_RIDGE = 5;
/** Huber IRLS iterations and tuning constant (in robust SDs) so stressful hours don't drag the fit. */
export const EXPECTED_HR_IRLS_ITERS = 4;
export const HUBER_K = 1.345;
/** Steps feature cap: beyond this the recent-activity effect is saturated. */
export const STEPS_PREV_CAP = 2000;
/** Minutes of previous steps used as a covariate. */
export const STEPS_PREV_WINDOW_MIN = 15;
/** Need this many measured rest bins in the window to fit the model. */
export const MIN_REST_BINS_FOR_MODEL = 100;

// ---- Calibration ----------------------------------------------------------

/** Spec 3.2: "Calibrating" until ≥ 5 nights + 3 days of data in the window. */
export const CALIBRATION_MIN_NIGHTS = 5;
export const CALIBRATION_MIN_DAYS = 3;
/** A day "counts" with at least this many measured rest bins (2 h). */
export const MIN_REST_BINS_PER_DAY = 24;
/** Baseline maturity reaches 1 at this many nights/days. */
export const MATURE_NIGHTS = 14;
export const MATURE_DAYS = 10;

// ---- Instantaneous stress -------------------------------------------------

/** Use the nearest awake HRV sample within this distance of the bin centre. */
export const HRV_MAX_DISTANCE_MIN = 45;
/** Its weight halves every this many minutes of distance. */
export const HRV_HALF_LIFE_MIN = 20;
/** Weights when HRV is present (spec 3.3). With HRV weight decay, wH_eff = W_HRV·decay, wR_eff = 1 − wH_eff. */
export const W_HRV = 0.6;
export const W_HR = 0.4;
/** Clamp z-scores so one wild sample can't saturate the score. */
export const Z_CLAMP = 4;

/**
 * Logistic mapping score = 100 / (1 + exp(−k·(S − c))).
 * Solved so S = 0 → 22 (Rest) and S = 2 → 75 (Medium/High edge):
 *   1/(1+e^{kc}) = 0.22  and  1/(1+e^{−k(2−c)}) = 0.75
 *   → kc = ln(0.78/0.22) = 1.2657, k(2−c) = ln 3 = 1.0986 → k = 1.182, c = 1.071.
 */
export const LOGISTIC_K = 1.182;
export const LOGISTIC_C = 1.071;

/** Band upper bounds (inclusive): 0–25 Rest, 26–50 Low, 51–75 Medium, 76–100 High. */
export const BAND_EDGES = { rest: 25, low: 50, medium: 75 } as const;

// ---- Confidence -----------------------------------------------------------

/** Confidence with HR only (no HRV nearby), before density/maturity factors. */
export const CONF_HR_ONLY = 0.55;
/** Density factor for a bin whose HR is interpolated (no sample inside the bin). */
export const CONF_INTERPOLATED = 0.6;
/** Bins below this confidence are drawn faded in the UI. */
export const LOW_CONFIDENCE = 0.5;

// ---- Daily metrics --------------------------------------------------------

/** Peak windows: rolling window length, number to report, minimum mean score. */
export const PEAK_WINDOW_MIN = 30;
export const PEAK_COUNT = 3;
export const PEAK_MIN_SCORE = 51;

// ---- Overnight / illness flag ---------------------------------------------

/** Overnight resting HR = lowest rolling mean of sleep-bin HR over this window. */
export const OVERNIGHT_RHR_WINDOW_MIN = 30;

/**
 * "Possible illness/strain" (spec 3.4): a metric is elevated when
 * (tonight − baseline median) ≥ max(Z·scale, MIN_DELTA). The flag needs RHR
 * elevated and every other available metric (resp, temp) elevated, with at
 * least two of the three metrics available.
 */
export const ILLNESS_Z = 1.5;
export const ILLNESS_MIN_DELTA = { rhr: 3, resp: 1.0, wtemp: 0.3 } as const;
/** Minimum nights in a nightly baseline before the flag can fire. */
export const ILLNESS_MIN_BASELINE_NIGHTS = 5;

/** Wrist temperature values above this are absolute °C, below it they're deviations. */
export const WTEMP_ABSOLUTE_THRESHOLD = 20;
