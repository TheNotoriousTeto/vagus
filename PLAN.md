# Vagus build plan

The spec is `Stress app prompt for Claude Code.md`. This is the short plan it asks for. Choices that weren't obvious are in `DECISIONS.md`.

## Architecture

```
iOS Shortcut ──#d=<gzip+base64url NDJSON>──▶ Safari page (static, GitHub Pages)
                                              │
                    src/data   parse → dedupe → IndexedDB (idb)
                    src/algo   pure functions: bins → labels → baselines → stress → daily/weekly/nightly
                    src/synthetic  seeded generators (tests + demo mode)
                    src/ui     (phase 3+) Preact + uPlot
```

- `src/model/types.ts`: shared record types (no framework imports).
- `src/data/`: NDJSON parser, URL payload decoder, record IDs and dedupe, IndexedDB schema and import.
- `src/algo/`: the stress algorithm. Pure and deterministic. Every constant is in `config.ts`.
- `src/synthetic/`: deterministic scenario generator (seeded PRNG).
- `tests/`: Vitest, with `fake-indexeddb` for the DB tests.

## Phases

1. **Data layer.** Data model, NDJSON parser (tolerant), URL payload decoder (gzip/zip/tar/zlib/deflate/plain, base64 and base64url), dedupe, IndexedDB schema plus atomic import, and tests.
2. **Algorithm.** Synthetic generator, preprocessing (5-min bins, labels, outliers), robust rolling baselines, expected-HR model, per-bin stress plus confidence, daily/weekly/overnight metrics, illness flag, the required tests, and `ALGORITHM.md`.
3. **UI.** Today and Week screens, uPlot charts, demo mode.
4. **More UI.** Insights, Raw data, Settings, tags, backup/restore, continuity banner.
5. **Ship.** Polish, `SHORTCUT_SETUP.md`, README, GitHub Pages workflow.
6. **Self-review.** All tests, mobile Safari check in light and dark mode, known limitations.

Tests run at the end of each phase (`npm test`).

## Status (2026-12-10)

All six phases are done. Phase 6 review results:

- 86 tests pass (7 files). `tsc` is clean. The production build is 56 KB gzip for the app plus 29 KB for the worker.
- End-to-end on synthetic data in the browser:
  - a sync link into an empty DB showed the "data missing" banner
  - the 60-day backfill import (36,496 records) took 1.3 s, with progress, and cleared the banner
  - a repeated link said "Already up to date"
  - a truncated link was rejected with nothing imported
  - tagging takes two taps
- All screens were checked at 390×844 and 430×932, in light and dark mode: no horizontal overflow, no console errors.
- Production build: the service worker caches the app shell for offline viewing, and there are zero third-party requests.
- Not verified: real iOS Safari, real Shortcuts and a real Health export. Known limitations are listed in README.md.
