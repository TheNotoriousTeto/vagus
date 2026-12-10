import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { openVagusDB, type VagusDB } from '../src/data/db';
import { importNdjsonText, importUrlPayload } from '../src/data/importer';
import { parseSyncText } from '../src/data/parse';
import { PayloadError } from '../src/data/payload';
import { generateScenario, toColumns, toNdjson } from '../src/synthetic/generator';
import { encodeLikeShortcut, uniqueDbName } from './helpers';

const OPTS = { defaultOffsetMin: 0, now: 1 };
const ids = (text: string) => parseSyncText(text, OPTS).samples.map((s) => s.id).sort();

const opened: VagusDB[] = [];
async function freshDb(): Promise<VagusDB> {
  const db = await openVagusDB(uniqueDbName());
  opened.push(db);
  return db;
}
afterEach(() => {
  while (opened.length) opened.pop()!.close();
});

const HR_BLOCK = [
  '#type hr',
  '#s',
  '2026-12-10T08:00:00+01:00',
  '2026-12-10T08:05:00+01:00',
  '2026-12-10T08:10:00+01:00',
  '#e',
  '2026-12-10T08:00:00+01:00',
  '2026-12-10T08:05:00+01:00',
  '2026-12-10T08:10:00+01:00',
  '#v',
  '61',
  '72 count/min',
  '58,5',
  '#src',
  'Apple Watch',
  'Apple Watch',
  'iPhone',
];

describe('column-block format', () => {
  it('gives exactly the same records as NDJSON for 14 days of every type', () => {
    const samples = generateScenario({ startDay: '2026-11-20', days: 14, seed: 7, tzOffsetMin: 60 });
    const types = new Set(samples.map((s) => s.t));
    expect(types.size).toBeGreaterThanOrEqual(8);
    const nd = toNdjson(samples, 60);
    const cols = toColumns(samples, 60);
    expect(ids(cols)).toEqual(ids(nd));
    expect(ids(toColumns(samples, 60, { decimalComma: true }))).toEqual(ids(nd));
    const r = parseSyncText(cols, OPTS);
    expect(r.invalid).toEqual([]);
    expect(r.rejectedBlocks).toEqual([]);
    expect(r.blocks).toBe(types.size);
    // No JSON keys and quotes per sample: the text is smaller.
    expect(cols.length).toBeLessThan(nd.length * 0.75);
  });

  it('zips columns into records, with locale numbers, units and sources', () => {
    const r = parseSyncText(HR_BLOCK.join('\n'), OPTS);
    expect(r.rejectedBlocks).toEqual([]);
    expect(r.samples.map((s) => [s.v, s.src])).toEqual([
      [61, 'Apple Watch'],
      [72, 'Apple Watch'],
      [58.5, 'iPhone'],
    ]);
    expect(r.samples[0].s).toBe(Date.UTC(2026, 11, 10, 7, 0));
    expect(r.samples[0].o).toBe(60);
  });

  it('accepts columns in any order, optional #e/#src, CRLF, label and interval types', () => {
    const text = [
      '#type sleep',
      '#v',
      'Asleep Core',
      'In Bed',
      '#s',
      '2026-12-10T01:00:00Z',
      '2026-12-10T00:30:00Z',
      '#e',
      '2026-12-10T02:00:00Z',
      '2026-12-10T07:00:00Z',
      '#type workout',
      '#s',
      '2026-12-10T17:00:00Z',
      '#e',
      '2026-12-10T17:40:00Z',
      '#v',
      'Running',
      '#type mindful',
      '#s',
      '2026-12-10T12:00:00Z',
      '#e',
      '2026-12-10T12:05:00Z',
      '#type steps',
      '#s',
      '2026-12-10T09:00:00Z',
      '#v',
      '1,204',
    ].join('\r\n');
    const r = parseSyncText(text, OPTS);
    expect(r.rejectedBlocks).toEqual([]);
    expect(r.invalid).toEqual([]);
    const by = Object.fromEntries(r.samples.map((s) => [`${s.t}:${s.str ?? s.v ?? ''}`, s]));
    expect(Object.keys(by).sort()).toEqual(['mindful:', 'sleep:Core', 'sleep:InBed', 'steps:1204', 'workout:Running']);
    expect(by['workout:Running'].e - by['workout:Running'].s).toBe(40 * 60_000);
    expect(by['steps:1204'].e).toBe(by['steps:1204'].s); // no #e: end = start
  });

  it('rejects a block whose sections differ in length, and keeps the other blocks', () => {
    const bad = [...HR_BLOCK];
    bad.splice(bad.indexOf('#src') - 1, 1); // drop the last value
    const hrv = ['#type hrv', '#s', '2026-12-10T03:00:00Z', '#v', '45'];
    const r = parseSyncText([...hrv, ...bad].join('\n'), OPTS);
    expect(r.samples.map((s) => s.t)).toEqual(['hrv']);
    expect(r.rejectedBlocks).toHaveLength(1);
    expect(r.rejectedBlocks[0]).toMatchObject({ type: 'hr', line: 6 });
    expect(r.rejectedBlocks[0].reason).toContain('3 start dates, 3 end dates, 2 values, 3 sources');
  });

  it.each([
    ['no #s', ['#type hr', '#v', '60'], 'no #s'],
    ['no #v', ['#type hr', '#s', '2026-12-10T03:00:00Z'], 'no #v'],
    ['a repeated marker', ['#type hr', '#s', '2026-12-10T03:00:00Z', '#v', '60', '#s', '2026-12-10T03:00:00Z'], 'two #s'],
    ['text before the first marker', ['#type hr', 'oops', '#s', '2026-12-10T03:00:00Z', '#v', '60'], 'before the first'],
  ])('rejects a block with %s', (_name, lines, reason) => {
    const r = parseSyncText(lines.join('\n'), OPTS);
    expect(r.samples).toEqual([]);
    expect(r.rejectedBlocks[0].reason).toContain(reason);
  });

  it('keeps rows aligned around a blank value inside a column', () => {
    const text = ['#type hr', '#s', '2026-12-10T03:00:00Z', '2026-12-10T03:05:00Z', '2026-12-10T03:10:00Z', '#v', '60', '', '62'];
    const r = parseSyncText(text.join('\n'), OPTS);
    expect(r.rejectedBlocks).toEqual([]);
    expect(r.samples.map((s) => [new Date(s.s).getUTCMinutes(), s.v])).toEqual([
      [0, 60],
      [10, 62],
    ]);
    expect(r.invalid).toEqual([{ line: 4, reason: 'missing or invalid value' }]);
  });

  it('treats an empty Health result (empty columns) as no data, not an error', () => {
    const r = parseSyncText(['#type resp', '#s', '', '#e', '', '#v', '', '#src', '', ...HR_BLOCK].join('\n'), OPTS);
    expect(r.rejectedBlocks).toEqual([]);
    expect(r.samples).toHaveLength(3);
    expect(r.blocks).toBe(2);
  });

  it('counts an unknown type as unknown, and reads NDJSON lines before a block or after #end', () => {
    const nd = '{"t":"hrv","s":"2026-12-10T03:00:00Z","v":44}';
    const text = [nd, '#type vo2max', '#s', '2026-12-10T03:00:00Z', '#v', '40', '#end', '{"t":"rhr","s":"2026-12-10T00:00:00Z","v":"52"}'];
    const r = parseSyncText(text.join('\n'), OPTS);
    expect(r.unknownType).toBe(1);
    expect(r.samples.map((s) => s.t).sort()).toEqual(['hrv', 'rhr']);
  });
});

