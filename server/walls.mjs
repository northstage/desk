// Walls: some lanes' content (an employer, a job search) never appears in All, counts, search or any shared view.
// Enforced here on the server, never only in the UI. Which lanes are walled comes from walls.json in the config folder.
import { loadConfig } from './config.mjs';
const cfg = loadConfig('walls', {});
export const WALLED_LANES = cfg.lanes || {};
export const WALL_TABS = cfg.tabs || [];
const DENY = cfg.deny || [];
export function wallOf(item) {
  if (item.wall) return item.wall;
  if (WALLED_LANES[item.lane]) return WALLED_LANES[item.lane];
  for (const t of item.tags || []) if (WALLED_LANES[t]) return WALLED_LANES[t];
  return null;
}
export function tabOf(item, tabs) {
  if (item.tabPin && tabs.some((t) => t.id === item.tabPin)) return item.tabPin; // the owner moved it by hand
  const hay = `${item.title} ${(item.tags || []).join(' ')}${item.source === 'herdr' && item.id ? ' ' + item.id : ''}`.toLowerCase(); // a herdr card is also known by its session name, whatever its title
  for (const t of tabs) {
    if (t.lanes.includes(item.lane) || (t.lanePrefix && String(item.lane || '').startsWith(t.lanePrefix))) return t.id;
    if (t.match.some((m) => hay.includes(m))) return t.id;
  }
  return null;
}
// tab: 'all' | tab id | wall id. Walled items are returned ONLY for their own wall tab.
export function visibleIn(item, tab, tabs) {
  const w = wallOf(item);
  if (tab === 'all') return !w;
  if (w) return tab === w;
  return tabOf(item, tabs) === tab;
}
// Words listed in walls.json under "deny" never go to their target lane.
export function routeAllowed(target, item, text) {
  const rules = DENY.filter((r) => r.target === target);
  if (!rules.length) return true;
  const hay = `${item?.lane || ''} ${(item?.tags || []).join(' ')} ${item?.title || ''} ${text || ''}`.toLowerCase();
  return !rules.some((r) => (r.words || []).some((w) => hay.includes(String(w).toLowerCase())));
}
