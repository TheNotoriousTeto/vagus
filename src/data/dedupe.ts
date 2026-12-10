import type { Sample } from '../model/types';

/** Round to 3 decimals so 42.1 and 42.1000000001 share a key. */
function valueKey(s: Pick<Sample, 'v' | 'str'>): string {
  if (typeof s.v === 'number') return String(Math.round(s.v * 1000) / 1000);
  if (s.str) return s.str.toLowerCase();
  return '';
}

/**
 * Deterministic dedupe key. Health samples exported through Shortcuts carry no
 * UUID, so identity is (type, start instant, end instant, value, source).
 * Start/end are UTC instants, so mixed timezone offsets don't create duplicates.
 */
export function sampleId(s: Omit<Sample, 'id'>): string {
  return `${s.t}|${s.s}|${s.e}|${valueKey(s)}|${s.src ?? ''}`;
}

/** Remove duplicates within one batch, keeping the first occurrence. */
export function dedupeBatch(samples: Sample[]): { unique: Sample[]; duplicates: number } {
  const seen = new Set<string>();
  const unique: Sample[] = [];
  for (const s of samples) {
    if (seen.has(s.id)) continue;
    seen.add(s.id);
    unique.push(s);
  }
  return { unique, duplicates: samples.length - unique.length };
}
