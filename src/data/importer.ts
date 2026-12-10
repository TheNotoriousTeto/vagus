import type { ImportSummary, Sample } from '../model/types';
import { getMeta, logImport, putSamples, setMeta, type VagusDB } from './db';
import { dedupeBatch } from './dedupe';
import { describeRejected, parseSyncText, type ParseOptions, type ParseResult } from './parse';
import { decodePayload, parseHash, PayloadError } from './payload';

function span(samples: Sample[]): { firstStart: number | null; lastStart: number | null } {
  if (samples.length === 0) return { firstStart: null, lastStart: null };
  let lo = Infinity;
  let hi = -Infinity;
  for (const s of samples) {
    if (s.s < lo) lo = s.s;
    if (s.s > hi) hi = s.s;
  }
  return { firstStart: lo, lastStart: hi };
}

/** Earliest sample start whose derived results are stale (see the analysis worker). */
export const DIRTY_FROM_KEY = 'dirtyFrom';

async function importParsed(
  db: VagusDB,
  parsed: ParseResult,
  source: ImportSummary['source'],
  now: number,
  onProgress?: (done: number, total: number) => void,
): Promise<ImportSummary> {
  const { unique, duplicates: inBatch } = dedupeBatch(parsed.samples);
  const { added, duplicates } = await putSamples(db, unique, onProgress);
  const summary: ImportSummary = {
    source,
    added,
    duplicates: duplicates + inBatch,
    invalid: parsed.invalid.length + (parsed.truncatedLast ? 1 : 0),
    unknownType: parsed.unknownType,
    ...(parsed.rejectedBlocks.length ? { rejected: parsed.rejectedBlocks.map(describeRejected) } : {}),
    ...span(unique),
    at: now,
  };
  await logImport(db, summary);
  if (added > 0 && summary.firstStart !== null) {
    const prev = await getMeta<number>(db, DIRTY_FROM_KEY);
    await setMeta(db, DIRTY_FROM_KEY, prev === undefined ? summary.firstStart : Math.min(prev, summary.firstStart));
  }
  return summary;
}

/**
 * Import a sync/backfill file (column blocks or NDJSON). Tolerant: a partially
 * written last NDJSON line is skipped, and a column block whose sections differ
 * in length is skipped while the other blocks import. Skipped blocks are listed
 * in `summary.rejected` so the UI can say which Health type is missing.
 */
export async function importNdjsonText(
  db: VagusDB,
  text: string,
  opts: ParseOptions & {
    source?: ImportSummary['source'];
    now?: number;
    onProgress?: (done: number, total: number) => void;
  } = {},
): Promise<ImportSummary> {
  const parsed = parseSyncText(text, opts);
  if (parsed.samples.length === 0 && parsed.unknownType === 0) {
    if (parsed.rejectedBlocks.length) {
      throw new PayloadError(`Nothing was imported. ${parsed.rejectedBlocks.map(describeRejected).join(' ')}`);
    }
    throw new PayloadError('This file has no readable Health records. Is it a Vagus sync or backfill file?');
  }
  return importParsed(db, parsed, opts.source ?? 'file', opts.now ?? Date.now(), opts.onProgress);
}

/**
 * Import a `#d=` payload. Strict: the whole payload is decoded and parsed
 * before anything is written, and any sign of corruption (bad base64, bad
 * archive/CRC, a non-JSON line) rejects the entire payload. Nothing partial is
 * ever written.
 */
export async function importUrlPayload(
  db: VagusDB,
  payload: string,
  opts: ParseOptions & { now?: number } = {},
): Promise<ImportSummary> {
  const text = decodePayload(payload);
  const parsed = parseSyncText(text, opts);
  if (parsed.rejectedBlocks.length) {
    // A link is all-or-nothing: importing the other types would hide the
    // missing one until much later (the Shortcut has already moved on).
    throw new PayloadError(
      `Nothing was imported. ${describeRejected(parsed.rejectedBlocks[0])}. ` +
        'Check that block in the Vagus Shortcut (Shortcut setup guide, Part 1 step 2), then run it again.',
    );
  }
  const bad = parsed.invalid.filter((i) => i.reason === 'not valid JSON');
  if (parsed.truncatedLast) {
    throw new PayloadError(
      'The sync data is incomplete or damaged, so nothing was imported. Run the Vagus Shortcut again.',
      `truncated last line; ${bad.length} other bad lines`,
    );
  }
  if (bad.length > 0) {
    // The archive checksum passed, so transport is fine: the Shortcut's text template produced bad lines.
    throw new PayloadError(
      `Nothing was imported: ${bad.length} line${bad.length === 1 ? '' : 's'} (first: line ${bad[0].line}) aren’t valid JSON. ` +
        'This looks like the old one-line-per-sample Shortcut format. Rebuild the Shortcut with the current setup guide.',
    );
  }
  return importParsed(db, parsed, 'url', opts.now ?? Date.now());
}

export type HashOutcome =
  | { kind: 'none' }
  | { kind: 'file' }
  | { kind: 'imported'; summary: ImportSummary }
  | { kind: 'error'; message: string };

/**
 * Handle `location.hash` on load. The caller must strip the hash afterwards
 * (history.replaceState) in every case, success or error. `stripHash` is
 * passed in so this stays testable outside a browser.
 */
export async function handleIncomingHash(
  db: VagusDB,
  hash: string,
  stripHash: () => void,
  opts: ParseOptions & { now?: number } = {},
): Promise<HashOutcome> {
  const action = parseHash(hash);
  if (action.kind === 'none') return { kind: 'none' };
  stripHash();
  if (action.kind === 'file') return { kind: 'file' };
  try {
    return { kind: 'imported', summary: await importUrlPayload(db, action.payload, opts) };
  } catch (err) {
    const message =
      err instanceof PayloadError ? err.message : 'Sync failed unexpectedly, so nothing was imported.';
    return { kind: 'error', message };
  }
}

/** Toast text for a finished import. */
export function summaryText(s: ImportSummary): string {
  const n = (x: number) => x.toLocaleString('en-US');
  if (s.added === 0) return s.duplicates > 0 ? 'Already up to date.' : 'No new records.';
  const dup = s.duplicates > 0 ? `, ${n(s.duplicates)} duplicates skipped` : '';
  return `Synced ${n(s.added)} new record${s.added === 1 ? '' : 's'}${dup}.`;
}
