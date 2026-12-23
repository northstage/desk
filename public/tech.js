// Technology and topic icons: which registry entries a card gets. Pure, shared by the browser and the tests.
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const wordRe = (w) => new RegExp(`(^|[^a-z0-9])${esc(w.toLowerCase())}($|[^a-z0-9])`);
export function compileTech(list) { return (list || []).map((t) => ({ ...t, res: (t.match || []).map(wordRe) })); }
// Order: what the lane said (tech: []), then whole words in the title and the tags. Never message text. At most `max`.
export function techOf(item, compiled, max = 3) {
  const out = [], seen = new Set(), by = new Map(compiled.map((t) => [t.id, t]));
  if (item?.techPinned) return (Array.isArray(item.tech) ? item.tech : []).map((id) => by.get(id)).filter(Boolean).slice(0, max); // fixed when first assigned: a renamed title or a changed tag does not change the icon
  for (const id of Array.isArray(item?.tech) ? item.tech : []) { const t = by.get(String(id).toLowerCase()) || compiled.find((x) => x.res.some((r) => r.test(String(id).toLowerCase()))); if (t && !seen.has(t.id)) { seen.add(t.id); out.push(t); } }
  const hay = `${item?.title || ''} ${(item?.tags || []).join(' ')}`.toLowerCase();
  for (const t of compiled) if (!seen.has(t.id) && t.res.some((r) => r.test(hay))) { seen.add(t.id); out.push(t); }
  return out.slice(0, max);
}
