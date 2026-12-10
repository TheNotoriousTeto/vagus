# Build "Vagus": a personal stress-tracking web app fed by Apple Health

You're building a personal, single-user web app that estimates my physiological stress from Apple Watch data and shows daily and weekly stress graphs. It's for me only, hosted on GitHub Pages (public repo, **code only, never data**). I did a similar project before ("Termly"), so follow the same pattern: static site + GitHub Pages.

Work in phases (section 6). Start with a short written plan, then build phase by phase, running the tests at the end of each phase. Don't ask me questions unless something blocks you. Take the most reasonable choice and note it in `DECISIONS.md`.

---

## 0. Context and hard constraints (read before designing anything)

- **Devices:** Apple Watch Series 11 + iPhone 15 Pro Max, latest iOS/watchOS.
- **No native app, no HealthKit, no paid developer account.** A web app can't read Apple Health, so an **iOS Shortcut** delivers the data.

### 0.1 How syncing works: sync-on-open, no background schedule
Apple Health keeps my full history, so nothing has to be collected in the background. Instead:

1. On my Home Screen, the app's icon is **a Shortcut called "Vagus"**, not a Safari bookmark.
2. When I tap it, the Shortcut:
   a. reads `iCloud Drive/Shortcuts/vagus/last_sync.txt` (an ISO timestamp, or empty on first run),
   b. runs **Find Health Samples** for every type in section 2 from `last_sync − 3 hours` (overlap, for safety) until now,
   c. builds NDJSON lines (one per sample), then compresses and base64url-encodes them,
   d. writes the new `last_sync`,
   e. opens `https://<me>.github.io/vagus/#d=<payload>` in **Safari**.
3. On load, the app reads `location.hash`, decodes, decompresses (use `fflate`, bundled), imports with **dedupe**, then **immediately removes the payload from the URL** with `history.replaceState`. Show a small toast like "Synced 312 new records."
4. If `#d=` is absent, the app just opens normally (e.g. from Safari history).

**Payload size fallback:** if the payload is over a safe size (pick a conservative limit, e.g. ~400 KB encoded, and justify it in `DECISIONS.md`), the Shortcut saves the NDJSON to `iCloud Drive/Shortcuts/vagus/sync.ndjson` and opens `…/#file=1` instead. The app then shows a big "Import sync file" button (`<input type="file">`, which works with iCloud Drive on iOS).

**First run / backfill:** a separate Shortcut, "Vagus Backfill", exports the **last 60 days** to `backfill.ndjson`, and I import it once via the file picker, since it's far too big for a URL. Backfill also sets `last_sync`.

**The app runs as a normal Safari page, not an installed Home Screen web app.** On iOS those two keep **separate storage**, and the Shortcut opens Safari. So: no "Add to Home Screen" install flow, no standalone-mode assumptions. Still make it look and feel native in Safari: `viewport-fit=cover`, safe-area insets, no rubber-band layout jank.

**Storage durability (important):** Safari can delete a site's script-writable storage (IndexedDB) if the site isn't used for a while. Handle it:
- Call `navigator.storage.persist()` and show the result in Settings.
- On every load, check data continuity. If the DB is empty or has a gap before the incoming payload's start, show a clear banner: "Data missing since X: run Vagus Backfill" (Health still has the history, so nothing is lost permanently).
- **Export backup** (JSON) and **Restore** in Settings.

Also, the Shortcut's `last_sync` and the app's DB can drift apart (e.g. the DB was cleared but `last_sync` is recent). The continuity check above covers it. Make the banner explain exactly what to do.

### 0.2 Data reality on a Series 11 (design around this, don't pretend otherwise)
- Apple's HRV is **SDNN** only, from short ~1-minute background measurements taken **only a few times a day** (more during sleep). There is **no access to raw beat-to-beat intervals**, so RMSSD/frequency-domain HRV can't be computed. I won't be doing Breathe/Mindfulness sessions, so don't rely on extra HRV readings from them (ingest them if they appear, though).
- Heart rate samples arrive every few minutes at rest, and densely during workouts.
- So most daytime windows are **HR-only**. The algorithm must work with sparse HRV and must report a **confidence** value for every estimate.

### 0.3 My habits (the algorithm can rely on these)
- I wear the watch **during sleep** (Sleep tracking on) and **most of the day**.
- I charge it **in the morning after waking**, so expect a daily gap of roughly 30–90 minutes in the morning. Treat it as a normal gap, not an anomaly.
- **Overnight HRV and overnight resting HR are the anchor of my baseline**, since they're the most reliable measurements I'll have.

### 0.4 Privacy
All processing happens on-device in the browser. No backend, no analytics, no third-party requests at runtime (bundle all libraries). Store data in IndexedDB. The data passes through the URL fragment only, which browsers don't send to servers, and the app strips it right away. `.gitignore` any `*.ndjson`/`*.json` data except clearly synthetic test fixtures.

