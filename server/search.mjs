// Full-text search over every card for the quick switcher. Pure: takes the items, returns ranked rows.
const STATUS_ORDER = { needs: 0, dig: 1, waiting: 2, replied: 3, snoozed: 4, solved: 5 };
const plain = (s) => String(s || '').replace(/[`*_>#]/g, '').replace(/\s+/g, ' ').trim();
const fields = (it) => [
  [3, [it.title]],
  [2, [it.id, it.lane, it.tab, it.person?.name, it.company?.name || it.company, it.agent?.name, ...(it.siblings || []), ...(it.tags || []).map(String)]],
  [1, [it.question, it.nextAction, it.evidence, it.draft]],
];
// Every word must match somewhere on the card (title, who, labels, ticket refs, or any message); returns null when one does not.
export function scoreItem(it, words) {
  const heads = fields(it).map(([w, vs]) => [w, vs.map((v) => plain(v).toLowerCase()).filter(Boolean).join(' \n ')]);
  const msgs = (it.messages || []).map((m) => plain(m.text)).filter(Boolean);
  const msgsLow = msgs.map((m) => m.toLowerCase());
  let score = 0, snip = null;
  for (const w of words) {
    let got = 0;
    for (const [wt, hay] of heads) if (hay.includes(w)) got = Math.max(got, wt);
    if (!got) { const k = msgsLow.findIndex((m) => m.includes(w)); if (k >= 0) { got = 0.5; if (!snip) snip = { k, w }; } }
    else if (!snip) { const k = msgsLow.findIndex((m) => m.includes(w)); if (k >= 0 && got < 3) snip = { k, w }; }
    if (!got) return null;
    score += got;
  }
  let snippet = null;
  if (snip) {
    const m = msgs[snip.k], at = msgsLow[snip.k].indexOf(snip.w), from = Math.max(0, at - 40), to = Math.min(m.length, at + snip.w.length + 70);
    snippet = { text: (from ? '…' : '') + m.slice(from, to) + (to < m.length ? '…' : ''), hit: snip.w };
  }
  return { score, snippet };
}
export function searchItems(items, q, { limit = 30 } = {}) {
  const words = [...new Set(String(q || '').toLowerCase().split(/\s+/).filter(Boolean))];
  if (!words.length) return [];
  const out = [];
  for (const it of items) {
    const r = scoreItem(it, words); if (!r) continue;
    out.push({ id: it.id, title: it.title, lane: it.lane, tab: it.tab || null, wall: it.wall || null, status: it.status, ts: it.ts || 0, score: r.score, snippet: r.snippet, words });
  }
  // open cards first, then best match, then newest
  out.sort((a, b) => (a.status === 'solved') - (b.status === 'solved') || b.score - a.score || (STATUS_ORDER[a.status] ?? 9) - (STATUS_ORDER[b.status] ?? 9) || b.ts - a.ts);
  return out.slice(0, limit);
}
