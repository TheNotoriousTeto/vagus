import { describe, expect, it } from 'vitest';
import { normalizeSleepStage, parseLocaleNumber, parseNdjson, parseTimestamp } from '../src/data/parse';
import { dedupeBatch } from '../src/data/dedupe';

const OPTS = { defaultOffsetMin: 120 };

describe('parseLocaleNumber', () => {
  it.each([
    [42.1, 42.1],
    ['42.1', 42.1],
    ['42,1', 42.1],
    ['1.234,5', 1234.5],
    ['1,234.5', 1234.5],
    ['1,234,567', 1234567],
    ['42.1 ms', 42.1],
    [' 60', 60],
    ['-0,35', -0.35],
    ['abc', null],
    [null, null],
    [Number.NaN, null],
  ])('%s → %s', (raw, expected) => {
    expect(parseLocaleNumber(raw)).toBe(expected);
  });

  it('treats a 3-digit group as thousands for step counts', () => {
    expect(parseLocaleNumber('1,204', true)).toBe(1204);
    expect(parseLocaleNumber('1.204', true)).toBe(1204);
    expect(parseLocaleNumber('1,204')).toBe(1.204);
  });
});

describe('parseTimestamp', () => {
  it('handles offsets, Z, no seconds, fractional seconds and a missing offset', () => {
    const a = parseTimestamp('2026-12-10T08:14:03+02:00', 0)!;
    const b = parseTimestamp('2026-12-10T06:14:03Z', 0)!;
    const c = parseTimestamp('2026-12-10T01:14:03-05:00', 0)!;
    expect(a.ms).toBe(b.ms);
    expect(c.ms).toBe(b.ms);
    expect(a.offsetMin).toBe(120);
    expect(parseTimestamp('2026-12-10T08:14+0200', 0)!.ms).toBe(Date.UTC(2026, 11, 10, 6, 14));
    expect(parseTimestamp('2026-12-10 08:14:03.250+02', 0)!.ms).toBe(Date.UTC(2026, 11, 10, 6, 14, 3, 250));
    const noTz = parseTimestamp('2026-12-10T08:14:03', 120)!;
    expect(noTz.ms).toBe(b.ms);
    expect(noTz.offsetMin).toBeUndefined();
    expect(parseTimestamp('10 Dec 2026', 0)).toBeNull();
  });
});

describe('normalizeSleepStage', () => {
  it.each([
    ['In Bed', 'InBed'],
    ['Asleep Core', 'Core'],
    ['Core', 'Core'],
    ['Deep', 'Deep'],
    ['REM', 'REM'],
    ['Awake', 'Awake'],
    ['Asleep (Unspecified)', 'Asleep'],
    ['Asleep', 'Asleep'],
    ['banana', null],
  ])('%s → %s', (raw, expected) => {
    expect(normalizeSleepStage(raw)).toBe(expected);
  });
});

describe('parseNdjson', () => {
  const good = [
    '{"t":"hrv","s":"2026-12-10T08:14:03+02:00","e":"2026-12-10T08:15:05+02:00","v":42.1,"u":"ms","src":"Apple Watch"}',
    '{"t":"hr","s":"2026-12-10T08:20:00+02:00","e":"2026-12-10T08:20:00+02:00","v":"61","u":"count/min","src":"Apple Watch"}',
    '{"t":"sleep","s":"2026-12-10T01:00:00+02:00","e":"2026-12-10T01:30:00+02:00","v":"Asleep Deep","src":"Apple Watch"}',
    '{"t":"workout","s":"2026-12-10T18:00:00+02:00","e":"2026-12-10T18:45:00+02:00","v":"Running"}',
    '{"t":"mindful","s":"2026-12-10T19:00:00+02:00","e":"2026-12-10T19:05:00+02:00"}',
  ];

  it('parses every supported shape', () => {
    const r = parseNdjson(good.join('\n'), OPTS);
    expect(r.invalid).toEqual([]);
    expect(r.samples).toHaveLength(5);
    const [hrv, hr, sleep, workout, mindful] = r.samples;
    expect(hrv).toMatchObject({ t: 'hrv', v: 42.1, u: 'ms', src: 'Apple Watch', o: 120 });
    expect(hrv.e - hrv.s).toBe(62_000);
    expect(hr.v).toBe(61);
    expect(sleep.str).toBe('Deep');
    expect(workout.str).toBe('Running');
    expect(mindful.v).toBeUndefined();
  });

  it('tolerates unknown types, missing fields, locale numbers, CRLF, BOM and a truncated last line', () => {
    const text =
      '﻿' +
      [
        '{"t":"bloodGlucose","s":"2026-12-10T08:00:00Z","v":5.1}',
        '{"t":"hrv","s":"2026-12-10T08:00:00Z","v":"42,1"}', // no e → e = s
        '{"t":"hr","v":60}', // no s → invalid
        '{"t":"hr","s":"2026-12-10T08:00:00Z"}', // no v → invalid
        'garbage',
        '',
        '{"t":"HR","s":"2026-12-10T08:05:00Z","v":61},', // uppercase type, trailing comma
        '{"t":"hr","s":"2026-12-10T08:10:00Z","v":6', // partial write
      ].join('\r\n');
    const r = parseNdjson(text, OPTS);
    expect(r.unknownType).toBe(1);
    expect(r.truncatedLast).toBe(true);
    expect(r.invalid.map((i) => i.line)).toEqual([3, 4, 5]);
    expect(r.samples.map((s) => [s.t, s.v])).toEqual([
      ['hrv', 42.1],
      ['hr', 61],
    ]);
    expect(r.samples[0].e).toBe(r.samples[0].s);
  });

  it('gives the same id to the same instant written with different offsets', () => {
    const r = parseNdjson(
      [
        '{"t":"hr","s":"2026-12-10T08:00:00+02:00","e":"2026-12-10T08:00:00+02:00","v":60,"src":"Apple Watch"}',
        '{"t":"hr","s":"2026-12-10T06:00:00Z","e":"2026-12-10T06:00:00Z","v":60.0,"src":"Apple Watch"}',
        '{"t":"hr","s":"2026-12-10T08:00:00+02:00","e":"2026-12-10T08:00:00+02:00","v":60,"src":"Apple Watch"}',
        '{"t":"hr","s":"2026-12-10T08:00:00+02:00","e":"2026-12-10T08:00:00+02:00","v":60,"src":"iPhone"}',
      ].join('\n'),
      OPTS,
    );
    expect(r.samples).toHaveLength(4);
    const { unique, duplicates } = dedupeBatch(r.samples);
    expect(unique).toHaveLength(2);
    expect(duplicates).toBe(2);
  });

  it('swaps a reversed interval instead of rejecting it', () => {
    const r = parseNdjson('{"t":"steps","s":"2026-12-10T08:10:00Z","e":"2026-12-10T08:00:00Z","v":"1,204"}', OPTS);
    expect(r.samples[0].e - r.samples[0].s).toBe(600_000);
    expect(r.samples[0].v).toBe(1204);
  });
});
