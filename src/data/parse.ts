import {
  LABEL_TYPES,
  NUMERIC_TYPES,
  SAMPLE_TYPES,
  type Sample,
  type SampleType,
  type SleepStage,
} from '../model/types';
import { sampleId } from './dedupe';

export interface ParseIssue {
  /** 1-based line number. */
  line: number;
  reason: string;
}

export interface ParseResult {
  samples: Sample[];
  /** Lines that couldn't become a sample (bad JSON, missing/invalid fields). */
  invalid: ParseIssue[];
  /** Lines with a syntactically valid JSON object but an unknown `t`. */
  unknownType: number;
  /** True when the final non-empty line was not valid JSON (partial write). */
  truncatedLast: boolean;
  /** Non-empty lines seen. */
  lines: number;
  /** Column blocks (`#type …`) seen, valid or not. */
  blocks: number;
  /** Column blocks rejected whole (unequal columns, missing #s/#v, …). */
  rejectedBlocks: RejectedBlock[];
}

export interface RejectedBlock {
  /** 1-based line of the block's `#type` line. */
  line: number;
  type: string;
  reason: string;
}

/** Plain names used in messages, matching the Health types in Shortcuts. */
export const TYPE_NAME: Record<string, string> = {
  hrv: 'Heart Rate Variability',
  hr: 'Heart Rate',
  rhr: 'Resting Heart Rate',
  steps: 'Steps',
  energy: 'Active Energy',
  sleep: 'Sleep Analysis',
  resp: 'Respiratory Rate',
  wtemp: 'Wrist Temperature',
  workout: 'Workouts',
  mindful: 'Mindful Minutes',
};

/** Human-readable description of a rejected block, for error messages. */
export function describeRejected(b: RejectedBlock): string {
  return `${TYPE_NAME[b.type] ?? b.type} (#type ${b.type}, line ${b.line}): ${b.reason}`;
}

const TYPE_SET: ReadonlySet<string> = new Set(SAMPLE_TYPES);

/**
 * Parse a number that may be locale-formatted: "42,1", "1.234,5", "1,234.5",
 * "42.1 ms", "\u00a0 60". A single comma with no dot is a decimal separator
 * (see DECISIONS.md: the spec's example is "42,1").
 */
export function parseLocaleNumber(raw: unknown, integerCount = false): number | null {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  if (typeof raw !== 'string') return null;
  let s = raw.replace(/[\s\u00a0\u202f']/g, '');
  // Strip a trailing unit ("42.1ms", "60count/min", "36.4°C").
  const m = s.match(/^[+-]?[\d.,]+(?:[eE][+-]?\d+)?/);
  if (!m) return null;
  s = m[0];
  // Counts (steps) are whole numbers, so "1,204" / "1.204" can only be grouping.
  if (integerCount && /^[+-]?\d{1,3}([.,]\d{3})+$/.test(s)) return Number(s.replace(/[.,]/g, ''));
  const lastDot = s.lastIndexOf('.');
  const lastComma = s.lastIndexOf(',');
  if (lastDot >= 0 && lastComma >= 0) {
    // Both present: the later one is the decimal separator.
    if (lastComma > lastDot) s = s.replace(/\./g, '').replace(',', '.');
    else s = s.replace(/,/g, '');
  } else if (lastComma >= 0) {
    const commas = s.split(',').length - 1;
    // "1,234,567" (several commas) can only be grouping.
    s = commas > 1 ? s.replace(/,/g, '') : s.replace(',', '.');
  } else {
    const dots = s.split('.').length - 1;
    if (dots > 1) s = s.replace(/\./g, ''); // "1.234.567"
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

const DATE_RE =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:[.,](\d{1,9}))?)?\s*(Z|[+-]\d{2}(?::?\d{2})?)?$/;

/**
 * Parse an ISO-8601 timestamp with an optional offset. Returns the UTC instant
 * and the offset (minutes) it was written with. A timestamp without an offset is
 * interpreted with `defaultOffsetMin`.
 */
export function parseTimestamp(
  raw: unknown,
  defaultOffsetMin: number,
): { ms: number; offsetMin: number | undefined } | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    // Epoch seconds or milliseconds.
    return { ms: raw < 1e12 ? raw * 1000 : raw, offsetMin: undefined };
  }
  if (typeof raw !== 'string') return null;
  const m = raw.trim().match(DATE_RE);
  if (!m) return null;
  const [, y, mo, d, h, mi, sec, frac, tz] = m;
  const fracMs = frac ? Math.round(Number(`0.${frac}`) * 1000) : 0;
  const wall = Date.UTC(+y, +mo - 1, +d, +h, +mi, sec ? +sec : 0, fracMs);
  if (!Number.isFinite(wall)) return null;
  let offsetMin: number | undefined;
  if (tz === 'Z') offsetMin = 0;
  else if (tz) {
    const sign = tz[0] === '-' ? -1 : 1;
    const digits = tz.slice(1).replace(':', '');
    const hh = Number(digits.slice(0, 2));
    const mm = digits.length > 2 ? Number(digits.slice(2, 4)) : 0;
    offsetMin = sign * (hh * 60 + mm);
  }
  const off = offsetMin ?? defaultOffsetMin;
  return { ms: wall - off * 60_000, offsetMin };
}

