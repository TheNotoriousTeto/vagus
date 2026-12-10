# How Vagus estimates stress

Vagus estimates **autonomic arousal at rest, relative to your own baseline, with physical activity excluded**, the same idea as Firstbeat/Garmin stress scores. It is not a medical measurement. Caffeine, illness, excitement, heat and dehydration raise it too.

All constants live in [`src/algo/config.ts`](src/algo/config.ts), with comments. The code is pure TypeScript in `src/algo/` (`analyze()` in `pipeline.ts`), and the tests are in `tests/algo.test.ts`.

## What the data can and can't do

An Apple Watch Series 11 gives, through Shortcuts:

- **HRV as SDNN only.** It comes from ~1-minute background readings a few times a day, more during sleep. There are no beat-to-beat intervals, so RMSSD and frequency-domain HRV are impossible.
- **Heart rate** every few minutes at rest, and densely during workouts.
- Steps, active energy, sleep stages, respiratory rate and (if exported) wrist temperature.

So most daytime 5-minute windows have **heart rate only**. The algorithm uses HRV when a reading is close in time, works without it otherwise, and reports a **confidence** for every estimate.

## 1. Preprocessing (`preprocess.ts`)

**Validation.** Drop values outside plausible ranges (HR 30–220 bpm, SDNN 5–250 ms, RHR 30–120, respiration 5–40). Drop an HR sample that sits more than 35 bpm from the median of its neighbours within ±10 min (with ≥ 2 neighbours). That's a sensor glitch, not physiology. During workouts samples are dense, so real fast changes have agreeing neighbours and survive.

**Re-wear settling.** After any HR gap longer than 30 min (e.g. the morning charge), samples in the first 5 min are ignored. A freshly re-worn optical sensor can read high briefly, and this prevents a false spike after charging.

**5-minute bins** over whole local days:

- `hr`: mean of HR samples in the bin. Empty bins are linearly interpolated between neighbouring samples, **only if they are ≤ 30 min apart** and **neither was taken while moving**, so exercise HR can't leak into a rest bin. Longer gaps stay gaps.
- `steps`, `kcal`: interval samples spread over the bins they overlap. The sum is taken per source and then the **maximum across sources**, so iPhone + Watch step samples for the same walk don't double count.
- `stepsPrev`: steps in the previous 15 min.

**Labels**, in precedence order:

