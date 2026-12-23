// Smaller copies of big PNG screenshots for the thread view. No dependencies: PNG decode and encode with zlib only.
// Handles 8-bit grey, RGB and RGBA without interlacing (what screenshots are). Anything else returns null and the original is sent.
import zlib from 'node:zlib';

const crcTable = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (buf) => { let c = 0xffffffff; for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type, 'ascii'), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, crc]); };
const SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export function thumbPng(buf, maxW = 900) {
  try {
    if (buf.length < 33 || !buf.subarray(0, 8).equals(SIG)) return null;
    let pos = 8, w = 0, h = 0, depth = 0, ctype = -1, interlace = 0; const idat = [];
    while (pos + 8 <= buf.length) {
      const len = buf.readUInt32BE(pos), type = buf.toString('ascii', pos + 4, pos + 8), data = buf.subarray(pos + 8, pos + 8 + len);
      if (type === 'IHDR') { w = data.readUInt32BE(0); h = data.readUInt32BE(4); depth = data[8]; ctype = data[9]; interlace = data[12]; }
      else if (type === 'IDAT') idat.push(data);
      else if (type === 'IEND') break;
      pos += 12 + len;
    }
    const ch = { 0: 1, 2: 3, 6: 4 }[ctype];
    if (!ch || depth !== 8 || interlace || !w || !h || w <= maxW) return null;
    const raw = zlib.inflateSync(Buffer.concat(idat)), stride = w * ch;
    if (raw.length < (stride + 1) * h) return null;
    const px = Buffer.alloc(stride * h); // unfilter
    for (let y = 0; y < h; y++) {
      const f = raw[y * (stride + 1)], src = y * (stride + 1) + 1, dst = y * stride;
      for (let x = 0; x < stride; x++) {
        const a = x >= ch ? px[dst + x - ch] : 0, b = y ? px[dst - stride + x] : 0, c = x >= ch && y ? px[dst - stride + x - ch] : 0;
        let v = raw[src + x];
        if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
        else if (f === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
        else if (f !== 0) return null;
        px[dst + x] = v & 255;
      }
    }
    const nw = maxW, nh = Math.max(1, Math.round(h * nw / w)), sx = w / nw, sy = h / nh, ostride = nw * ch;
    const out = Buffer.alloc((ostride + 1) * nh); // box average, filter 1 (Sub) per row
    const row = Buffer.alloc(ostride);
    for (let y = 0; y < nh; y++) {
      const y0 = Math.floor(y * sy), y1 = Math.max(y0 + 1, Math.min(h, Math.floor((y + 1) * sy)));
      for (let x = 0; x < nw; x++) {
        const x0 = Math.floor(x * sx), x1 = Math.max(x0 + 1, Math.min(w, Math.floor((x + 1) * sx)));
        for (let k = 0; k < ch; k++) { let s = 0, n = 0; for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) { s += px[yy * stride + xx * ch + k]; n++; } row[x * ch + k] = Math.round(s / n); }
      }
      const o = y * (ostride + 1); out[o] = 1;
      for (let i = 0; i < ostride; i++) out[o + 1 + i] = (row[i] - (i >= ch ? row[i - ch] : 0)) & 255;
    }
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(nw, 0); ihdr.writeUInt32BE(nh, 4); ihdr[8] = 8; ihdr[9] = ctype;
    return Buffer.concat([SIG, chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(out, { level: 6 })), chunk('IEND', Buffer.alloc(0))]);
  } catch { return null; }
}
