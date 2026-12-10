import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { openVagusDB, type VagusDB } from '../src/data/db';
import { classifyClipboard, importClipboardText, NOT_VAGUS_DATA } from '../src/data/importer';
import { parseSyncText, UNKNOWN_SOURCE } from '../src/data/parse';
import { PayloadError } from '../src/data/payload';
import { generateScenario, toColumns } from '../src/synthetic/generator';
import { encodeLikeShortcut, encodeZipStdBase64, uniqueDbName } from './helpers';

const OPTS = { defaultOffsetMin: 0, now: 1 };
const opened: VagusDB[] = [];
async function freshDb(): Promise<VagusDB> {
  const db = await openVagusDB(uniqueDbName());
  opened.push(db);
  return db;
}
afterEach(() => {
  while (opened.length) opened.pop()!.close();
});

const BLOCKS = [
  '#type hr',
  '#s',
  '2026-12-10T08:00:00Z',
  '2026-12-10T08:05:00Z',
  '#e',
  '2026-12-10T08:00:00Z',
  '2026-12-10T08:05:00Z',
  '#v',
  '61',
  '64',
  '#src',
  'Apple Watch',
  'Apple Watch',
].join('\n');

describe('classifyClipboard', () => {
  it('recognises the Shortcut payload, a #d= link, raw blocks and NDJSON', () => {
    const payload = encodeLikeShortcut(BLOCKS);
    expect(classifyClipboard(payload)).toEqual({ kind: 'payload', payload });
    expect(classifyClipboard(`  ${payload}\n`)).toEqual({ kind: 'payload', payload });
    expect(classifyClipboard(`https://x.github.io/vagus/#d=${payload}`)).toEqual({ kind: 'payload', payload });
    expect(classifyClipboard(encodeZipStdBase64(BLOCKS)).kind).toBe('payload');
    expect(classifyClipboard(BLOCKS).kind).toBe('text');
    expect(classifyClipboard('{"t":"hr","s":"2026-12-10T08:00:00Z","v":60}').kind).toBe('text');
  });

  it('rejects unrelated text, links and an empty clipboard', () => {
    for (const t of ['', '   ', null, undefined, 'hello', 'https://example.com/page', 'Meeting at 3pm tomorrow', 'abcdefghijklmnopqrstuvwxyz', 'SGVsbG8gd29ybGQsIHRoaXMgaXMgbm90IGRhdGE']) {
      expect(classifyClipboard(t)).toEqual({ kind: 'none' });
    }
  });
});

describe('importClipboardText', () => {
  it('imports a base64 payload, then dedupes a second paste', async () => {
    const db = await freshDb();
    const r = await importClipboardText(db, encodeLikeShortcut(BLOCKS), OPTS);
    expect(r.source).toBe('clipboard');
    expect(r.added).toBe(2);
    const again = await importClipboardText(db, encodeLikeShortcut(BLOCKS), OPTS);
    expect(again.added).toBe(0);
    expect(again.duplicates).toBe(2);
  });

  it('imports raw column-block text', async () => {
    const db = await freshDb();
    const samples = generateScenario({ startDay: '2026-12-08', days: 1, seed: 5, tzOffsetMin: 0 });
    const r = await importClipboardText(db, toColumns(samples), OPTS);
    expect(r.added).toBeGreaterThan(100);
    expect(await db.count('samples')).toBe(r.added);
  });

  it('imports nothing from unrelated text and says what to do', async () => {
    const db = await freshDb();
    for (const t of ['https://example.com', 'hello there', '# just a comment']) {
      const err = await importClipboardText(db, t, OPTS).catch((e) => e);
      expect(err).toBeInstanceOf(PayloadError);
      expect(err.message).toBe(NOT_VAGUS_DATA);
    }
    expect(await db.count('samples')).toBe(0);
  });

  it('imports nothing from an empty clipboard', async () => {
    const db = await freshDb();
    await expect(importClipboardText(db, '', OPTS)).rejects.toThrow(NOT_VAGUS_DATA);
    await expect(importClipboardText(db, null, OPTS)).rejects.toThrow(NOT_VAGUS_DATA);
    expect(await db.count('samples')).toBe(0);
  });

  it('is all-or-nothing: a bad block or a truncated payload writes nothing', async () => {
    const db = await freshDb();
    const bad = `${BLOCKS}\n#type hrv\n#s\n2026-12-10T03:00:00Z\n2026-12-10T04:00:00Z\n#v\n45`;
    await expect(importClipboardText(db, bad, OPTS)).rejects.toThrow(/Nothing was imported/);
    const payload = encodeLikeShortcut(BLOCKS);
    await expect(importClipboardText(db, payload.slice(0, -6), OPTS)).rejects.toThrow(/incomplete or damaged/);
    expect(await db.count('samples')).toBe(0);
  });
});

describe('optional #src per block', () => {
  const SLEEP = [
    '#type sleep',
    '#s',
    '2026-12-10T00:00:00Z',
    '2026-12-10T01:30:00Z',
    '#e',
    '2026-12-10T01:30:00Z',
    '2026-12-10T03:00:00Z',
    '#v',
    'Core',
    'Deep',
    '#src',
    '',
  ].join('\n');

  it('gives samples of a block with 0 sources the source "unknown"', () => {
    const r = parseSyncText(SLEEP, OPTS);
    expect(r.rejectedBlocks).toEqual([]);
    expect(r.samples).toHaveLength(2);
    expect(r.samples.map((s) => s.src)).toEqual([UNKNOWN_SOURCE, UNKNOWN_SOURCE]);
  });

  it('still rejects a nonzero mismatch in counts', () => {
    const r = parseSyncText(SLEEP.replace('#src\n', '#src\nApple Watch\n'), OPTS);
    expect(r.rejectedBlocks).toHaveLength(1);
    expect(r.rejectedBlocks[0].reason).toContain('1 sources');
  });

  it('does not reject the whole sync over a Sleep block without sources', async () => {
    const db = await freshDb();
    const r = await importClipboardText(db, encodeLikeShortcut(`${BLOCKS}\n${SLEEP}`), OPTS);
    expect(r.added).toBe(4);
  });
});
