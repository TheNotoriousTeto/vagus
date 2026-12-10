import { gzipSync, zipSync, strToU8 } from 'fflate';
import { bytesToBase64Url } from '../src/data/payload';

/**
 * Encode NDJSON exactly as the "Vagus" Shortcut does: Make Archive (gzip) →
 * Base64 Encode (no line breaks) → Replace +→-, /→_, strip "=".
 */
export function encodeLikeShortcut(ndjson: string): string {
  return bytesToBase64Url(gzipSync(strToU8(ndjson), { filename: 'sync.ndjson' }));
}

/** Variant: Shortcut "Make Archive" in ZIP format and plain (non-URL-safe) base64 with padding. */
export function encodeZipStdBase64(ndjson: string): string {
  const zip = zipSync({ 'sync.ndjson': strToU8(ndjson) });
  return Buffer.from(zip).toString('base64');
}

let dbCounter = 0;
export function uniqueDbName(): string {
  return `vagus-test-${Date.now()}-${dbCounter++}`;
}
