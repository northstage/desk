import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { thumbPng } from '../server/thumb.mjs';

const crcT = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const ck = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
function makePng(w, h, fn) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const [r, g, b] = fn(x, y); const o = y * (w * 3 + 1) + 1 + x * 3; raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; }
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), ck('IHDR', ih), ck('IDAT', zlib.deflateSync(raw)), ck('IEND', Buffer.alloc(0))]);
}

test('thumbnail: a wide PNG is scaled to the asked width, keeps the aspect ratio and the colours', () => {
  const big = makePng(400, 200, (x) => (x < 200 ? [255, 0, 0] : [0, 0, 255]));
  const out = thumbPng(big, 200);
  assert.ok(out && out.length < big.length);
  assert.equal(out.readUInt32BE(16), 200); assert.equal(out.readUInt32BE(20), 100);
  // decode back: left half red, right half blue
  let pos = 8, idat = []; while (pos < out.length) { const len = out.readUInt32BE(pos), t = out.toString('ascii', pos + 4, pos + 8); if (t === 'IDAT') idat.push(out.subarray(pos + 8, pos + 8 + len)); pos += 12 + len; }
  const raw = zlib.inflateSync(Buffer.concat(idat)), stride = 200 * 3 + 1;
  assert.equal(raw[0], 1); // Sub filter
  const px = (x) => { let r = 0, g = 0, b = 0; for (let i = 0; i <= x; i++) { r = (r + raw[1 + i * 3]) & 255; g = (g + raw[2 + i * 3]) & 255; b = (b + raw[3 + i * 3]) & 255; } return [r, g, b]; };
  assert.deepEqual(px(10), [255, 0, 0]); assert.deepEqual(px(190), [0, 0, 255]); assert.ok(raw.length === stride * 100);
});

test('thumbnail: small images, other formats and garbage are left alone', () => {
  assert.equal(thumbPng(makePng(100, 50, () => [1, 2, 3]), 200), null);
  assert.equal(thumbPng(Buffer.from('not a png at all, just text here, more than 33 bytes long'), 200), null);
});
