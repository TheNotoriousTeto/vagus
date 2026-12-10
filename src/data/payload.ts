import { decompressSync, unzipSync } from 'fflate';

/**
 * Payload decoding for `#d=<payload>` links opened by the "Vagus" Shortcut.
 *
 * The Shortcut does: NDJSON text → Make Archive (gzip) → Base64 Encode →
 * Replace Text (+ → -, / → _, strip =). We accept a superset so a slightly
 * different Shortcut build still works: standard or URL-safe base64, with or
 * without padding, whitespace or percent-encoding; gzip, zip, tar(.gz), zlib or
 * raw deflate; or uncompressed NDJSON.
 */

/** A user-facing decoding failure. `message` is safe to show in a toast. */
export class PayloadError extends Error {
  constructor(
    message: string,
    readonly detail?: string,
  ) {
    super(message);
    this.name = 'PayloadError';
  }
}

export type HashAction =
  | { kind: 'data'; payload: string }
  | { kind: 'file' }
  | { kind: 'none' };

/** Interpret `location.hash`. */
export function parseHash(hash: string): HashAction {
  const h = hash.replace(/^#/, '');
  if (!h) return { kind: 'none' };
  const params = new Map<string, string>();
  for (const part of h.split('&')) {
    const eq = part.indexOf('=');
    if (eq < 0) params.set(part, '');
    else params.set(part.slice(0, eq), part.slice(eq + 1));
  }
  const d = params.get('d');
  if (d !== undefined && d !== '') return { kind: 'data', payload: d };
  if (params.get('file') === '1') return { kind: 'file' };
  return { kind: 'none' };
}

const B64_RE = /^[A-Za-z0-9+/]*={0,2}$/;

/** Decode standard or URL-safe base64 into bytes. */
export function base64ToBytes(input: string): Uint8Array {
  let s = input;
  if (s.includes('%')) {
    try {
      s = decodeURIComponent(s);
    } catch {
      throw new PayloadError('The sync link is damaged (bad URL encoding). Run the Vagus Shortcut again.');
    }
  }
  s = s.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
  s = s.replace(/=+$/, '');
  if (s.length % 4 === 1 || !B64_RE.test(s)) {
    throw new PayloadError('The sync link is damaged (not valid base64). Run the Vagus Shortcut again.');
  }
  s += '='.repeat((4 - (s.length % 4)) % 4);
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Encode bytes as URL-safe base64 without padding (what the Shortcut produces). */
export function bytesToBase64Url(bytes: Uint8Array): string {
  let bin = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function isGzip(b: Uint8Array): boolean {
  return b.length > 2 && b[0] === 0x1f && b[1] === 0x8b;
}
function isZip(b: Uint8Array): boolean {
  return b.length > 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;
}
function isTar(b: Uint8Array): boolean {
  // POSIX "ustar" magic at offset 257.
  return (
    b.length >= 512 &&
    b[257] === 0x75 && b[258] === 0x73 && b[259] === 0x74 && b[260] === 0x61 && b[261] === 0x72
  );
}
function looksLikeText(b: Uint8Array): boolean {
  // NDJSON starts with "{" (optionally after BOM / whitespace).
  for (let i = 0; i < Math.min(b.length, 8); i++) {
    const c = b[i];
    if (c === 0x7b) return true;
    if (c === 0x20 || c === 0x0a || c === 0x0d || c === 0x09 || c === 0xef || c === 0xbb || c === 0xbf) continue;
    return false;
  }
  return false;
}

/** Concatenate the regular files in a tar archive (NDJSON is one file, but be lenient). */
function untar(b: Uint8Array): Uint8Array {
  const parts: Uint8Array[] = [];
  let off = 0;
  while (off + 512 <= b.length) {
    const header = b.subarray(off, off + 512);
    if (header.every((x) => x === 0)) break;
    const sizeStr = new TextDecoder().decode(header.subarray(124, 136)).replace(/\0.*$/, '').trim();
    const size = parseInt(sizeStr, 8);
    if (!Number.isFinite(size) || size < 0) throw new PayloadError('The sync archive is damaged.');
    const type = header[156];
    const name = new TextDecoder().decode(header.subarray(0, 100)).replace(/\0.*$/, '');
    const dataStart = off + 512;
    if (dataStart + size > b.length) throw new PayloadError('The sync archive is incomplete.');
    // Regular file ('0' or NUL); skip macOS AppleDouble "._" files.
    if ((type === 0x30 || type === 0) && !name.split('/').pop()!.startsWith('._')) {
      parts.push(b.subarray(dataStart, dataStart + size));
    }
    off = dataStart + Math.ceil(size / 512) * 512;
  }
  return concat(parts);
}

function concat(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/** Turn archive/compressed bytes into the NDJSON bytes inside. */
export function decompressPayload(bytes: Uint8Array): Uint8Array {
  if (bytes.length === 0) throw new PayloadError('The sync link is empty.');
  try {
    if (looksLikeText(bytes)) return bytes;
    if (isZip(bytes)) {
      const files = unzipSync(bytes);
      const names = Object.keys(files)
        .filter((n) => !n.startsWith('__MACOSX/') && !n.split('/').pop()!.startsWith('._') && !n.endsWith('/'))
        .sort();
      if (names.length === 0) throw new PayloadError('The sync archive has no data file.');
      return concat(names.map((n) => files[n]));
    }
    if (isGzip(bytes)) {
      const inner = decompressGzipStrict(bytes);
      return isTar(inner) ? untar(inner) : inner;
    }
    if (isTar(bytes)) return untar(bytes);
    // zlib or raw deflate.
    const out = decompressSync(bytes);
    if (out.length === 0) throw new Error('empty');
    return out;
  } catch (err) {
    if (err instanceof PayloadError) throw err;
    throw new PayloadError(
      'The sync data is incomplete or damaged, so nothing was imported. Run the Vagus Shortcut again.',
      String(err),
    );
  }
}

/**
 * Gunzip and verify the trailer (CRC32 + length). fflate doesn't verify the
 * CRC, and a truncated stream can otherwise decode to a silent prefix.
 */
function decompressGzipStrict(bytes: Uint8Array): Uint8Array {
  if (bytes.length < 18) throw new Error('gzip too short');
  const out = decompressSync(bytes);
  const n = bytes.length;
  const crc = (bytes[n - 8] | (bytes[n - 7] << 8) | (bytes[n - 6] << 16) | (bytes[n - 5] << 24)) >>> 0;
  const isize = (bytes[n - 4] | (bytes[n - 3] << 8) | (bytes[n - 2] << 16) | (bytes[n - 1] << 24)) >>> 0;
  if (isize !== out.length >>> 0) throw new Error('gzip length mismatch');
  if (crc32(out) !== crc) throw new Error('gzip CRC mismatch');
  return out;
}

let CRC_TABLE: Uint32Array | null = null;
export function crc32(data: Uint8Array): number {
  if (!CRC_TABLE) {
    CRC_TABLE = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      CRC_TABLE[i] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** Full decode: `#d=` value → NDJSON text. Throws PayloadError. */
export function decodePayload(payload: string): string {
  const bytes = decompressPayload(base64ToBytes(payload));
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new PayloadError('The sync data is damaged (not valid text). Run the Vagus Shortcut again.');
  }
}

/**
 * Largest `#d=` payload (encoded characters) the Shortcut should put in a URL.
 * Above this it writes sync.ndjson and opens `#file=1`. See DECISIONS.md.
 */
export const MAX_URL_PAYLOAD_CHARS = 400_000;
