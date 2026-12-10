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

/**
 * Parse NDJSON from the Shortcut. Tolerant: unknown types are skipped, bad lines
 * are reported (not thrown), duplicate lines are kept here and removed by the
 * importer, a partially written last line is flagged via `truncatedLast`.
 */
export function parseNdjson(text: string, opts: ParseOptions = {}): ParseResult {
  const defaultOffsetMin = opts.defaultOffsetMin ?? -new Date().getTimezoneOffset();
  const result: ParseResult = { samples: [], invalid: [], unknownType: 0, truncatedLast: false, lines: 0 };
  // Strip a BOM; split on any newline style.
  const rawLines = text.replace(/^﻿/, '').split(/\r\n|\n|\r/);
  let lastNonEmpty = -1;
  for (let i = rawLines.length - 1; i >= 0; i--) {
    if (rawLines[i].trim()) {
      lastNonEmpty = i;
      break;
    }
  }
  for (let i = 0; i < rawLines.length; i++) {
    let line = rawLines[i].trim();
    if (!line) continue;
    result.lines++;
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
    const r = toSample(obj, defaultOffsetMin);
    if (r === 'unknown') result.unknownType++;
    else if (typeof r === 'string') result.invalid.push({ line: i + 1, reason: r });
    else result.samples.push(r);
  }
  return result;
}
