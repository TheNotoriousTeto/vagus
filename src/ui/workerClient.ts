import type { Analysis } from '../algo/types';
import type { ImportSummary } from '../model/types';
import type { WorkerRequest, WorkerResponse } from '../worker/protocol';

type Pending = {
  resolve: (v: WorkerResponse) => void;
  onProgress?: (phase: string, fraction: number) => void;
};

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, Pending>();

function getWorker(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL('../worker/analysis.worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (e: MessageEvent<WorkerResponse>) => {
    const msg = e.data;
    const p = pending.get(msg.id);
    if (!p) return;
    if (msg.type === 'progress') {
      p.onProgress?.(msg.phase, msg.fraction);
      return;
    }
    pending.delete(msg.id);
    p.resolve(msg);
  };
  return worker;
}

type NoId<T> = T extends unknown ? Omit<T, 'id'> : never;

function send(req: NoId<WorkerRequest>, onProgress?: Pending['onProgress']): Promise<WorkerResponse> {
  const id = nextId++;
  return new Promise((resolve) => {
    pending.set(id, { resolve, onProgress });
    getWorker().postMessage({ ...req, id } as WorkerRequest);
  });
}

export async function requestAnalysis(demo: boolean): Promise<Analysis> {
  const r = await send({ type: 'analyze', demo });
  if (r.type === 'analysis') return r.analysis;
  throw new Error(r.type === 'error' ? r.message : 'Unexpected worker reply');
}

export async function importFileInWorker(
  file: Blob,
  onProgress: (phase: string, fraction: number) => void,
): Promise<ImportSummary> {
  const r = await send({ type: 'importFile', file }, onProgress);
  if (r.type === 'imported') return r.summary;
  throw new Error(r.type === 'error' ? r.message : 'Unexpected worker reply');
}