## 1. Manual input: tags only
- **Tags** are optional, never required: caffeine, alcohol, exam, sick, workout, late meal, plus custom tags. Each tag has a timestamp, with an optional duration.
- **No mood ratings, no self-calibration.** The algorithm uses fixed, documented defaults plus my personal baselines.
- Tags are **not** inputs to the stress score itself. They're used for insights ("exam days: +22") and as labels on the charts.

## 2. Data format (Shortcut → app)

One JSON object per line:

```json
{"t":"hrv","s":"2026-12-10T08:14:03+02:00","e":"2026-12-10T08:15:05+02:00","v":42.1,"u":"ms","src":"Apple Watch"}
```

Types (`t`) the Shortcut exports, each optional if unavailable:
| t | Health type | value |
|---|---|---|
| `hrv` | Heart Rate Variability (SDNN) | ms |
| `hr` | Heart Rate | bpm |
| `rhr` | Resting Heart Rate | bpm (daily) |
| `steps` | Steps | count over [s,e] |
| `energy` | Active Energy | kcal over [s,e] |
| `sleep` | Sleep Analysis | stage string (InBed/Asleep/Core/Deep/REM/Awake) over [s,e] |
| `resp` | Respiratory Rate | breaths/min |
| `wtemp` | Sleeping Wrist Temperature, if Shortcuts exposes it | °C deviation or absolute |
| `workout` | Workouts | type string over [s,e] |
| `mindful` | Mindful Minutes | over [s,e] |

The parser must tolerate: unknown types (ignore), missing fields, duplicate lines, locale-formatted numbers (`42,1`), mixed timezone offsets, and a partially written last line.

**Deliverable: `SHORTCUT_SETUP.md`.** Exact step-by-step build guides for both Shortcuts ("Vagus" and "Vagus Backfill"), listing every action in order with its settings, the text template for one line, the compression/base64 steps, the size check and fallback, and how to put "Vagus" on the Home Screen with an icon. Keep it simple enough to build on an iPhone in about 15 minutes. You can't generate a `.shortcut` file, so the written guide is the deliverable.

Keep the Shortcut fast: one Find Health Samples per type, minimal per-sample work. If a sample type makes the loop slow, document the expected run time (e.g. after not syncing for a week) and suggest a mitigation.

## 3. The algorithm (the core of this project, so make it realistic)

Model it on how Firstbeat/Garmin-style stress scores work: **autonomic arousal at rest, relative to my own baseline, with physical activity excluded.** Put every constant in one `src/algo/config.ts` with a comment explaining it. Document the full method, with formulas and rationale, in `ALGORITHM.md`.

### 3.1 Preprocessing
- Resample the timeline into **5-minute bins**. Never interpolate across gaps longer than 30 min. Gaps (including the morning charging gap) show as gaps in charts.
- Label each bin: `sleep` (from sleep stages), `workout` (inside a workout, plus a **recovery tail** of 10–30 min scaled by workout duration/intensity), `active` (steps or active energy above a threshold in that bin or the previous one), `rest` (awake, low motion), or `unknown` (no data).
- **Stress is only computed for `rest` bins.** Active/workout bins show as gray "Activity", as Garmin does. This is what keeps exercise from counting as stress.
- Reject outlier HR samples (physiologically impossible values, or jumps that look like sensor errors).

### 3.2 Personal baselines (robust, rolling)
- Work in **ln(SDNN)**, since HRV is log-normally distributed.
- Use a rolling **30-day window** with **median and MAD** (scale = 1.4826·MAD), not mean/SD, so one bad day can't wreck the baseline.
- Keep separate baselines for **sleep HRV** (primary anchor) and **awake HRV**. Account for circadian variation in awake HRV and resting HR with time-of-day buckets (e.g. 4 buckets) when there's enough data, and fall back to the global awake baseline otherwise.
- **Expected heart rate at rest:** fit a simple per-user model of rest-bin HR versus time-of-day, plus the small leftover effect of recent activity (steps in the previous 15 min). "Excess HR" = observed − expected. Refit after each import from the last 30 days.
- **Calibration period:** show "Calibrating" until there are at least 5 nights + 3 days of data. After the 60-day backfill this is immediate.

### 3.3 Instantaneous stress (per rest bin)
- `zH` = −(ln SDNN − awake baseline median)/scale, using the nearest HRV sample within ±45 min, decaying its weight with time distance.
- `zR` = excess HR / personal SD of rest-bin HR residuals.
- Combine: `S = wH·zH + wR·zR`. Defaults: `wH = 0.6`, `wR = 0.4` when HRV is present, and HR-only (`wR = 1`) with **lower confidence** otherwise.
- Map to 0–100 with a logistic: `score = 100 / (1 + exp(−k·(S − c)))`, with `k` and `c` chosen so a baseline state (S = 0) lands around **20–25** (Rest) and S ≈ +2 lands around 75. Justify the values in `ALGORITHM.md`.
- Bands: **0–25 Rest, 26–50 Low, 51–75 Medium, 76–100 High.**
- Confidence (0–1) per bin, based on HRV recency, HR sample density and baseline maturity. Draw low-confidence bins visibly fainter.

