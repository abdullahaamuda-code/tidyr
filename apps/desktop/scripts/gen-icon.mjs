import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const OUT_DIR = path.resolve(import.meta.dirname, '../build');
fs.mkdirSync(OUT_DIR, { recursive: true });

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(size, rgba) {
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    const rowStart = y * (size * 4 + 1);
    raw[rowStart] = 0;
    rgba.copy(raw, rowStart + 1, y * size * 4, (y + 1) * size * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function inRoundedRect(x, y, rx, ry, rw, rh, rad) {
  if (x < rx || x > rx + rw || y < ry || y > ry + rh) return false;
  const cx = x < rx + rad ? rx + rad : x > rx + rw - rad ? rx + rw - rad : x;
  const cy = y < ry + rad ? ry + rad : y > ry + rh - rad ? ry + rh - rad : y;
  return (x - cx) ** 2 + (y - cy) ** 2 <= rad ** 2;
}

function distToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function distToQuadBezier(px, py, x0, y0, x1, y1, x2, y2) {
  let minDist = Infinity;
  const steps = 18;
  let prevX = x0;
  let prevY = y0;
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const mt = 1 - t;
    const bx = mt * mt * x0 + 2 * mt * t * x1 + t * t * x2;
    const by = mt * mt * y0 + 2 * mt * t * y1 + t * t * y2;
    const d = distToSegment(px, py, prevX, prevY, bx, by);
    if (d < minDist) minDist = d;
    prevX = bx;
    prevY = by;
  }
  return minDist;
}

function blendOver(dst, r, g, b, alpha) {
  const a = alpha;
  const inv = 1 - a;
  dst[0] = r * a + dst[0] * inv;
  dst[1] = g * a + dst[1] * inv;
  dst[2] = b * a + dst[2] * inv;
  dst[3] = a + dst[3] * inv;
}

/**
 * Samples the Tidyr icon at normalized coordinates (u, v) in [0, 1]^2,
 * matching PipAvatar.tsx geometry and Tidyr v2 palette (#101216, #1d2128, #2c323b, #5fd6a4).
 */
function sampleIcon(u, v) {
  const px = [0, 0, 0, 0];

  // Outer squircle badge (pane surface #16181d with subtle control border #2c323b)
  if (inRoundedRect(u, v, 0.04, 0.04, 0.92, 0.92, 0.22)) {
    const inBadgeFill = inRoundedRect(u, v, 0.062, 0.062, 0.876, 0.876, 0.198);
    if (inBadgeFill) {
      blendOver(px, 22, 24, 29, 1); // #16181d
    } else {
      blendOver(px, 44, 50, 59, 1); // #2c323b
    }
  }

  // Map (u, v) into PipAvatar's 64x64 coordinate system centered with padding
  const scale = 0.84;
  const sx = ((u - 0.5) / scale + 0.5) * 64;
  const sy = ((v - 0.52) / scale + 0.5) * 64;

  // Antenna stem + tip (#5fd6a4)
  if (distToSegment(sx, sy, 32, 7.5, 32, 14.5) <= 1.35) {
    blendOver(px, 95, 214, 164, 1);
  }
  if ((sx - 32) ** 2 + (sy - 6.5) ** 2 <= 2.9 ** 2) {
    blendOver(px, 95, 214, 164, 1);
  }

  // Robot head (#1d2128 fill with #2c323b border, matching PipAvatar.tsx)
  if (inRoundedRect(sx, sy, 9, 13, 46, 40, 13.5)) {
    const insideHead = inRoundedRect(sx, sy, 11.1, 15.1, 41.8, 35.8, 11.6);
    if (insideHead) {
      blendOver(px, 29, 33, 40, 1); // #1d2128
    } else {
      blendOver(px, 54, 62, 74, 1); // crisp visible rim on icon scale
    }
  }

  // Dark visor (#101216)
  if (inRoundedRect(sx, sy, 16.5, 21.5, 31, 21, 7.2)) {
    blendOver(px, 16, 18, 22, 1); // #101216
  }

  // Mint pill eyes (#5fd6a4)
  if (
    inRoundedRect(sx, sy, 21.8, 28.2, 5.2, 6.8, 2.6) ||
    inRoundedRect(sx, sy, 37.0, 28.2, 5.2, 6.8, 2.6)
  ) {
    blendOver(px, 95, 214, 164, 1);
  }

  // Friendly curved smile (M27 37.5 Q32 40.5 37 37.5)
  if (distToQuadBezier(sx, sy, 27, 37.5, 32, 40.7, 37, 37.5) <= 1.05) {
    blendOver(px, 95, 214, 164, 0.72);
  }

  return px;
}

function drawPipIcon(size) {
  const buf = Buffer.alloc(size * size * 4);
  const ss = 4; // 4x4 supersampling for crisp anti-aliased edges
  const invCount = 1 / (ss * ss);

  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let pr = 0;
      let pg = 0;
      let pb = 0;
      let pa = 0;

      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const u = (px + (sx + 0.5) / ss) / size;
          const v = (py + (sy + 0.5) / ss) / size;
          const s = sampleIcon(u, v);
          pr += s[0] * s[3];
          pg += s[1] * s[3];
          pb += s[2] * s[3];
          pa += s[3];
        }
      }

      const avgA = pa * invCount;
      const off = (py * size + px) * 4;
      if (avgA > 0.001) {
        buf[off] = Math.round((pr * invCount) / avgA);
        buf[off + 1] = Math.round((pg * invCount) / avgA);
        buf[off + 2] = Math.round((pb * invCount) / avgA);
        buf[off + 3] = Math.round(avgA * 255);
      }
    }
  }
  return encodePng(size, buf);
}

const sizes = [256, 64, 48, 32, 16];
const pngs = sizes.map((s) => ({ size: s, data: drawPipIcon(s) }));

fs.writeFileSync(path.join(OUT_DIR, 'icon.png'), pngs[0].data);

const header = Buffer.alloc(6);
header.writeUInt16LE(0, 0);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(pngs.length, 4);

let offset = 6 + pngs.length * 16;
const entries = [];
for (const p of pngs) {
  const entry = Buffer.alloc(16);
  entry[0] = p.size === 256 ? 0 : p.size;
  entry[1] = p.size === 256 ? 0 : p.size;
  entry[2] = 0;
  entry[3] = 0;
  entry.writeUInt16LE(1, 4);
  entry.writeUInt16LE(32, 6);
  entry.writeUInt32LE(p.data.length, 8);
  entry.writeUInt32LE(offset, 12);
  entries.push(entry);
  offset += p.data.length;
}

fs.writeFileSync(
  path.join(OUT_DIR, 'icon.ico'),
  Buffer.concat([header, ...entries, ...pngs.map((p) => p.data)])
);

console.log('Generated build/icon.png and build/icon.ico');
