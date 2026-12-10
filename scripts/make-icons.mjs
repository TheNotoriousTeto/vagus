// Generates the Home Screen / manifest icons in public/icons/ with no dependencies:
// a heart outline with a pulse wave through it, white on Vagus pink, rasterised
// with anti-aliasing (distance to the stroke) and written as PNG via zlib.
// Run: node scripts/make-icons.mjs
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';

const BG = [255, 45, 85];
const FG = [255, 255, 255];

/** Glyph in a 100×100 design box: heart outline + pulse wave. */
function glyph() {
  const heart = [];
  for (let i = 0; i <= 240; i++) {
    const t = (i / 240) * Math.PI * 2;
    const x = 16 * Math.sin(t) ** 3;
    const y = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t);
    heart.push([50 + x * 2.35, 47 - y * 2.35]);
  }
  const wave = [
    [8, 50],
    [30, 50],
    [37, 38],
    [46, 66],
    [55, 30],
    [63, 58],
    [69, 50],
    [92, 50],
  ];
  return [heart, wave];
}

function distToSeg(px, py, [ax, ay], [bx, by]) {
  const dx = bx - ax;
  const dy = by - ay;
  const l2 = dx * dx + dy * dy;
  let t = l2 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  const x = ax + t * dx - px;
  const y = ay + t * dy - py;
  return Math.sqrt(x * x + y * y);
}

/** size px; glyph scaled to `scale` of the canvas (maskable icons need a safe zone). */
function render(size, scale) {
  const paths = glyph();
  const k = (size / 100) * scale;
  const off = (size - 100 * k) / 2;
  const segs = [];
  for (const p of paths) for (let i = 1; i < p.length; i++) segs.push([[p[i - 1][0] * k + off, p[i - 1][1] * k + off], [p[i][0] * k + off, p[i][1] * k + off]]);
  const half = 3.6 * k; // stroke width 7.2 design units
  const rows = [];
  for (let y = 0; y < size; y++) {
    const row = Buffer.alloc(1 + size * 3);
    row[0] = 0;
    for (let x = 0; x < size; x++) {
      let d = Infinity;
      for (const [a, b] of segs) {
        const v = distToSeg(x + 0.5, y + 0.5, a, b);
        if (v < d) d = v;
      }
      const cov = Math.max(0, Math.min(1, half + 0.5 - d));
      for (let c = 0; c < 3; c++) row[1 + x * 3 + c] = Math.round(BG[c] * (1 - cov) + FG[c] * cov);
    }
    rows.push(row);
  }
  return png(size, size, Buffer.concat(rows));
}

const CRC = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(w, h, raw) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB, no alpha (iOS shows black behind transparent icons)
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

mkdirSync('public/icons', { recursive: true });
const out = [
  ['apple-touch-icon.png', 180, 0.78],
  ['icon-192.png', 192, 0.78],
  ['icon-512.png', 512, 0.78],
  ['icon-maskable-512.png', 512, 0.6],
];
for (const [name, size, scale] of out) {
  writeFileSync(`public/icons/${name}`, render(size, scale));
  console.log('wrote', name);
}
