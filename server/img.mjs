// Server-side image fetching for avatars and favicons: the browser never contacts third parties.
// Guards: http(s) only, no private/loopback/link-local targets (every redirect hop re-checked), size and type caps.
import dns from 'node:dns/promises';
import net from 'node:net';

export function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  if (net.isIPv6(ip)) {
    const l = ip.toLowerCase();
    if (l === '::' || l === '::1') return true;
    const m = l.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/); if (m) return isPrivateIp(m[1]);
    return /^f[cd]/.test(l) || /^fe[89ab]/.test(l);
  }
  return true;
}

async function assertPublic(hostname, allowPrivate) {
  if (allowPrivate) return;
  if (net.isIP(hostname)) { if (isPrivateIp(hostname)) throw new Error('private address'); return; }
  const addrs = await dns.lookup(hostname, { all: true });
  if (!addrs.length || addrs.some((a) => isPrivateIp(a.address))) throw new Error('private address');
}

export async function safeFetch(url, { maxBytes = 400_000, allowPrivate = false, wantHtml = false } = {}) {
  let cur = new URL(url);
  for (let hop = 0; hop < 4; hop++) {
    if (!/^https?:$/.test(cur.protocol)) throw new Error('bad scheme');
    await assertPublic(cur.hostname, allowPrivate);
    const res = await fetch(cur, { redirect: 'manual', signal: AbortSignal.timeout(6000), headers: { 'user-agent': 'desk/1', accept: wantHtml ? 'text/html' : 'image/*' } });
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) { cur = new URL(res.headers.get('location'), cur); continue; }
    if (!res.ok) throw new Error(`status ${res.status}`);
    const type = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (wantHtml ? !type.includes('html') : !type.startsWith('image/')) throw new Error('unexpected type ' + type);
    const reader = res.body.getReader(); const chunks = []; let n = 0;
    for (;;) { const { done, value } = await reader.read(); if (done) break; n += value.length; if (n > maxBytes) { reader.cancel(); throw new Error('too large'); } chunks.push(value); }
    return { type, buf: Buffer.concat(chunks), url: cur.href };
  }
  throw new Error('too many redirects');
}

export const validDomain = (d) => /^(?=.{4,100}$)([a-z0-9-]+\.)+[a-z]{2,}$/i.test(d || '');

export async function fetchFavicon(domain, opts = {}) {
  const base = `https://${domain}/`;
  try {
    const page = await safeFetch(base, { ...opts, wantHtml: true, maxBytes: 250_000 });
    const html = page.buf.toString('utf8');
    const link = [...html.matchAll(/<link\b[^>]*>/gi)].map((m) => m[0]).find((t) => /rel=["'][^"']*icon[^"']*["']/i.test(t));
    const href = link && link.match(/href=["']([^"']+)["']/i)?.[1];
    if (href) return await safeFetch(new URL(href, page.url).href, opts);
  } catch { /* fall through to /favicon.ico */ }
  return safeFetch(`${base}favicon.ico`, opts);
}

export class ImgCache {
  constructor() { this.m = new Map(); }
  async get(key, loader) {
    const hit = this.m.get(key);
    if (hit && hit.exp > Date.now()) { if (hit.err) throw new Error(hit.err); return hit.v; }
    try { const v = await loader(); this.m.set(key, { v, exp: Date.now() + 864e5 }); if (this.m.size > 500) this.m.delete(this.m.keys().next().value); return v; }
    catch (e) { this.m.set(key, { err: e.message, exp: Date.now() + 36e5 }); throw e; }
  }
}
