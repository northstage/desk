// Recent cards for the quick switcher: pure helpers, no DOM.
export const MAX_RECENT = 12;
// Newest first, one entry per card id, capped. Walled cards are kept with their wall id.
export function pushRecent(list, entry, max = MAX_RECENT) {
  if (!entry || !entry.id) return list || [];
  const e = { id: entry.id, title: String(entry.title || entry.id), lane: entry.lane || '', wall: entry.wall || null, ts: entry.ts || Date.now() };
  return [e, ...(list || []).filter((x) => x.id !== e.id)].slice(0, max);
}
// Every word of the query must appear in the title, lane or id.
export function matchItems(items, q) {
  const words = String(q || '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return items;
  return items.filter((it) => { const hay = `${it.title || ''} ${it.lane || ''} ${it.id || ''}`.toLowerCase(); return words.every((w) => hay.includes(w)); });
}
// What the palette lists: with no query the recents (joined with fresh data), with a query every card, recents first.
export function paletteRows(recent, all, q, max = 12, currentId = '') {
  const byId = new Map((all || []).map((i) => [i.id, i]));
  // Solved cards are not in the recent list; a search still finds them, open ones first.
  if (!String(q || '').trim()) return (recent || []).map((r) => byId.get(r.id)).filter((i) => i && i.status !== 'solved' && i.id !== currentId).slice(0, max);
  const rank = new Map((recent || []).map((r, i) => [r.id, i])), done = (i) => (i.status === 'solved' ? 1 : 0);
  return matchItems(all || [], q).slice().sort((a, b) => done(a) - done(b) || (rank.has(a.id) ? rank.get(a.id) : 1e6) - (rank.has(b.id) ? rank.get(b.id) : 1e6) || (b.ts || 0) - (a.ts || 0)).slice(0, max);
}
// The card the flip key opens: the one before the current one.
export function flipTarget(recent, currentId) {
  const r = (recent || []).filter((x) => x.id !== currentId);
  return r[0] || null;
}
