// Shared data model. Pure types only: imported by src/data, src/algo and the UI.

/** Sample types exported by the Shortcut (spec section 2). */
export const SAMPLE_TYPES = [
  'hrv',
  'hr',
  'rhr',
  'steps',
  'energy',
  'sleep',
  'resp',
  'wtemp',
  'workout',
  'mindful',
] as const;
export type SampleType = (typeof SAMPLE_TYPES)[number];

/** Types whose payload is a number in `v`. */
export const NUMERIC_TYPES: ReadonlySet<SampleType> = new Set([
  'hrv',
  'hr',
  'rhr',
  'steps',
  'energy',
  'resp',
  'wtemp',
]);

/** Types whose payload is a label in `str`. */
export const LABEL_TYPES: ReadonlySet<SampleType> = new Set(['sleep', 'workout']);

/** Normalized sleep stages. */
export type SleepStage = 'InBed' | 'Asleep' | 'Core' | 'Deep' | 'REM' | 'Awake';

/**
 * One stored Health sample. Times are epoch milliseconds (UTC instants), so the
 * same instant written with different timezone offsets dedupes to one record.
 */
export interface Sample {
  /** Dedupe key, see src/data/dedupe.ts. Primary key in IndexedDB. */
  id: string;
  t: SampleType;
  /** Start, epoch ms. */
  s: number;
  /** End, epoch ms (equal to s for instantaneous samples). */
  e: number;
  /** Numeric value for NUMERIC_TYPES. */
  v?: number;
  /** Label for sleep stage / workout type. */
  str?: string;
  /** Unit as exported (informational). */
  u?: string;
  /** Source device/app name (informational, also part of the dedupe key). */
  src?: string;
  /** UTC offset in minutes as written in the source timestamp, if any. */
  o?: number;
}

/** A user tag (spec section 1). Not an input to the stress score. */
export interface Tag {
  id: string;
  name: string;
  /** Epoch ms. */
  at: number;
  /** Optional duration in minutes. */
  durationMin?: number;
}

export const DEFAULT_TAG_NAMES = [
  'caffeine',
  'alcohol',
  'exam',
  'sick',
  'workout',
  'late meal',
] as const;

/** Result of one import, shown to the user as a toast/summary. */
export interface ImportSummary {
  source: 'url' | 'clipboard' | 'file' | 'demo' | 'restore';
  /** New records written. */
  added: number;
  /** Records already present (in the DB or earlier in the same batch). */
  duplicates: number;
  /** Lines that couldn't be used (bad JSON, missing time, bad value). */
  invalid: number;
  /** Lines with a type we don't know (ignored, not an error). */
  unknownType: number;
  /** Column blocks rejected whole, as readable messages (file imports only; a link with one is rejected). */
  rejected?: string[];
  /** Earliest / latest sample start in this batch (epoch ms), null if empty. */
  firstStart: number | null;
  lastStart: number | null;
  /** Epoch ms when the import ran. */
  at: number;
}