/** Map Shortcuts' sleep labels ("Asleep Core", "In Bed", "asleep (unspecified)") to stages. */
export function normalizeSleepStage(raw: string): SleepStage | null {
  const s = raw.toLowerCase().replace(/[^a-z]/g, '');
  if (s.includes('inbed')) return 'InBed';
  if (s.includes('awake')) return 'Awake';
  if (s.includes('deep')) return 'Deep';
  if (s.includes('rem')) return 'REM';
  if (s.includes('core') || s.includes('light')) return 'Core';
  if (s.includes('asleep') || s.includes('unspecified') || s === 'sleep') return 'Asleep';
  return null;
}

export interface ParseOptions {
  /** Offset for timestamps written without one. Defaults to the device's current offset. */
  defaultOffsetMin?: number;
}

/** Parse one already-JSON-decoded object. Returns a sample, 'unknown', or an error reason. */
function toSample(obj: unknown, defaultOffsetMin: number): Sample | 'unknown' | string {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return 'not an object';
  const o = obj as Record<string, unknown>;
  const t = typeof o.t === 'string' ? o.t.trim().toLowerCase() : '';
  if (!TYPE_SET.has(t)) return 'unknown';
  const type = t as SampleType;

  const start = parseTimestamp(o.s, defaultOffsetMin);
  if (!start) return 'missing or invalid start time';
  const end = o.e === undefined || o.e === null || o.e === '' ? start : parseTimestamp(o.e, defaultOffsetMin);
  if (!end) return 'invalid end time';
  let s = start.ms;
  let e = end.ms;
  if (e < s) [s, e] = [e, s];

  const base: Omit<Sample, 'id'> = { t: type, s, e };
  if (start.offsetMin !== undefined) base.o = start.offsetMin;
  if (typeof o.u === 'string' && o.u) base.u = o.u;
  if (typeof o.src === 'string' && o.src) base.src = o.src.trim();

  if (NUMERIC_TYPES.has(type)) {
    const v = parseLocaleNumber(o.v, type === 'steps');
    if (v === null) return 'missing or invalid value';
    base.v = v;
  } else if (LABEL_TYPES.has(type)) {
    const raw = typeof o.v === 'string' ? o.v : typeof o.str === 'string' ? o.str : '';
    if (type === 'sleep') {
      const stage = normalizeSleepStage(raw);
      if (!stage) return 'unknown sleep stage';
      base.str = stage;
    } else {
      base.str = raw.trim() || 'Other';
    }
  } else if (type === 'mindful') {
    // Interval only; a numeric value (minutes) is kept if present.
    const v = parseLocaleNumber(o.v);
    if (v !== null) base.v = v;
  }
  return { ...base, id: sampleId(base) };
}

/** Column markers inside a `#type` block and how messages call them. */
const COLUMNS: Record<string, { key: string; label: string }> = {
  '#s': { key: 's', label: 'start dates' },
  '#e': { key: 'e', label: 'end dates' },
  '#v': { key: 'v', label: 'values' },
  '#src': { key: 'src', label: 'sources' },
  '#u': { key: 'u', label: 'units' },
};
/** Source given to samples of a block whose #src section is empty. */
export const UNKNOWN_SOURCE = 'unknown';
const TYPE_LINE = /^#type\s+(\S+)\s*$/i;

interface Cell {
  text: string;
  line: number;
}
interface Block {
  type: string;
  line: number;
  cols: Map<string, Cell[]>;
  current: string | null;
  error: string | null;
}

/**
 * Parse what the Shortcut sends. Two formats, also mixed in one text:
 *
 * 1. **Column blocks** (current Shortcut). Per Health type, the Shortcut puts
 *    whole lists (one value per line) under marker lines, no per-sample loop:
 *
 *        #type hr
 *        #s
 *        2026-12-10T08:00:00+01:00
 *        2026-12-10T08:05:00+01:00
 *        #e
 *        …one end date per line…
 *        #v
 *        …one value per line…
 *        #src
 *        …one source per line…
 *
 *    Line k of every column is sample k. `#s` is required, `#v` too except for
 *    mindful; `#e`, `#src`, `#u` are optional. Columns may come in any order.
 *    An empty `#src` section (Apple's Sleep samples often have no source)
 *    gives every sample the source "unknown".
 *    Blank lines at the start/end of a column are dropped (an empty Health
 *    result gives an empty column); blank lines inside are kept so rows stay
 *    aligned. If the columns don't have the same number of lines, the whole
 *    block is rejected: zipping them would pair the wrong values and times.
 *    A block ends at the next `#type`, at `#end`, or at the end of the text.
 *
 * 2. **NDJSON** (first Shortcut version), one JSON object per line, outside
 *    any block. Tolerant: unknown types are skipped, bad lines are reported
 *    (not thrown), a partially written last line is flagged via `truncatedLast`.
 *
 * Other lines starting with `#` outside a block are ignored (comments/headers).
 * Duplicates are kept here and removed by the importer.
 */