| label | rule |
|---|---|
| `workout` | inside a Workout sample, or in its **recovery tail**: `tail = clamp(10 + 0.4 · duration_min · intensity, 10, 30)` min, with `intensity = clamp((meanHR − 90)/(160 − 90), 0.3, 1)`. A 45-min run at 160 bpm gets a 28-min tail. |
| `sleep` | bin centre inside an Asleep/Core/Deep/REM/Awake stage (InBed alone doesn't count) |
| `active` | steps > 150 or active energy > 5 kcal in this bin or the previous one |
| `rest` | awake, low motion, has HR |
| `unknown` | no HR (watch off, charging, gaps) |

**Stress is only computed for `rest` bins.** Workout and active bins are shown grey ("Activity"), which is what keeps exercise from counting as stress.

**Smoothing.** A rest bin's HR is averaged with its immediate rest neighbours (a 15-min centred window). One Apple Watch sample carries a few bpm of optical noise. Without smoothing, ~1–2% of calm bins read "High" from noise alone. With it, that drops to ~0.2% on synthetic calm days. The same smoothed value is used for fitting and scoring, so the residual scale stays consistent.

## 2. Nights (`nightly.ts`)

Sleep-stage samples less than 90 min apart form one session. A session with ≥ 3 h asleep is a **night**, assigned to the day it ends on (the "morning of"). If there are several, the longest wins. Shorter sessions are naps. Per night:

- **Nightly HRV**: median ln(SDNN) of HRV readings during the session.
- **Overnight HR**: mean HR over asleep bins.
- **Overnight resting HR**: lowest 30-min rolling mean of asleep-bin HR (contiguous bins only).
- **Respiratory rate**: median during the session.
- **Wrist temperature**: median of readings overlapping the session ±2 h. Values > 20 are treated as absolute °C, smaller ones as deviations. Either way, Vagus compares against its own baseline.
- **Sleep duration**: asleep minutes, counted from bins so overlapping sources don't double count.

## 3. Personal baselines (`baseline.ts`)

Every baseline for day D uses the **30 days before it (D−30 … D−1)**, never day D itself. A stressful day can't normalise itself, and the illness check compares tonight against earlier nights. All baselines are **robust**: location = median, scale = 1.4826 · MAD, floored at a per-signal minimum (`MIN_SCALE`) so that very consistent data doesn't turn tiny changes into huge z-scores.

- **Sleep HRV (the anchor)**: robust stats of nightly ln(SDNN).
- **Awake HRV**: robust stats of awake, not-moving readings in ln(SDNN). There is one global baseline, plus one per time-of-day bucket (00–06, 06–12, 12–18, 18–24) once that bucket has ≥ 8 readings. Otherwise the global one is used. With fewer than 6 awake readings in the window, the awake baseline is **derived from the sleep anchor**: median = sleep median − 0.25 (awake SDNN runs ~20–30% below overnight), scale = 1.5 × sleep scale.
- **Overnight RHR, respiration, wrist temperature, sleep duration, Apple's daily RHR**: robust stats over nights in the window.
- **Expected HR at rest**: a per-user regression on measured rest bins in the window:

  ```
  HR_exp(h, steps) = b0 + Σ_{k=1..2} [a_k cos(2πk·h/24) + b_k sin(2πk·h/24)] + g · min(stepsPrev15, 2000)/1000
  ```

  `h` is local hour. Two harmonics capture the circadian curve without overfitting. The fit is ridge-regularised on the harmonic terms (λ = 5, which matters only when coverage is sparse) and robust: 4 iterations of Huber IRLS (k = 1.345 robust SD), so stressful hours don't drag the fit. `g` is constrained ≥ 0, since recent activity can only raise HR. The **residual scale** σ_R = 1.4826 · MAD(residuals), floored at 2 bpm. The model is refit for every day from its window, so it updates after every import.

**Calibration.** A day shows "Calibrating" (and no scores) until its window holds **≥ 5 nights and ≥ 3 days** with ≥ 2 h of measured rest. After a 60-day backfill this is immediate. **Maturity** = ½·min(1, nights/14) + ½·min(1, restDays/10) feeds into confidence.

## 4. Instantaneous stress, per rest bin (`stress.ts`)

**HR component**

```
zR = clamp( (HR_smooth − HR_exp) / σ_R , −4, 4 )
```

**HRV component.** Take the nearest awake, non-moving HRV reading within ±45 min of the bin centre, and the baseline for the reading's time-of-day bucket:

```
zH    = clamp( −(ln SDNN − median_awake) / scale_awake , −4, 4 )     (low HRV → positive)
decay = 0.5^(distance_min / 20)                                      (halves every 20 min)
```

**Combination**

```
wH = 0.6 · decay        (0 if no reading)
wR = 1 − wH
S  = wH · zH + wR · zR
```

With a fresh HRV reading this is the spec's 0.6/0.4 split. As the reading ages it slides smoothly to HR-only (wR = 1).

**Mapping to 0–100**

```
score = 100 / (1 + exp(−k · (S − c))),   k = 1.182,  c = 1.071
```

Solved so that a baseline state lands in Rest and +2 robust SDs reaches the High edge:

- S = 0 → 1/(1+e^{kc}) = 0.22 ⇒ kc = ln(0.78/0.22) = 1.266 → **score 22**
- S = 2 → 1/(1+e^{−k(2−c)}) = 0.75 ⇒ k(2−c) = ln 3 = 1.099 → **score 75**
- Solving gives k = 1.182, c = 1.071. Band edges then fall at S ≈ 0.14 (Rest/Low), 1.07 (Low/Medium) and 2.0 (Medium/High). "High" means arousal about two robust SDs above your own normal for that time of day.

Bands: **0–25 Rest, 26–50 Low, 51–75 Medium, 76–100 High.**

**Confidence (0–1)**

```
conf = maturity × density × (0.55 + 0.45 · decay)
density = 1 if the bin has its own HR sample, 0.6 if interpolated
```

HR-only, mature baseline, measured HR → 0.55. Fresh HRV reading → up to 1.0. Bins below 0.5 are drawn faded.

## 5. Daily, weekly, overnight (`summary.ts`, `nightly.ts`)

- **Daily score** = confidence-weighted mean of the day's scored rest-bin scores. Also reported: minutes and % of scored time per band, activity / sleep / no-data minutes, and **peaks**: the top 3 non-overlapping 30-min windows (≥ 4 of 6 bins scored) with mean ≥ 51.
- **Weekly** (Monday-based): mean of daily scores, band distribution over all scored minutes, and the change vs the previous week (average and High-share).
- **Overnight recovery context** (separate from the stress score): tonight − baseline for nightly HRV, overnight RHR, respiration, wrist temperature and sleep duration.
- **"Possible illness/strain" pattern.** A metric is *elevated* when `tonight − median ≥ max(1.5 · scale, min_delta)`, where min_delta = 3 bpm (RHR), 1 breath/min, 0.3 °C, and its baseline has ≥ 5 nights. The flag needs **RHR elevated and every other available metric elevated, with at least two of the three available**. If wrist temperature isn't exported, RHR + respiration together still flag. It's presented as a physiological pattern, not a diagnosis, and as a likely explanation for high stress that day.

## 6. Validation

The synthetic generator (`src/synthetic/generator.ts`) models a Series 11 wearer:
- sleep 23:30–07:00 with stage cycles, and a 60-min charge at 07:30
- circadian resting HR with 2.5 bpm sample noise
- 6 awake + 6 overnight HRV readings
- three daily walks, nightly respiration and temperature
- optional runs, stress windows, gaps, illness nights and short nights

`tests/algo.test.ts` covers every scenario in spec §3.5, plus a sweep over 11 random seeds so the behaviour isn't tuned to one dataset. On 140 calm synthetic days (20 seeds), time in Rest+Low averaged 95% (min 85%), High bins were 0.2%, and daily scores were 18–33.

## Limitations, in plain words

- **SDNN from occasional 1-minute readings is a weak signal.** Most of the day the score is effectively an HR-vs-your-normal score. The confidence value says so.
- **Unlogged exercise without steps** (cycling, rowing, weights not recorded as a Workout) can read as stress if active energy stays below the threshold. Logging workouts fixes it.
- **Post-exercise HR** can stay elevated beyond the 10–30-min tail after very long or hard sessions, which can read as mild stress.
- **Anything that raises HR at rest raises the score**: caffeine, alcohol the night before, heat, dehydration, illness, excitement, standing still for a long time. The score measures arousal, not emotion.
- Baselines adapt over 30 days. A gradual long-term change (fitness gain, chronic stress) slowly becomes the new normal.
- Synthetic validation only checks that the method behaves as designed. It isn't a clinical validation, and the numbers aren't comparable with Garmin's or anyone else's.
