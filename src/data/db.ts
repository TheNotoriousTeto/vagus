import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { ImportSummary, Sample, SampleType, Tag } from '../model/types';

export const DB_NAME = 'vagus';
export const DB_VERSION = 1;

export interface VagusSchema extends DBSchema {
  samples: {
    key: string;
    value: Sample;
    indexes: { by_start: number; by_type_start: [SampleType, number] };
  };
  tags: { key: string; value: Tag; indexes: { by_at: number } };
  /** Key/value settings and bookkeeping (e.g. "lastImport", "demoMode"). */
  meta: { key: string; value: unknown };
  /** Import log, newest last. */
  imports: { key: number; value: ImportSummary };
  /** Derived results (per-day bins etc.), keyed by "<kind>:<day>". Safe to clear. */
  cache: { key: string; value: unknown };
}

export type VagusDB = IDBPDatabase<VagusSchema>;

export function openVagusDB(name = DB_NAME): Promise<VagusDB> {
  return openDB<VagusSchema>(name, DB_VERSION, {
    upgrade(db) {
      const samples = db.createObjectStore('samples', { keyPath: 'id' });
      samples.createIndex('by_start', 's');
      samples.createIndex('by_type_start', ['t', 's']);
      const tags = db.createObjectStore('tags', { keyPath: 'id' });
      tags.createIndex('by_at', 'at');
      db.createObjectStore('meta');
      db.createObjectStore('imports', { autoIncrement: true });
      db.createObjectStore('cache');
    },
  });
}

/**
 * Write samples atomically with dedupe. Either every new sample is written or
 * none is (single readwrite transaction). Existing IDs are detected with one
 * key-range scan over the batch's start-time span instead of one get() per row.
 */
export async function putSamples(
  db: VagusDB,
  samples: Sample[],
  onProgress?: (done: number, total: number) => void,
): Promise<{ added: number; duplicates: number }> {
  if (samples.length === 0) return { added: 0, duplicates: 0 };
  let min = Infinity;
  let max = -Infinity;
  for (const s of samples) {
    if (s.s < min) min = s.s;
    if (s.s > max) max = s.s;
  }
  const tx = db.transaction('samples', 'readwrite');
  const existing = new Set(await tx.store.index('by_start').getAllKeys(IDBKeyRange.bound(min, max)));
  let added = 0;
  let duplicates = 0;
  const writes: Promise<unknown>[] = [];
  for (const s of samples) {
    if (existing.has(s.id)) {
      duplicates++;
      continue;
    }
    existing.add(s.id);
    const p = tx.store.put(s);
    if (onProgress && added % 2000 === 0) {
      const n = added;
      p.then(() => onProgress(n, samples.length));
    }
    writes.push(p);
    added++;
  }
  await Promise.all([...writes, tx.done]);
  return { added, duplicates };
}

export async function getSamples(
  db: VagusDB,
  range: { from?: number; to?: number; types?: SampleType[] } = {},
): Promise<Sample[]> {
  const from = range.from ?? -Infinity;
  const to = range.to ?? Infinity;
  if (range.types && range.types.length) {
    const out: Sample[] = [];
    for (const t of range.types) {
      const lower: [SampleType, number] = [t, Number.isFinite(from) ? from : -Number.MAX_VALUE];
      const upper: [SampleType, number] = [t, Number.isFinite(to) ? to : Number.MAX_VALUE];
      out.push(...(await db.getAllFromIndex('samples', 'by_type_start', IDBKeyRange.bound(lower, upper))));
    }
    return out.sort((a, b) => a.s - b.s);
  }
  if (!Number.isFinite(from) && !Number.isFinite(to)) return db.getAllFromIndex('samples', 'by_start');
  const lo = Number.isFinite(from) ? from : -Number.MAX_VALUE;
  const hi = Number.isFinite(to) ? to : Number.MAX_VALUE;
  return db.getAllFromIndex('samples', 'by_start', IDBKeyRange.bound(lo, hi));
}

