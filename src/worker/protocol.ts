import type { Analysis } from '../algo/types';
import type { ImportSummary } from '../model/types';

export type WorkerRequest =
  | { id: number; type: 'analyze'; demo: boolean }
  | { id: number; type: 'importFile'; file: Blob };

export type WorkerResponse =
  | { id: number; type: 'analysis'; analysis: Analysis; ms: number; source: 'cache' | 'incremental' | 'full' | 'demo' }
  | { id: number; type: 'progress'; phase: 'reading' | 'parsing' | 'writing'; fraction: number }
  | { id: number; type: 'imported'; summary: ImportSummary }
  | { id: number; type: 'error'; message: string };
