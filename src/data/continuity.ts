/**
 * Data continuity (spec 0.1). The Shortcut only sends samples since its own
 * `last_sync` (minus 3 h of overlap). If Safari evicted the database, or the
 * DB and `last_sync` drifted apart, the incoming payload starts after a hole.
 * Health still has the history, so the fix is always "run Vagus Backfill".
 */

/** Recorded hole in the data. `from` = last sample we had (null = DB was empty), `to` = payload start. */
export interface ContinuityGap {
  from: number | null;
  to: number;
  detectedAt: number;
}

export const CONTINUITY_KEY = 'continuityGap';

/** Allowed slack between the DB's last sample and the payload's first (the payload overlaps by 3 h). */
const SLACK_MS = 30 * 60_000;

/**
 * Check a URL payload against what the DB held before it was imported.
 * Returns a gap or null.
 */
export function detectGap(
  dbSpanBefore: { first: number; last: number } | null,
  payloadFirstStart: number | null,
  now: number,
): ContinuityGap | null {
  if (payloadFirstStart === null) return null;
  if (!dbSpanBefore) return { from: null, to: payloadFirstStart, detectedAt: now };
  if (dbSpanBefore.last < payloadFirstStart - SLACK_MS) {
    return { from: dbSpanBefore.last, to: payloadFirstStart, detectedAt: now };
  }
  return null;
}

/** Does a file import (backfill) fill the recorded gap? */
export function fillsGap(gap: ContinuityGap, firstStart: number | null, lastStart: number | null): boolean {
  if (firstStart === null || lastStart === null) return false;
  const needFrom = gap.from ?? gap.to - 24 * 3600_000;
  return firstStart <= needFrom + 3 * 3600_000 && lastStart >= gap.to - 3 * 3600_000;
}

/** Banner text. */
export function gapMessage(gap: ContinuityGap, fmt: (ms: number) => string): { title: string; body: string } {
  const title = gap.from === null ? `Data missing before ${fmt(gap.to)}` : `Data missing since ${fmt(gap.from)}`;
  const body =
    (gap.from === null
      ? 'Vagus’s storage was empty when this sync arrived. Safari can clear a site’s data if it isn’t opened for a while. '
      : 'The Shortcut only sends data since its last run, and Vagus doesn’t have the time in between. ') +
    'Your history is safe in Apple Health: run the “Vagus Backfill” Shortcut, then open Settings → Import file and pick backfill.ndjson.';
  return { title, body };
}