export function countSamples(db: VagusDB): Promise<number> {
  return db.count('samples');
}

/** Earliest and latest sample start in the DB, or null when empty. */
export async function sampleSpan(db: VagusDB): Promise<{ first: number; last: number } | null> {
  const tx = db.transaction('samples');
  const idx = tx.store.index('by_start');
  const firstCur = await idx.openCursor(null, 'next');
  if (!firstCur) return null;
  const first = firstCur.value.s;
  const lastCur = await idx.openCursor(null, 'prev');
  return { first, last: lastCur!.value.s };
}

export async function logImport(db: VagusDB, summary: ImportSummary): Promise<void> {
  await db.add('imports', summary);
  await db.put('meta', summary, 'lastImport');
}

export function listImports(db: VagusDB): Promise<ImportSummary[]> {
  return db.getAll('imports');
}

// ---- tags --------------------------------------------------------------

export async function putTag(db: VagusDB, tag: Tag): Promise<void> {
  await db.put('tags', tag);
}
export function listTags(db: VagusDB, from = -Infinity, to = Infinity): Promise<Tag[]> {
  if (!Number.isFinite(from) && !Number.isFinite(to)) return db.getAllFromIndex('tags', 'by_at');
  return db.getAllFromIndex(
    'tags',
    'by_at',
    IDBKeyRange.bound(Number.isFinite(from) ? from : -Number.MAX_VALUE, Number.isFinite(to) ? to : Number.MAX_VALUE),
  );
}
export async function deleteTag(db: VagusDB, id: string): Promise<void> {
  await db.delete('tags', id);
}

// ---- meta / cache ------------------------------------------------------

export function getMeta<T>(db: VagusDB, key: string): Promise<T | undefined> {
  return db.get('meta', key) as Promise<T | undefined>;
}
export async function setMeta(db: VagusDB, key: string, value: unknown): Promise<void> {
  await db.put('meta', value, key);
}
export async function clearCache(db: VagusDB): Promise<void> {
  await db.clear('cache');
}

// ---- backup ------------------------------------------------------------

export interface Backup {
  format: 'vagus-backup';
  version: 1;
  exportedAt: string;
  samples: Sample[];
  tags: Tag[];
  imports: ImportSummary[];
}

export async function exportBackup(db: VagusDB): Promise<Backup> {
  return {
    format: 'vagus-backup',
    version: 1,
    exportedAt: new Date().toISOString(),
    samples: await db.getAll('samples'),
    tags: await db.getAll('tags'),
    imports: await db.getAll('imports'),
  };
}

/** Merge a backup into the DB (dedupe by id). Validates shape first; atomic per store. */
export async function restoreBackup(db: VagusDB, data: unknown): Promise<{ samples: number; tags: number }> {
  const b = data as Partial<Backup>;
  if (!b || b.format !== 'vagus-backup' || !Array.isArray(b.samples) || !Array.isArray(b.tags)) {
    throw new Error('This file is not a Vagus backup.');
  }
  for (const s of b.samples) {
    if (typeof s?.id !== 'string' || typeof s.t !== 'string' || typeof s.s !== 'number' || typeof s.e !== 'number') {
      throw new Error('The backup file is damaged (bad sample record).');
    }
  }
  const { added } = await putSamples(db, b.samples);
  const tx = db.transaction('tags', 'readwrite');
  await Promise.all([...b.tags.map((t) => tx.store.put(t)), tx.done]);
  await clearCache(db);
  return { samples: added, tags: b.tags.length };
}

/** Delete everything: samples, tags, meta, import log, cache. */
export async function deleteAllData(db: VagusDB): Promise<void> {
  const tx = db.transaction(['samples', 'tags', 'meta', 'imports', 'cache'], 'readwrite');
  await Promise.all([
    tx.objectStore('samples').clear(),
    tx.objectStore('tags').clear(),
    tx.objectStore('meta').clear(),
    tx.objectStore('imports').clear(),
    tx.objectStore('cache').clear(),
    tx.done,
  ]);
}
