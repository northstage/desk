import { wallOf } from './walls.mjs';

// Desk statuses: needs | replied | dig | waiting | solved
export function cardToItem(c) {
  const ts = (c.updated || c.entered_state_at || c.created || 0) * 1000;
  let status = 'waiting';
  if (c.status === 'needsyou') status = 'needs';
  else if (c.status === 'done' || c.status === 'verified' || c.status === 'discarded') status = 'solved';
  const item = {
    id: c.id, source: 'amux', lane: c.session || 'unknown', title: c.title || c.id,
    ts, status, tags: c.tags || [], boardStatus: c.status, backlog: c.status === 'backlog',
    question: c.ask_question || c.needsyou_note || null,
    unblocks: c.ask_unblocks || null,
    nextAction: c.next_action || null,
    evidence: c.evidence || null,
    foldedN: c.folded_n || 0,
  };
  item.wall = wallOf(item);
  return item;
}

export function fingerprint(item) {
  const q = (item.question || item.title).toLowerCase().replace(/\s+/g, ' ').slice(0, 90);
  return `${item.lane}|${q}`;
}

// Fold sibling cards (same lane, same question) into the newest one.
export function fold(items) {
  const groups = new Map();
  for (const it of items) {
    const k = fingerprint(it);
    const g = groups.get(k);
    if (!g) groups.set(k, { head: it, siblings: [] });
    else if (it.ts > g.head.ts) { g.siblings.push(g.head); g.head = it; }
    else g.siblings.push(it);
  }
  return [...groups.values()].map(({ head, siblings }) => ({
    ...head, siblings: siblings.map((s) => s.id), foldedCount: siblings.length + (head.foldedN || 0),
  }));
}

// Local overrides (desk state) win over the board status while the card is still open on the board.
export function applyOverride(item, ov, now = Date.now()) {
  if (!ov) return item;
  if (item.status === 'solved') return item;
  if (ov.snoozeUntil && ov.snoozeUntil > now) return { ...item, status: 'snoozed', snoozedUntil: ov.snoozeUntil };
  const back = ov.snoozeUntil && ov.snoozeUntil <= now ? { resurfaced: true, ...(ov.wokeBy ? { wokeBy: ov.wokeBy } : {}) } : {};
  if (ov.status) return { ...item, ...back, status: ov.status === 'replied' && back.resurfaced ? 'needs' : ov.status };
  return { ...item, ...back };
}
