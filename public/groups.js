// Tab groups: pure helpers, no DOM. A tab in no group lands in "Other"; Focus and All are not grouped.
export function buildGroups(tabs, groups) {
  const byId = new Map((tabs || []).map((t) => [t.id, t]));
  const used = new Set();
  const out = (groups || []).map((g) => ({ id: g.id, label: g.label, icon: g.icon || '', tabs: (g.tabs || []).map((id) => byId.get(id)).filter((t) => t && !used.has(t.id) && used.add(t.id)) })).filter((g) => g.tabs.length);
  const rest = (tabs || []).filter((t) => !used.has(t.id));
  if (rest.length) out.push({ id: 'other', label: 'Other', icon: 'hash', tabs: rest });
  return out;
}
export const groupOf = (groups, tabId) => groups.find((g) => g.tabs.some((t) => t.id === tabId)) || null;
// What a group chip shows: the open items that need you, summed over its tabs (locked tabs are counted too, they show only a count).
export const groupCount = (g, counts) => g.tabs.reduce((n, t) => n + (counts?.[t.id] || 0), 0);
// The tab to open when a group is chosen: the one used last in it, else the first.
export function groupTarget(g, lastTab) { return g.tabs.find((t) => t.id === lastTab) || g.tabs[0] || null; }