export function parseNdjson(text: string, opts: ParseOptions = {}): ParseResult {
  const defaultOffsetMin = opts.defaultOffsetMin ?? -new Date().getTimezoneOffset();
  const result: ParseResult = {
    samples: [],
    invalid: [],
    unknownType: 0,
    truncatedLast: false,
    lines: 0,
    blocks: 0,
    rejectedBlocks: [],
  };
  // Strip a BOM; split on any newline style.
  const rawLines = text.replace(/^﻿/, '').split(/\r\n|\n|\r/);
  let lastNonEmpty = -1;
  for (let i = rawLines.length - 1; i >= 0; i--) {
    if (rawLines[i].trim()) {
      lastNonEmpty = i;
      break;
    }
  }

  const take = (obj: unknown, line: number) => {
    const r = toSample(obj, defaultOffsetMin);
    if (r === 'unknown') result.unknownType++;
    else if (typeof r === 'string') result.invalid.push({ line, reason: r });
    else result.samples.push(r);
  };

  const finish = (b: Block | null) => {
    if (!b) return;
    result.blocks++;
    const reject = (reason: string) => result.rejectedBlocks.push({ line: b.line, type: b.type, reason });
    if (b.error) return reject(b.error);
    for (const [k, cells] of b.cols) {
      let lo = 0;
      let hi = cells.length;
      while (lo < hi && !cells[lo].text.trim()) lo++;
      while (hi > lo && !cells[hi - 1].text.trim()) hi--;
      b.cols.set(k, cells.slice(lo, hi));
    }
    const starts = b.cols.get('s');
    if (!starts) return reject('no #s (start dates) section');
    const n = starts.length;
    if (!TYPE_SET.has(b.type)) {
      result.unknownType += n;
      return;
    }
    if (b.type !== 'mindful' && !b.cols.has('v')) return reject('no #v (values) section');
    // Apple's Sleep samples often report no source, so an empty #src section is
    // fine: those samples get source "unknown". Only a nonzero mismatch is an error.
    const fillSource = n > 0 && b.cols.get('src')?.length === 0;
    if (fillSource) b.cols.delete('src');
    const counts = [...Object.values(COLUMNS)]
      .filter((c) => b.cols.has(c.key))
      .map((c) => ({ ...c, n: b.cols.get(c.key)!.length }));
    if (counts.some((c) => c.n !== n)) {
      return reject(`the sections have different lengths (${counts.map((c) => `${c.n} ${c.label}`).join(', ')})`);
    }
    const get = (key: string, k: number) => b.cols.get(key)?.[k].text.trim();
    for (let k = 0; k < n; k++) {
      const src = fillSource ? UNKNOWN_SOURCE : get('src', k);
      take({ t: b.type, s: get('s', k), e: get('e', k), v: get('v', k), src, u: get('u', k) }, starts[k].line);
    }
  };

  let block: Block | null = null;
  for (let i = 0; i < rawLines.length; i++) {
    const raw = rawLines[i];
    let line = raw.trim();
    const lower = line.toLowerCase();
    if (line) result.lines++;

    const typeMatch = line.match(TYPE_LINE);
    if (typeMatch) {
      finish(block);
      block = { type: typeMatch[1].toLowerCase(), line: i + 1, cols: new Map(), current: null, error: null };
      continue;
    }
    if (lower === '#end') {
      finish(block);
      block = null;
      continue;
    }
    if (block) {
      const col = COLUMNS[lower];
      if (col) {
        if (block.cols.has(col.key)) block.error ??= `two ${lower} sections`;
        else block.cols.set(col.key, []);
        block.current = col.key;
      } else if (block.current) {
        block.cols.get(block.current)!.push({ text: raw, line: i + 1 });
      } else if (line) {
        block.error ??= `text before the first section marker (line ${i + 1})`;
      }
      continue;
    }

    // Outside a block: NDJSON, or an ignorable comment/header line.
    if (!line || line.startsWith('#')) continue;
    // Shortcuts' "Combine Text" sometimes leaves a trailing comma.
    if (line.endsWith(',')) line = line.slice(0, -1);
    let obj: unknown;
    try {
      obj = JSON.parse(line);
    } catch {
      if (i === lastNonEmpty) result.truncatedLast = true;
      else result.invalid.push({ line: i + 1, reason: 'not valid JSON' });
      continue;
    }
    take(obj, i + 1);
  }
  finish(block);
  return result;
}

/** Same parser under a format-neutral name. */
export const parseSyncText = parseNdjson;