### 3.4 Daily, weekly and overnight metrics
- **Daily stress score** = confidence-weighted mean of awake rest-bin scores, plus the **% of time in each band** and the peak stress windows.
- **Weekly:** daily averages, band distribution, and comparison to the previous week.
- **Overnight recovery context** (shown separately, *not* mixed into the stress score): nightly HRV vs baseline, overnight resting HR vs baseline, respiratory rate, wrist temperature deviation, sleep duration. Flag a **"possible illness/strain"** pattern when RHR, respiratory rate and temperature are elevated together. Present it as a physiological pattern, not a diagnosis, and treat it as a likely explanation for high stress readings that day.

### 3.5 Algorithm tests (required)
Write unit tests using **synthetic data generators** (also used for a "Demo data" mode in the app):
- A 45-min run with HR 160 → **no** stress spike (gray activity), and normal values after the recovery tail.
- Sitting still with HR +15 above expected and low HRV → Medium/High.
- A baseline day → mostly Rest/Low.
- A night with RHR +8, elevated respiratory rate and temperature → illness flag.
- A 60-min morning charging gap → no scores inside it, and no false spike right after.
- Importing the same data twice (via file and via URL payload) → identical database.
- A gap of 3 hours → no interpolated scores inside it.
- Sparse HRV (2 samples/day) → scores exist and confidence drops accordingly.
- URL payload round-trip: encode as the Shortcut would → decode → same records. Plus a corrupted/truncated payload → a clear error toast and no partial import.

## 4. UI: Apple Health-like

Clean iOS look: system font stack (`-apple-system`), cards with large rounded corners, generous spacing, automatic light/dark mode (`prefers-color-scheme`), safe-area insets, tap targets ≥ 44px, smooth but subtle transitions. Band colors: Rest = blue, Low = yellow-green, Medium = orange, High = red. Activity = gray. These must work in both themes.

Screens (bottom tab bar):
1. **Today:** large latest stress number with band label and confidence, and "last synced X min ago". A **daily timeline chart** (5-min bars colored by band, gray for activity, sleep shaded, gaps visible, tags shown as small markers). Below it: band distribution and the day's peaks. A **date picker** to view past days.
2. **Week:** daily average bars with band colors, band distribution per day, and this week vs last week.
3. **Insights:** plain-English findings computed from my own data, only when the sample size is meaningful (state n and effect size, no p-hacking). Examples: "Stress averaged 14 points higher on days after < 6 h sleep (n = 9 vs 21)", "Exam-tagged days: +22", "Your stress peaks around 14:00–16:00 on weekdays". Each insight is tappable to see the underlying data.
4. **Raw data:** charts of HRV (ln and ms), resting HR, overnight HR, respiratory rate, wrist temperature and sleep duration, each with its **baseline band** (median ± scale) drawn behind the data.
5. **Settings:** file Import (for backfill and the large-sync fallback, with a progress bar and a summary like "Imported 1,204 new records, 3,880 duplicates skipped"), storage-persistence status, Demo data toggle, tag manager, a link to the Shortcut setup guide, **Export backup** (JSON) and **Restore**, and **Delete all data**.

A floating **"+"** on Today to add a tag in 2 taps.

Charts must be readable on a 430-pt-wide phone screen, support tap-to-inspect (show value, band, confidence and time), and stay fast with 60+ days of 5-min bins.

## 5. Tech stack and structure
- **Vite + TypeScript**, a lightweight UI layer (Preact or vanilla with small components, your call), and **uPlot** or Chart.js for charts (pick for performance on mobile, and justify it).
- IndexedDB via `idb`. Compute derived bins incrementally after each import, and cache results.
- A service worker for offline viewing of already-synced data (no install flow needed).
- Algorithm code in `src/algo/` is pure and framework-free, with **Vitest** tests.
- GitHub Pages deploy via GitHub Actions on push to `main`. Get the base path right for a project page.
- `README.md`: what it is, setup steps (build both Shortcuts → run Backfill → import → use the "Vagus" icon from then on), a privacy note, and the algorithm's limitations in plain words.

## 6. Phases
1. Plan + data model + NDJSON parser + URL-payload decoder + dedupe + IndexedDB + tests.
2. Synthetic data generator + full algorithm + algorithm tests + `ALGORITHM.md`.
3. UI: Today and Week screens with charts, demo mode.
4. Insights, Raw data, Settings, tags, backup/restore, continuity banner.
5. Polish, `SHORTCUT_SETUP.md`, README, GitHub Pages deploy.
6. Self-review: run all tests, check the app in a mobile-sized Safari viewport in light and dark mode, and list known limitations.

## 7. Honesty requirements
- Never show a stress number for bins without data. Never imply medical accuracy.
- Show a one-line explainer in the app: "Measures nervous-system arousal at rest relative to your baseline. Caffeine, illness, excitement and heat can raise it too."
- If any part of this spec turns out to be impossible (e.g. a Health type isn't available in Shortcuts, or the URL size limit is lower than expected), say so in `DECISIONS.md` and degrade gracefully instead of faking it.
