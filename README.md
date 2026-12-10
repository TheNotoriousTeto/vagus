# Vagus

A personal stress tracker for iPhone + Apple Watch, built as a static web app. It estimates nervous-system arousal at rest relative to **your own** baseline, from Apple Health data (HRV, heart rate, sleep, activity) that two iOS Shortcuts deliver.

- **Today**: a 0–100 score with confidence, a stress timeline (line over band zones, with sleep and activity lanes, 24 h / 12 h / 6 h / waking hours), time in each band, peaks, last night's recovery context, and tags (caffeine, exam, …).
- **Week**: daily averages, band distribution and the change from the previous week.
- **Insights**: a fixed set of comparisons from your data (short sleep, low HRV nights, workouts, weekends, each tag). Shown only when both groups have enough days and the difference is meaningful.
- **Raw data**: the inputs (overnight HRV, resting HR, respiratory rate, wrist temperature, sleep) against your baseline band.

It is **not a medical device**. The score measures arousal, not "bad stress": caffeine, illness, excitement and heat raise it too. How it works is in [ALGORITHM.md](ALGORITHM.md).

## Privacy

- No server, no account, no analytics, no third-party requests. GitHub Pages only serves the code.
- Health data lives in the installed web app's IndexedDB on your phone. It reaches the app through the iPhone's clipboard (Paste new data) or a file you pick. Older `#d=` sync links still work; the data sits in the part of the link after `#`, which browsers never send to a server.
- This repository contains code only. `.gitignore` excludes data files; the test fixtures are synthetic.
- Backups (Settings › Export backup) contain your health data. Keep them private.

## Setup

1. **Fork or push this repo to GitHub as `vagus`** (another name works: the deploy uses the repo name as the base path).
2. **Enable Pages**: repo Settings › Pages › Source: **GitHub Actions**. Each push to `main` runs the tests, builds and deploys to `https://<you>.github.io/vagus/`.
3. **On the iPhone**: open the site in Safari and tap **Share › Add to Home Screen** (it runs as a standalone app with its own storage). Build the two Shortcuts in [SHORTCUT_SETUP.md](SHORTCUT_SETUP.md) (also inside the app: Settings › Shortcut setup guide), run **Vagus Backfill** once and tap **Import** in the app. After that: run **Vagus** (or tap **Sync** in the app), then **Paste new data**.

To look around first: Settings › Demo data shows 60 synthetic days.

## Development

```bash
npm install
npm run dev        # http://localhost:5173/vagus/
npm test           # Vitest: parsing, payloads, storage, algorithm, insights
npm run typecheck
npm run build      # dist/
```

Stack: Vite + TypeScript, Preact, uPlot, idb, fflate. Analysis runs in a Web Worker. Design choices are recorded in [DECISIONS.md](DECISIONS.md).

## Known limitations

- **Apple records HRV only a few times a day** (more during sleep). Between readings the score relies mostly on heart rate, and confidence drops. Breathe sessions in the Mindfulness app add readings.
- **Sync is manual**: the data is only as fresh as the last Vagus Shortcut run and paste. A web app can't read Health in the background.
- **iOS may clear a web app's storage** after weeks without a visit. The app detects the gap and asks for a backfill. Apple Health keeps the history.
- **Shortcut speed**: the Shortcuts hand Vagus whole lists per Health type (no per-sample loop), but the 10-day backfill still waits on Health's own search.
- **Workouts** need the Find Workouts action, which not every iOS version offers. Without it, exercise is still detected from steps and energy.
- The score is calibrated against your own history (needs about 5 nights and 3 days). It can't be compared between people.
- Tested on synthetic data and a desktop browser at phone size, not yet against a real Health export on a real iPhone.
