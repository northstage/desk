// Issue correlation: find cards that are probably the same issue, without ever merging by itself.
// Layer 2: exact keys (ticket ids, merge request and issue URLs, Slack permalinks, host names) shared between two cards.
// Layer 3 + 4: only for candidates (same lane, close in time), a local tf-idf cosine over the words; the bar is high
// unless the same person or channel and a short time gap agree. Nothing leaves the box, no model is called.
const STOP = new Set('the and for you your are was were that this with from have has had not but can could would should will just what when where which who how why its our out all any been being into onto than then them they their there these those about after before over under again also more most some such only very yes please thanks thank hello help need want does did done get got let use used using one two see look like make made still even'.split(' '));
const TICKET = /\b[A-Z][A-Z0-9]{1,9}-\d{1,6}\b/g;
const URLS = /https?:\/\/[^\s<>)"'|]+/g;
const HOST = /\b[a-z0-9][a-z0-9-]*(?:\.[a-z0-9-]+){2,}\b/g;

export function keysOf(i) {
  const txt = [i.title, i.body, i.question, ...(i.messages || []).slice(0, 3).map((m) => m.text)].filter(Boolean).join('\n'), keys = new Set();
  for (const t of txt.match(TICKET) || []) keys.add('ticket:' + t);
  for (const u of txt.match(URLS) || []) {
    const m = /^https?:\/\/([^/]+)\/(.+?)(?:[?#].*)?$/.exec(u.replace(/[.,;:!?]+$/, ''));
    if (!m) continue;
    if (/\/archives\/([A-Z0-9]+)\/p(\d+)/.test(m[2])) { const s = /\/archives\/([A-Z0-9]+)\/p(\d+)/.exec(m[2]); keys.add(`slack:${s[1]}/${s[2]}`); } // a pointer to one message
    else if (/(merge_requests|issues|issue|pull)\/[\w-]+/.test(m[2])) keys.add(`url:${m[1]}/${m[2].replace(/\/+$/, '')}`);
  }
  for (const h of txt.toLowerCase().match(HOST) || []) if (!/\.(png|jpe?g|gif|pdf|md|js|py|json|txt|html)$/.test(h) && !/^\d/.test(h)) keys.add('host:' + h);
  if (i.ref) { const s = /\/archives\/([A-Z0-9]+)\/p(\d+)/.exec(i.ref); if (s) keys.add(`slack:${s[1]}/${s[2]}`); }
  return keys;
}
export function tokensOf(i) {
  const txt = [i.title, i.body, ...(i.messages || []).slice(0, 2).map((m) => m.text)].filter(Boolean).join(' ').toLowerCase().replace(URLS, ' ');
  const out = new Map(); for (const w of txt.match(/[a-z0-9äöüéèàç][a-z0-9äöüéèàç_-]{2,}/g) || []) if (!STOP.has(w) && !/^\d+$/.test(w)) out.set(w, (out.get(w) || 0) + 1);
  return out;
}
const channelOf = (i) => /^#([\w-]+):/.exec(i.title || '')?.[1] || /\/archives\/([A-Z0-9]+)\//.exec(i.ref || i.id || '')?.[1] || null;

// pool: the cards that may be matched against each other (open, same lane and wall). Returns prepared rows.
export function prepare(items) {
  const rows = items.map((i) => ({ i, keys: keysOf(i), tok: tokensOf(i), ch: channelOf(i), who: i.person?.name || null }));
  const df = new Map(); for (const r of rows) for (const w of r.tok.keys()) df.set(w, (df.get(w) || 0) + 1);
  const n = Math.max(rows.length, 1), idf = (w) => Math.log(1 + n / (df.get(w) || 1));
  for (const r of rows) { let norm = 0; r.vec = new Map(); for (const [w, c] of r.tok) { const x = (1 + Math.log(c)) * idf(w); r.vec.set(w, x); norm += x * x; } r.norm = Math.sqrt(norm) || 1; }
  return rows;
}
const cos = (a, b) => { const [s, l] = a.vec.size < b.vec.size ? [a, b] : [b, a]; let d = 0; for (const [w, x] of s.vec) { const y = l.vec.get(w); if (y) d += x * y; } return d / (a.norm * b.norm); };
const WINDOW = 14 * 864e5, NEAR = 6 * 36e5;

// One suggestion for card `me`: the best older card it probably duplicates, or null. rejected: ids marked "not the same".
export function suggest(me, rows, { rejected = [], minScore = 0.72, minNear = 0.5 } = {}) {
  const mine = rows.find((r) => r.i.id === me.id); if (!mine) return null;
  let best = null;
  for (const r of rows) {
    const o = r.i; if (o.id === me.id || rejected.includes(o.id) || (o.notSame || []).includes(me.id)) continue;
    if ((o.ts || 0) >= (me.ts || 0) || (me.ts || 0) - (o.ts || 0) > WINDOW) continue; // the newer card points at the older one
    const shared = [...mine.keys].filter((k) => r.keys.has(k) && !k.startsWith('host:')); // a shared host alone says little: it relates, it does not duplicate
    if (shared.length) { const k = shared[0]; const reason = k.startsWith('ticket:') ? `same ticket ${k.slice(7)}` : k.startsWith('slack:') ? 'points at the same Slack message' : 'same link'; if (!best || best.score < 1) best = { id: o.id, title: o.title, score: 1, reason, exact: true }; continue; }
    const sc = cos(mine, r); if (sc < minNear) continue;
    const near = Math.abs((me.ts || 0) - (o.ts || 0)) <= NEAR, ctx = (mine.who && mine.who === r.who) || (mine.ch && mine.ch === r.ch);
    if (!(sc >= minScore || (sc >= minNear && near && ctx))) continue;
    if (!best || (!best.exact && sc > best.score)) best = { id: o.id, title: o.title, score: Math.round(sc * 100) / 100, reason: `similar wording (${Math.round(sc * 100)}%)${near && ctx ? ', same ' + (mine.who === r.who ? 'person' : 'channel') + ' close in time' : ''}`, exact: false };
  }
  return best;
}
// Related, not duplicate: other open cards sharing a host name or a ticket id across sources. At most 3.
export function related(me, rows) {
  const mine = rows.find((r) => r.i.id === me.id); if (!mine) return [];
  return rows.filter((r) => r.i.id !== me.id && [...mine.keys].some((k) => r.keys.has(k))).slice(0, 3).map((r) => ({ id: r.i.id, title: r.i.title }));
}
