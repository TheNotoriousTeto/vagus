/// <reference lib="webworker" />
/**
 * Runs the algorithm and large file imports off the main thread.
 *
 * Caching: the last full Analysis is stored in the `cache` store with a token
 * (sample count + algorithm version). Imports record the earliest new sample
 * in meta `dirtyFrom`; the next analysis then recomputes only the days from
 * that point (loading 32 extra days of samples for the rolling baselines) and
 * merges them with the cached days before it.
 */
import { analyze } from '../algo/pipeline';
import { mergeAnalysis } from '../algo/merge';
import { addDays, dayKey, dayStart, deviceTz } from '../algo/time';
import type { Analysis } from '../algo/types';
import { countSamples, getMeta, getSamples, openVagusDB, setMeta, type VagusDB } from '../data/db';
import { DIRTY_FROM_KEY, importNdjsonText } from '../data/importer';
import { PayloadError } from '../data/payload';
import { demoScenario } from '../synthetic/generator';
import type { WorkerRequest, WorkerResponse } from './protocol';

/** Bump when the algorithm changes so stale caches are discarded. */
const ALGO_VERSION = 3;
const CACHE_KEY = 'analysis';

interface CacheEntry {
  version: number;
  count: number;
  analysis: Analysis;
}

const ctx = self as unknown as DedicatedWorkerGlobalScope;
let dbPromise: Promise<VagusDB> | null = null;
const db = () => (dbPromise ??= openVagusDB());
let demoCache: { day: string; analysis: Analysis } | null = null;

function post(msg: WorkerResponse) {
  ctx.postMessage(msg);
}

async function runAnalysis(id: number, demo: boolean) {
  const t0 = performance.now();
  const tz = deviceTz;
  if (demo) {
    const today = dayKey(tz, Date.now());
    if (!demoCache || demoCache.day !== today) {
      const now = Date.now();
      const samples = demoScenario(today, -new Date().getTimezoneOffset()).filter((s) => s.s <= now);
      demoCache = { day: today, analysis: analyze(samples, { tz }) };
    }
    post({ id, type: 'analysis', analysis: demoCache.analysis, ms: performance.now() - t0, source: 'demo' });
    return;
  }

  const d = await db();
  const count = await countSamples(d);
  const cached = (await d.get('cache', CACHE_KEY)) as CacheEntry | undefined;
  const dirtyFrom = await getMeta<number>(d, DIRTY_FROM_KEY);
  const valid = cached && cached.version === ALGO_VERSION;

  if (valid && cached.count === count && dirtyFrom === undefined) {
    post({ id, type: 'analysis', analysis: cached.analysis, ms: performance.now() - t0, source: 'cache' });
    return;
  }

  let analysis: Analysis;
  let source: 'incremental' | 'full';
  const lastCachedDay = valid ? cached.analysis.days.at(-1)?.day : undefined;
  if (valid && dirtyFrom !== undefined && lastCachedDay) {
    // Recompute from the day before the first new sample (its night may change).
    let fromDay = addDays(dayKey(tz, dirtyFrom), -1);
    if (fromDay > lastCachedDay) fromDay = lastCachedDay;
    const fromMs = dayStart(tz, fromDay);
    const samples = await getSamples(d, { from: dayStart(tz, addDays(fromDay, -32)) });
    const fresh = analyze(samples, { tz, from: fromDay });
    analysis = mergeAnalysis(cached.analysis, fresh, fromDay, fromMs);
    source = 'incremental';
  } else {
    analysis = analyze(await getSamples(d), { tz });
    source = 'full';
  }
  await d.put('cache', { version: ALGO_VERSION, count, analysis } satisfies CacheEntry, CACHE_KEY);
  await d.delete('meta', DIRTY_FROM_KEY);
  post({ id, type: 'analysis', analysis, ms: performance.now() - t0, source });
}

async function runImport(id: number, file: Blob) {
  post({ id, type: 'progress', phase: 'reading', fraction: 0 });
  const text = await file.text();
  post({ id, type: 'progress', phase: 'parsing', fraction: 0 });
  const d = await db();
  const summary = await importNdjsonText(d, text, {
    source: 'file',
    onProgress: (done, total) => post({ id, type: 'progress', phase: 'writing', fraction: total ? done / total : 1 }),
  });
  await setMeta(d, 'lastFileImport', summary.at);
  post({ id, type: 'imported', summary });
}

ctx.onmessage = async (e: MessageEvent<WorkerRequest>) => {
  const msg = e.data;
  try {
    if (msg.type === 'analyze') await runAnalysis(msg.id, msg.demo);
    else if (msg.type === 'importFile') await runImport(msg.id, msg.file);
  } catch (err) {
    const message =
      err instanceof PayloadError ? err.message : `Something went wrong: ${err instanceof Error ? err.message : String(err)}`;
    post({ id: msg.id, type: 'error', message });
  }
};