describe('importing the column format', () => {
  it('imports through a link exactly like NDJSON', async () => {
    const samples = generateScenario({ startDay: '2026-12-08', days: 2, seed: 3, tzOffsetMin: 0 });
    const a = await freshDb();
    const b = await freshDb();
    const ra = await importUrlPayload(a, encodeLikeShortcut(toColumns(samples)), OPTS);
    const rb = await importUrlPayload(b, encodeLikeShortcut(toNdjson(samples)), OPTS);
    expect(ra.added).toBe(rb.added);
    expect((await a.getAllKeys('samples')).sort()).toEqual((await b.getAllKeys('samples')).sort());
  });

  it('rejects a whole link if any block is bad, writing nothing', async () => {
    const db = await freshDb();
    const bad = [...HR_BLOCK.slice(0, -1), '#type hrv', '#s', '2026-12-10T03:00:00Z', '#v', '45'].join('\n');
    const err = await importUrlPayload(db, encodeLikeShortcut(bad), OPTS).catch((e) => e);
    expect(err).toBeInstanceOf(PayloadError);
    expect(err.message).toContain('Heart Rate');
    expect(err.message).toContain('2 sources');
    expect(await db.count('samples')).toBe(0);
  });

  it('imports the good blocks of a file and reports the skipped one', async () => {
    const db = await freshDb();
    const bad = [...HR_BLOCK.slice(0, -1), '#type hrv', '#s', '2026-12-10T03:00:00Z', '#v', '45'].join('\n');
    const r = await importNdjsonText(db, bad, OPTS);
    expect(r.added).toBe(1);
    expect(r.rejected).toHaveLength(1);
    expect(r.rejected![0]).toMatch(/^Heart Rate \(#type hr, line 1\)/);
  });

  it('explains a file where every block was rejected', async () => {
    const db = await freshDb();
    await expect(importNdjsonText(db, '#type hr\n#v\n60', OPTS)).rejects.toThrow(/Nothing was imported\. Heart Rate.*no #s/);
  });
});
