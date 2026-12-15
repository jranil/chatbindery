// Rasterize the ChatBindery notebook mark at browser toolbar sizes.
const fs = require('node:fs');
const { deflateSync, crc32 } = require('node:zlib');
const u32 = (n) => {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
};
function chunk(type, body) {
  const data = Buffer.concat([Buffer.from(type), body]);
  return Buffer.concat([u32(body.length), data, u32(crc32(data))]);
}
function pixel(x, y) {
  function box(a, b, w, h, r) {
    const dx = Math.max(a + r - x, 0, x - a - w + r),
      dy = Math.max(b + r - y, 0, y - b - h + r);
    return dx * dx + dy * dy <= r * r;
  }
  if (!box(1, 1, 98, 98, 23)) return null;
  const ink = [7, 83, 71];
  if (box(58, 19, 14, 27, 1) && y < 40 + Math.abs(x - 65) * 0.8) return [255, 187, 72];
  if (box(27, 66, 54, 11, 4)) return [255, 255, 243];
  if (box(24, 62, 56, 19, 6)) return [144, 214, 190];
  if (box(29, 20, 3, 45, 1)) return [134, 208, 181];
  if (box(20, 19, 60, 49, 7)) return [245, 250, 239];
  return ink;
}
for (const n of [16, 32, 48, 128]) {
  const body = Buffer.alloc(n * (1 + 4 * n));
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const sum = [0, 0, 0];
      let count = 0;
      for (let j = 0; j < 8; j++)
        for (let i = 0; i < 8; i++) {
          const c = pixel((100 * (x + (i + 0.5) / 8)) / n, (100 * (y + (j + 0.5) / 8)) / n);
          if (c) {
            count++;
            c.forEach((v, k) => (sum[k] += v));
          }
        }
      body.set(
        [...sum.map((v) => Math.round(v / count)), Math.round((255 * count) / 64)],
        1 + y * (1 + n * 4) + 4 * x,
      );
    }
  fs.writeFileSync(
    'extension/icon' + n + '.png',
    Buffer.concat([
      Buffer.from('89504e470d0a1a0a', 'hex'),
      chunk('IHDR', Buffer.concat([u32(n), u32(n), Buffer.from([8, 6, 0, 0, 0])])),
      chunk('IDAT', deflateSync(body)),
      chunk('IEND', Buffer.alloc(0)),
    ]),
  );
}
