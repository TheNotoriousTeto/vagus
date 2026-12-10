import { describe, expect, it } from 'vitest';
import { gzipSync, strToU8, zlibSync, deflateSync } from 'fflate';
import {
  base64ToBytes,
  bytesToBase64Url,
  crc32,
  decodePayload,
  parseHash,
  PayloadError,
} from '../src/data/payload';
import { parseNdjson } from '../src/data/parse';
import { encodeLikeShortcut, encodeZipStdBase64 } from './helpers';

const NDJSON = Array.from({ length: 200 }, (_, i) =>
  JSON.stringify({
    t: 'hr',
    s: new Date(Date.UTC(2026, 11, 10, 6, i)).toISOString(),
    e: new Date(Date.UTC(2026, 11, 10, 6, i)).toISOString(),
    v: 60 + (i % 7),
    src: 'Apple Watch',
  }),
).join('\n');

describe('parseHash', () => {
  it('recognises data, file and empty hashes', () => {
    expect(parseHash('')).toEqual({ kind: 'none' });
    expect(parseHash('#')).toEqual({ kind: 'none' });
    expect(parseHash('#d=abc')).toEqual({ kind: 'data', payload: 'abc' });
    expect(parseHash('#x=1&d=abc')).toEqual({ kind: 'data', payload: 'abc' });
    expect(parseHash('#file=1')).toEqual({ kind: 'file' });
    expect(parseHash('#today')).toEqual({ kind: 'none' });
  });
});

describe('base64', () => {
  it('round-trips URL-safe and standard alphabets, with or without padding', () => {
    const bytes = new Uint8Array(Array.from({ length: 1000 }, (_, i) => (i * 37) % 256));
    const url = bytesToBase64Url(bytes);
    expect(url).not.toMatch(/[+/=]/);
    expect(base64ToBytes(url)).toEqual(bytes);
    const std = Buffer.from(bytes).toString('base64');
    expect(base64ToBytes(std)).toEqual(bytes);
    expect(base64ToBytes(encodeURIComponent(std))).toEqual(bytes);
    expect(base64ToBytes(std.replace(/(.{76})/g, '$1\n'))).toEqual(bytes);
  });

  it('rejects invalid characters and impossible lengths', () => {
    expect(() => base64ToBytes('abc$def')).toThrow(PayloadError);
    expect(() => base64ToBytes('abcde')).toThrow(PayloadError);
  });
});

describe('decodePayload', () => {
  it('round-trips the Shortcut encoding (gzip + base64url) to the same records', () => {
    const payload = encodeLikeShortcut(NDJSON);
    const text = decodePayload(payload);
    expect(text).toBe(NDJSON);
    const a = parseNdjson(NDJSON, { defaultOffsetMin: 0 }).samples;
    const b = parseNdjson(text, { defaultOffsetMin: 0 }).samples;
    expect(b).toEqual(a);
    expect(b).toHaveLength(200);
  });

  it('accepts zip + standard base64, zlib, raw deflate, and plain text', () => {
    expect(decodePayload(encodeZipStdBase64(NDJSON))).toBe(NDJSON);
    expect(decodePayload(bytesToBase64Url(zlibSync(strToU8(NDJSON))))).toBe(NDJSON);
    expect(decodePayload(bytesToBase64Url(deflateSync(strToU8(NDJSON))))).toBe(NDJSON);
    expect(decodePayload(bytesToBase64Url(strToU8(NDJSON)))).toBe(NDJSON);
  });

  it('accepts tar.gz (Shortcuts "Make Archive" .tar.gz)', () => {
    const data = strToU8(NDJSON);
    const header = new Uint8Array(512);
    header.set(strToU8('sync.ndjson'), 0);
    header.set(strToU8(data.length.toString(8).padStart(11, '0') + '\0'), 124);
    header[156] = 0x30;
    header.set(strToU8('ustar\0'), 257);
    const body = new Uint8Array(Math.ceil(data.length / 512) * 512);
    body.set(data);
    const tar = new Uint8Array(512 + body.length + 1024);
    tar.set(header, 0);
    tar.set(body, 512);
    expect(decodePayload(bytesToBase64Url(gzipSync(tar)))).toBe(NDJSON);
  });

  it('rejects a truncated payload with a clear message', () => {
    const payload = encodeLikeShortcut(NDJSON);
    for (const cut of [8, Math.floor(payload.length / 2), payload.length - 6]) {
      let err: unknown;
      try {
        decodePayload(payload.slice(0, cut));
      } catch (e) {
        err = e;
      }
      expect(err, `cut at ${cut}`).toBeInstanceOf(PayloadError);
      expect((err as Error).message).toMatch(/nothing was imported|damaged|incomplete/);
    }
  });

  it('rejects a corrupted payload (bit flip caught by the gzip CRC)', () => {
    const payload = encodeLikeShortcut(NDJSON);
    const bytes = base64ToBytes(payload);
    bytes[Math.floor(bytes.length / 2)] ^= 0x01;
    expect(() => decodePayload(bytesToBase64Url(bytes))).toThrow(PayloadError);
  });

  it('rejects an empty payload', () => {
    expect(() => decodePayload('')).toThrow(PayloadError);
  });
});

describe('crc32', () => {
  it('matches the standard check value', () => {
    expect(crc32(strToU8('123456789'))).toBe(0xcbf43926);
  });
});
