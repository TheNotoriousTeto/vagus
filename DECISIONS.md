# Decisions

Choices the spec left open, with the reasoning. Newest phase last.

## Phase 1: data layer

- **Spec file.** The spec lives in `Stress app prompt for Claude Code.md`, not `SPEC.md`. It's used as-is.
- **Stack.** Vite 8 + TypeScript 7 + Vitest 5, `idb` for IndexedDB, `fflate` for decompression (bundled, no runtime requests). DB tests run against `fake-indexeddb`.
- **Timestamps** are stored as UTC epoch ms. The original offset is kept in `o` for reference. The same instant written as `+02:00` and `Z` dedupes to one record. A timestamp with no offset is read in the device's current offset.
- **Dedupe key** = `type|start|end|value(3 dp)|source`. Shortcuts doesn't expose Health sample UUIDs. Source is part of the key because an iPhone and a Watch step sample over the same interval are genuinely different samples. The algorithm handles that double count instead (max per source per bin).
- **Locale numbers.** A single comma with no dot is a decimal separator (`42,1` → 42.1, per the spec's example). Several commas are grouping. When both separators appear, the later one is the decimal. **Exception: step counts** are whole numbers, so `1,204` / `1.204` there means 1204.
- **Partial last line**: skipped and counted as invalid for file imports. For URL payloads it means corruption, so the whole payload is rejected.
- **Payload format.** The Shortcut pipeline is *Make Archive (gzip) → Base64 Encode → Replace `+`→`-`, `/`→`_`, strip `=`*. The decoder also accepts standard base64, padding, whitespace, percent-encoding, zip, tar(.gz), zlib, raw deflate and uncompressed text, so a slightly different Shortcut build still works. Gzip's **CRC32 and length are verified**, because fflate doesn't check them and a truncated stream could otherwise decode to a silent prefix.
- **No partial imports.** A URL payload is fully decoded and parsed before any write, and all writes happen in one IndexedDB transaction. A corrupt or truncated payload returns a user-facing message ("…nothing was imported. Run the Vagus Shortcut again.") and leaves the DB untouched. The hash is stripped in both the success and the error case.
- **Payload size limit: 400,000 encoded characters** (`MAX_URL_PAYLOAD_CHARS`). Safari itself accepts multi-MB URLs, but the weak link is Shortcuts' *Open URLs* action and the iOS URL hand-off, which aren't documented and have been reported to fail somewhere in the low-MB range. 400 K chars ≈ 300 KB of gzip, which covers several days of NDJSON (gzip compresses this ~8–10×), so normal daily syncs fit with a wide margin. Anything larger goes through the `sync.ndjson` + `#file=1` fallback. **To verify on device in phase 5**, and adjust if real limits are lower.
- **IndexedDB schema v1**: `samples` (key `id`; indexes `by_start`, `by_type_start`), `tags`, `meta`, `imports` (log), `cache` (derived results, cleared on every import that adds data). Dedupe against the DB uses one `getAllKeys` over the batch's start-time range, not one `get` per record.
- **Backup format**: `{format:'vagus-backup', version:1, samples, tags, imports}`. Restore merges (dedupes) instead of replacing.

## Phase 2: algorithm

- **Baselines are causal**: day D uses days D−30 … D−1. Including day D would let a stressful day normalise itself and would blunt the illness check.
- **No scores while calibrating.** Below 5 nights + 3 rest days the day shows "Calibrating" instead of guessed numbers (spec §7: never imply accuracy we don't have). Above it, a maturity factor lowers confidence until 14 nights / 10 days.
- **HRV weight decays continuously**: `wH = 0.6 · 0.5^(dist/20 min)` within ±45 min, `wR = 1 − wH`. This matches the spec's 0.6/0.4 with a fresh reading and HR-only without one, with no jump at the 45-min edge.
- **Logistic constants** `k = 1.182, c = 1.071`: S = 0 → 22, S = 2 → 75. The derivation is in ALGORITHM.md.
- **Expected-HR model**: intercept + 2 circadian harmonics + steps-in-previous-15-min, ridge on the harmonics, Huber IRLS, steps coefficient ≥ 0. This is more robust than per-hour buckets when data is sparse, and smooth across bucket edges.
- **Rest-bin HR smoothing (±1 bin).** Added after testing across seeds showed single-sample optical noise could put isolated calm bins in High. Without it, a baseline day's Rest+Low share ranged 76–87% depending on the seed. With it, 85–100%. The cost is that onsets blur by ~5 min.
- **Interpolation never uses a sample taken while moving.** Found in testing: the bin just before a workout was being interpolated toward workout HR and scored 95.
- **Re-wear settling** (ignore HR for 5 min after a ≥ 30-min gap): prevents a false spike after the morning charge.
- **Overnight resting HR** = lowest 30-min rolling mean of asleep HR (Oura-style), rather than Apple's daily RHR, which mixes day and night. Apple's RHR is still stored and baselined for the Raw data screen.
- **Awake HRV fallback**: with < 6 awake readings in 30 days, the awake baseline is derived from the sleep anchor (−0.25 ln, ×1.5 scale). This covers watches that rarely record daytime HRV.
- **Illness flag with missing temperature**: Shortcuts may not expose wrist temperature (spec §7). The flag then needs RHR + respiration both elevated. It never fires on RHR alone.
- **Timezone**: the algorithm takes a `Tz` (fixed offset or `ms → offset`). The app will pass the device timezone, so DST is handled. Synthetic tests run in UTC and UTC+2.
- **Incremental recomputation**: `analyze(samples, {from, to})` summarises only the requested days, provided the samples cover the 30 days before `from`. The app's caching uses this in phase 3.
- **Performance**: 60 days (≈ 42 K samples, 17.5 K bins) analyse in ≈ 0.5 s in Node on this Mac. A phone will be slower. Phase 3 will run it off the main thread or cache per-day results.

## Phase 3: Today, Week, demo mode

- **UI layer: Preact** (~4 KB) with hooks and one context. It's enough for five screens without a framework's weight on a phone.
- **Charts: uPlot** rather than Chart.js. It's canvas-based, ~50 KB, and built for tens of thousands of points: 60 days of 5-min bins is 17 K points. The daily timeline is drawn in a uPlot `draw` hook. That gives per-bar band colours, faded low-confidence bars, sleep shading, gaps and tag markers in one pass, while uPlot handles scales, axes, resizing and HiDPI. The Week screen uses plain HTML bars: only 7 values, and accessible for free.
- **Tap to inspect**: pointer events on the plot area (`touch-action: pan-y`, so vertical scrolling still works), mapped with `posToIdx`. uPlot's own mouse cursor is turned off.
- **Analysis runs in a Web Worker** that reads IndexedDB directly, so the main thread never parses 40 K records. Results are cached in the `cache` store. After an import, only days from the first new sample (minus one day, since that night may change) are recomputed, with 32 days of lookback for the baselines, and then merged. A test checks that the merged result is byte-identical to a full recompute.
- **Demo mode** generates 60 synthetic days ending today (cut at "now") inside the worker. It never touches the user's DB, and a banner says it's demo data.
- **Sync links that arrive in an already-open tab**: Safari can reuse an open Vagus tab, which only changes the hash without a reload. The app listens for `hashchange` and runs the same import. Found during the browser end-to-end check.

## Phase 4: Insights, Raw data, Settings

- **Insights use a fixed list of comparisons**:
  - short sleep (< 6 h)
  - low overnight HRV (≤ −1 robust SD)
  - illness-pattern nights
  - recorded-workout days (≥ 20 min, recovery tail excluded)
  - weekends vs weekdays
  - each tag name vs untagged days
  - the weekday 2-hour peak

  A finding needs minimum n in both groups, |difference| ≥ 5 points and Cohen's d ≥ 0.4. Comparisons with enough data but no effect are listed as "checked, no clear difference" rather than hidden. That way the screen shows what was tested, not only the hits.
- **Raw data baselines** are drawn per day from that day's trailing-30-day baseline (median ± robust SD), so the band shows what the algorithm actually compared against that night.
- **Continuity gap**: stored in meta when a sync link starts after the DB's last sample (or the DB is empty), and cleared when a file import covers the gap.
- **Delete all** asks for confirmation and doesn't touch Apple Health. **Restore** merges with dedupe.
- **Sync size, measured**: 30 h of synthetic data encodes to ~9 KB, so a week without syncing is ≈ 50–60 KB, well under the 400 K-char link limit.

## Sync format v2: column blocks (after the first real-phone test)

- **Problem:** the first Shortcut ran **Repeat with Each** over every sample to write one JSON line each. On a real iPhone, 14 days of heart rate ran for over 25 minutes without finishing.
- **New format:** for each Health type, the Shortcut writes one block:
  - `#type <code>`, then the sections `#s`, `#e`, `#v`, `#src` (and optionally `#u`)
  - under each section, a whole list property of the Find Health Samples result. Shortcuts writes a list into a Text action one item per line.
  - line k of every section is sample k.

  There are no per-sample actions at all. It's also about 35% smaller than NDJSON (5.9 KB vs 9.2 KB for 30 h of synthetic data).
- **Validation:**
  - Every section present in a block must have the same number of lines, or the whole block is rejected. Zipping unequal lists would silently pair the wrong times and values.
  - `#s` is required, and so is `#v` except for mindful. Repeated sections and stray text before the first section also reject the block.
  - Blank lines at a section's edges are dropped, since an empty Health result yields an empty section. Blank lines inside a section are kept, so a missing value becomes one invalid row rather than shifting everything after it.
- **Links are all-or-nothing, files are not.**
  - A `#d=` link with any rejected block imports nothing. Its error names the Health type and the section counts.
  - A file import keeps the good blocks and lists the skipped ones, because a 60-day backfill shouldn't be thrown away over one optional type.
- **The Shortcut stores each result in a named variable `Samples`** before the Text action. Shortcuts' automatic variables point at one specific action, so a duplicated Text block would otherwise still read the first type's results. With the named variable, copying a block only needs the Health type and the `#type` line changed.
- **NDJSON is still accepted** (and can be mixed in, outside blocks), so files from the first Shortcut version still import.
- File names changed to `sync.txt` / `backfill.txt`, because the content is no longer NDJSON. The file picker accepts both.

## Installed web app, clipboard sync, timeline redesign

- **Standalone Home Screen app.** `manifest.webmanifest` (`display: standalone`, start URL and scope `./`), Apple meta tags and a 180×180 `apple-touch-icon`. The icons are PNGs generated by `scripts/make-icons.mjs` with no dependencies (a heart outline with a pulse wave, white on Vagus pink, no transparency because iOS puts black behind it). Status bar style `default` rather than `black-translucent`: translucent gives white status-bar text, unreadable on the light background. Safe areas were already handled through `env(safe-area-inset-*)`.
- **Storage is per container.** The installed app and Safari have separate IndexedDB storage, so the "Add to Home Screen" hint (once, dismissible, only in an iOS browser tab) and the empty-state text point at the installed app and its Import button.
- **Clipboard sync.** The Shortcut copies the same gzip + base64url payload it used to put in `#d=` links. Reasons: Open URLs can't target an installed web app (links open in Safari, whose storage is separate), and the clipboard has no URL length limit, so the `#file=1` size fallback is no longer needed for daily syncs. `#d=` and `#file=1` links still work.
- **"Paste new data" is prominent each time the app opens or returns to the foreground** (`visibilitychange`, `focus`, `pageshow`), and shrinks after a successful paste. It doesn't depend on any earlier action: iOS gives a web app no way to know the Shortcut has just run, and reading the clipboard without a tap would trigger the paste prompt.
- **What counts as Vagus data on the clipboard:** the payload alone or inside a `#d=` link, raw column blocks (`#type …`), or NDJSON. A base64-looking string only counts if it decodes to gzip/zip/zlib bytes or sync text, because ordinary words are valid base64 too. Anything else imports nothing and says "The clipboard doesn't contain Vagus data. Run the Vagus Shortcut first." The import itself has the link's rules: dedupe, all-or-nothing. If `readText()` is denied or missing, a paste box opens instead.
- **Shortcut filters use "Start Date is in the last 3 days"** (10 days for the backfill). "Is between Since and Current Date" returned nothing on a real iPhone. The 3-day overlap costs nothing because Vagus dedupes; `last_sync.txt` is kept only so the Shortcut can say "Run Vagus Backfill first". Continuity detection is unchanged: a paste that starts after the last stored sample still raises the "data missing" banner.
- **An empty `#src` section is allowed.** Apple's Sleep samples often have no source, which made the whole sync fail. Those samples get the source `unknown`. A section with a nonzero but different count is still an error. A block without any `#src` line keeps its old behaviour (no source), so ids of earlier imports don't change.
- **Timeline: kept uPlot.** It already gives the time scale, axes, resizing, HiDPI and pointer mapping; the line, zones, lanes, hatching, "Now" and selection are drawn in one canvas `draw` hook. A different library wouldn't remove that custom drawing (per-band fill, dashed low-confidence runs, lanes), only add weight.
- **Stress line:** monotone cubic through the 5-min bin values (Fritsch–Carlson). It passes through every point and never overshoots, so peaks keep their height; no extra smoothing. The stroke uses a vertical gradient with hard stops at the band edges, so the line's colour always equals its band; the fill under it is per bin in the bin's band colour, lighter where confidence is low.
- **Where the line breaks:** at no-data bins and missing bins, at sleep and at workouts. It bridges at most 2 bins (10 min) of everyday activity between two scored bins: single 5-min step blips otherwise chopped a calm afternoon into slivers. The Activity lane still shows those bins. Future bins (today after now) are not drawn as no-data.
- **Low confidence** (< 0.5): dashed, thinner line and a fainter fill, explained in the legend.
- **Range toggle:** 24 h (default), 12 h and 6 h as aligned windows (00–12, 12–24 / 00–06 …) with ‹ › to step, starting at the window containing now (or the last data of a past day). "Waking" runs from the end of the night's sleep to the start of the evening's, falling back to 07:00 and the end of the day. Each change rebuilds the uPlot instance; with ≤ 288 points that's well under a frame.
- **While calibrating** (or on a day with no scores at all) the chart shows heart rate as a grey line on a bpm grid, labelled "Heart rate (stress starts after calibration)", so it's never blank once data exists.
- **Week** uses the same zones, right-hand band labels and band legend, in HTML (7 bars don't need a canvas).
