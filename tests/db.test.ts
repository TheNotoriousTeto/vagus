import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import {
  countSamples,
  deleteAllData,
  exportBackup,
  getSamples,
  listImports,
  listTags,
  openVagusDB,
  putTag,
  restoreBackup,
  sampleSpan,
  type VagusDB,
} from '../src/data/db';
import { handleIncomingHash, importNdjsonText, importUrlPayload, summaryText } from '../src/data/importer';
import { PayloadError } from '../src/data/payload';
import { encodeLikeShortcut, uniqueDbName } from './helpers';

const opened: VagusDB[] = [];
async function freshDb(): Promise<VagusDB> {
  const db = await openVagusDB(uniqueDbName());
  opened.push(db);
  return db;
}
afterEach(() => {
  while (opened.length) opened.pop()!.close();
});

function line(t: string, minute: number, v: number | string, extra: Record<string, unknown> = {}): string {
  const s = new Date(Date.UTC(2026, 11, 10, 6, minute)).toISOString();
  return JSON.stringify({ t, s, e: s, v, src: 'Apple Watch', ...extra });
}

const NDJSON = [
  ...Array.from({ length: 50 }, (_, i) => line('hr', i * 3, 60 + (i % 5))),
  ...Array.from({ length: 5 }, (_, i) => line('hrv', i * 30, 40 + i)),
  line('sleep', 0, 'Core', { e: new Date(Date.UTC(2026, 11, 10, 6, 30)).toISOString() }),
  line('hr', 0, 60), // duplicate of the first line
].join('\n');
const OPTS = { defaultOffsetMin: 0, now: 1 };

async function dumpSamples(db: VagusDB) {
  return (await db.getAll('samples')).sort((a, b) => a.id.localeCompare(b.id));
}

describe('IndexedDB import + dedupe', () => {
  it('imports a file, skipping in-batch duplicates', async () => {
    const db = await freshDb();
    const r = await importNdjsonText(db, NDJSON, OPTS);
    expect(r).toMatchObject({ added: 56, duplicates: 1, invalid: 0, source: 'file' });
    expect(await countSamples(db)).toBe(56);
    expect(summaryText(r)).toBe('Synced 56 new records, 1 duplicates skipped.');
  });

  it('importing the same data twice (file then URL payload) gives an identical database', async () => {
    const viaFile = await freshDb();
    const viaUrl = await freshDb();
    const both = await freshDb();

    await importNdjsonText(viaFile, NDJSON, OPTS);
    await importUrlPayload(viaUrl, encodeLikeShortcut(NDJSON), OPTS);
    await importNdjsonText(both, NDJSON, OPTS);
    const second = await importUrlPayload(both, encodeLikeShortcut(NDJSON), OPTS);

    expect(second.added).toBe(0);
    expect(second.duplicates).toBe(57);
    expect(summaryText(second)).toBe('Already up to date.');
    const a = await dumpSamples(viaFile);
    expect(await dumpSamples(viaUrl)).toEqual(a);
    expect(await dumpSamples(both)).toEqual(a);
  });

  it('overlapping syncs (last_sync − 3 h) only add the new tail', async () => {
    const db = await freshDb();
    const lines = NDJSON.split('\n');
    await importUrlPayload(db, encodeLikeShortcut(lines.slice(0, 40).join('\n')), OPTS);
    const r = await importUrlPayload(db, encodeLikeShortcut(lines.slice(30).join('\n')), OPTS);
    expect(r.duplicates).toBe(11); // 10 overlapping lines + the trailing duplicate
    expect(await countSamples(db)).toBe(56);
  });

  it('a corrupted or truncated URL payload writes nothing and returns a clear error', async () => {
    const db = await freshDb();
    const payload = encodeLikeShortcut(NDJSON);
    let stripped = 0;
    const outcome = await handleIncomingHash(db, `#d=${payload.slice(0, -10)}`, () => stripped++, OPTS);
    expect(outcome.kind).toBe('error');
    expect(outcome.kind === 'error' && outcome.message).toMatch(/nothing was imported/);
    expect(stripped).toBe(1);
    expect(await countSamples(db)).toBe(0);
    expect(await listImports(db)).toEqual([]);
  });

  it('rejects a payload that decodes but contains a broken JSON line (no partial import)', async () => {
    const db = await freshDb();
    const broken = NDJSON.replace(line('hrv', 30, 41), '{"t":"hrv","s":');
    await expect(importUrlPayload(db, encodeLikeShortcut(broken), OPTS)).rejects.toBeInstanceOf(PayloadError);
    expect(await countSamples(db)).toBe(0);
  });

  it('a file with a partial last line still imports the complete lines', async () => {
    const db = await freshDb();
    const r = await importNdjsonText(db, NDJSON + '\n{"t":"hr","s":"2026-12', OPTS);
    expect(r.added).toBe(56);
    expect(r.invalid).toBe(1);
  });

  it('handleIncomingHash: success, #file=1 and no hash', async () => {
    const db = await freshDb();
    let stripped = 0;
    const strip = () => stripped++;
    expect(await handleIncomingHash(db, '', strip, OPTS)).toEqual({ kind: 'none' });
    expect(stripped).toBe(0);
    expect(await handleIncomingHash(db, '#file=1', strip, OPTS)).toEqual({ kind: 'file' });
    const ok = await handleIncomingHash(db, `#d=${encodeLikeShortcut(NDJSON)}`, strip, OPTS);
    expect(ok.kind).toBe('imported');
    expect(stripped).toBe(2);
    expect(await countSamples(db)).toBe(56);
  });

  it('queries by time range and type, and reports the span', async () => {
    const db = await freshDb();
    await importNdjsonText(db, NDJSON, OPTS);
    const hrv = await getSamples(db, { types: ['hrv'] });
    expect(hrv).toHaveLength(5);
    const from = Date.UTC(2026, 11, 10, 6, 30);
    const to = Date.UTC(2026, 11, 10, 6, 60);
    const window = await getSamples(db, { from, to });
    expect(window.every((s) => s.s >= from && s.s <= to)).toBe(true);
    expect(window.filter((s) => s.t === 'hr')).toHaveLength(11);
    expect(await sampleSpan(db)).toEqual({ first: Date.UTC(2026, 11, 10, 6, 0), last: Date.UTC(2026, 11, 10, 6, 147) });
  });

  it('backup → delete all → restore round-trips samples and tags', async () => {
    const db = await freshDb();
    await importNdjsonText(db, NDJSON, OPTS);
    await putTag(db, { id: 't1', name: 'exam', at: Date.UTC(2026, 11, 10, 9) });
    const backup = JSON.parse(JSON.stringify(await exportBackup(db)));
    const before = await dumpSamples(db);
    await deleteAllData(db);
    expect(await countSamples(db)).toBe(0);
    const r = await restoreBackup(db, backup);
    expect(r).toEqual({ samples: 56, tags: 1 });
    expect(await dumpSamples(db)).toEqual(before);
    expect(await listTags(db)).toHaveLength(1);
    await expect(restoreBackup(db, { hello: 1 })).rejects.toThrow(/not a Vagus backup/);
  });
});
