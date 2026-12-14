// Generates the PWA icons in public/icons/ (no dependencies).
// Run: node scripts/make-icons.mjs   (outputs are committed)
//
// Design: neon-green crosshair ring with a red centre dot on black.

import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const OUT = path.resolve("public/icons");
const GREEN = [74, 222, 128];
const RED = [248, 113, 113];

// ---- minimal PNG encoder ----------------------------------------------------
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function encodePng(size, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0; // filter: none
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// ---- drawing ----------------------------------------------------------------
const segDist = (px, py, ax, ay, bx, by) => {
  const dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
};

/** scale: how much of the canvas the artwork fills (maskable icons need a safe zone). */
function render(size, scale) {
  const rgba = Buffer.alloc(size * size * 4);
  const SS = 4; // supersampling per axis
  const ring = 0.3 * scale, ringW = 0.045 * scale;
  const tickIn = ring + 0.06 * scale, tickOut = ring + 0.16 * scale, tickW = 0.04 * scale;
  const dot = 0.06 * scale;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let g = 0, r = 0, glow = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const u = (x + (sx + 0.5) / SS) / size - 0.5;
          const v = (y + (sy + 0.5) / SS) / size - 0.5;
          const d = Math.hypot(u, v);
          const dRing = Math.abs(d - ring) - ringW / 2;
          const dTicks = Math.min(
            segDist(u, v, tickIn, 0, tickOut, 0),
            segDist(u, v, -tickIn, 0, -tickOut, 0),
            segDist(u, v, 0, tickIn, 0, tickOut),
            segDist(u, v, 0, -tickIn, 0, -tickOut)
          ) - tickW / 2;
          const dGreen = Math.min(dRing, dTicks);
          if (dGreen <= 0) g++;
          if (d <= dot) r++;
          glow += Math.max(0, 1 - Math.max(0, dGreen) / (0.06 * scale)) ** 2;
        }
      }
      const n = SS * SS;
      const gA = g / n, rA = r / n, glowA = (glow / n) * 0.35;
      const i = (y * size + x) * 4;
      for (let c = 0; c < 3; c++) {
        let v = GREEN[c] * glowA; // glow over black
        v = v * (1 - gA) + GREEN[c] * gA;
        v = v * (1 - rA) + RED[c] * rA;
        rgba[i + c] = Math.round(Math.min(255, v));
      }
      rgba[i + 3] = 255; // opaque black background
    }
  }
  return encodePng(size, rgba);
}

fs.mkdirSync(OUT, { recursive: true });
const icons = [
  ["icon-192.png", 192, 0.9],
  ["icon-512.png", 512, 0.9],
  ["maskable-512.png", 512, 0.78], // keep artwork inside the maskable safe zone
  ["apple-touch-icon.png", 180, 0.9],
];
for (const [name, size, scale] of icons) {
  fs.writeFileSync(path.join(OUT, name), render(size, scale));
  console.log(`wrote public/icons/${name}`);
}
