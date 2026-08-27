// Generates the PWA icons with no image dependencies: a flat cobalt square with three
// white "rack" bars and green status dots. Run: npm run icons
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';

const BG = [0x25, 0x57, 0xd6];
const BAR = [0xff, 0xff, 0xff];
const DOT = [0x5c, 0xc2, 0x8a];

function crc32(buf) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(size, pixel) {
  const rows = [];
  for (let y = 0; y < size; y++) {
    const row = Buffer.alloc(1 + size * 3);
    row[0] = 0;
    for (let x = 0; x < size; x++) {
      const [r, g, b] = pixel(x / size, y / size);
      row[1 + x * 3] = r; row[2 + x * 3] = g; row[3 + x * 3] = b;
    }
    rows.push(row);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(Buffer.concat(rows), { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// Three bars at 22–36 %, 43–57 %, 64–78 % of height; x from 18 % to 82 %; rounded ends; dot near the right.
function inRoundedBar(u, v, y0, y1) {
  const x0 = 0.18, x1 = 0.82, r = (y1 - y0) / 2, cy = (y0 + y1) / 2;
  if (v < y0 || v > y1) return false;
  if (u >= x0 + r && u <= x1 - r) return true;
  const cx = u < x0 + r ? x0 + r : x1 - r;
  return (u - cx) ** 2 + (v - cy) ** 2 <= r * r;
}
function pixel(u, v) {
  const bars = [[0.22, 0.36], [0.43, 0.57], [0.64, 0.78]];
  for (const [y0, y1] of bars) {
    if (inRoundedBar(u, v, y0, y1)) {
      const cy = (y0 + y1) / 2, dr = (y1 - y0) * 0.22;
      if ((u - 0.74) ** 2 + (v - cy) ** 2 <= dr * dr) return DOT;
      return BAR;
    }
  }
  return BG;
}

mkdirSync('public/icons', { recursive: true });
for (const [name, size] of [['icon-192.png', 192], ['icon-512.png', 512], ['apple-touch-icon.png', 180]]) {
  writeFileSync(`public/icons/${name}`, png(size, pixel));
  console.log(`wrote public/icons/${name}`);
}
