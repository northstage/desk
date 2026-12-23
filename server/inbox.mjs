// The inbox: everything that waits for the owner, ranked by what it unblocks right now.
export const DAY = 864e5;

// Words on the button. A permission prompt is "Approve"; a draft or plan waiting is "Go"; a lane asking whether to continue is "Proceed".
export const promptLabel = (ask) => (/\b(continue|proceed with|shall i)\b/i.test(ask || '') ? 'Proceed' : 'Approve');

// A small tag only for what changes or deletes things, so the rest stays quiet.
export function riskTag(text) {
  const t = String(text || '');
  if (/\b(rm|rmdir|unlink|shred|truncate|drop\s+(table|database)|delete|kill|pkill|--force|-f\b.*push|reset\s+--hard)\b/i.test(t)) return 'deletes';
  if (/\b(git\s+push|curl\b.*-X\s*(POST|PUT|PATCH|DELETE)|sendmail|scp|rsync)\b/i.test(t)) return 'sends';
  return null;
}

const clip = (s, n) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);

// A finished wrap-up: every point ticked, no open point, and the lane offers to close.
export const finishedWrap = (x) => !x.standing && x.status !== 'solved' && x.status !== 'snoozed' && !!x.closeOffer && !!x.wrap && x.wrap.total > 0 && x.wrap.ok === x.wrap.total && !x.wrap.bad;

// Waits on the owner, and what he can tap on it: the existing item actions "yes" and "no" (draft, question, plan).
export function itemEvent(i) {
  if (!i || i.status === 'solved' || i.status === 'snoozed') return null;
  const draft = i.draft && !i.draftDone ? i.draft : null;
  const plan = i.proposal ? i.proposal : null;
  const q = i.asks || null;
  if (draft) return { kind: 'draft', line: 'A message waits for your Yes before it goes out.', yes: 'Go', no: 'No' };
  if (plan && i.proposalDone == null) return { kind: 'plan', line: clip(plan, 140), yes: 'Go', no: 'No' };
  if (q) return { kind: 'question', line: clip(q, 160), yes: 'Proceed', no: 'No' };
  if (i.options?.list?.length && i.options.done == null && i.status === 'needs') return { kind: 'pick', line: 'Pick one of the options.', yes: null, no: null };
  if (finishedWrap(i)) return { kind: 'close', line: `Wrap-up complete: ${i.wrap.ok} of ${i.wrap.total} points checked. Close it?`, yes: 'Close', no: 'Not yet' };
  if (i.status === 'needs') return { kind: 'needs', line: clip(i.nextAction || i.question || '', 160) || 'Needs your answer.', yes: null, no: null };
  return null;
}

// items: allItems() (walls included, each with .wall), prompts: Map lane -> { ask, cmd, hash, since, sel1 }, activeLanes: Set of lanes working now.
// view: 'all' = shared view (walled events are only counted), or a wall id = that locked tab with full text.
export function buildInbox({ items, prompts, activeLanes = new Set(), overrides = {}, now = Date.now(), view = 'all', wallOfLane = () => null }) {
  const out = [], walled = {};
  const place = (ev, wall) => { if (view === 'all' ? wall : view !== wall) { if (wall && view === 'all') walled[wall] = (walled[wall] || 0) + 1; return; } out.push({ ...ev, wall: wall || null }); };
  for (const [lane, p] of prompts || []) {
    const wall = wallOfLane(lane);
    place({ id: `prompt:${lane}`, kind: 'prompt', lane, since: p.since, line: `${lane} cannot go on until you answer.`, cmd: clip(p.cmd || p.ask, 200), tag: riskTag(p.cmd), yes: promptLabel(p.ask), no: 'No', hash: p.hash, canYes: !!p.sel1, group: 'now', blocking: true }, wall);
  }
  for (const i of items) {
    const o = overrides[i.id] || {};
    if (i.standing || (o.dismissed && o.dismissed >= (i.ts || 0))) continue;
    const e = itemEvent(i); if (!e) continue;
    const since = i.ts || now, blocking = !!o.blocking;
    const group = blocking || i.urgency === 'urgent' || (i.touched && now - i.touched < 2 * 3600e3) || (activeLanes.has(i.lane) && e.kind !== 'needs') || (i.dueBy && i.dueBy < now + DAY) ? 'now' : now - since > DAY ? 'missed' : 'other';
    place({ id: `item:${i.id}`, itemId: i.id, lane: i.lane, title: clip(i.title, 120), since, group, blocking, unblocks: clip(i.unblocks, 140) || null, ...e }, i.wall || null);
  }
  const rank = { now: 0, missed: 1, other: 2 };
  out.sort((a, b) => (rank[a.group] - rank[b.group]) || ((b.kind === 'prompt') - (a.kind === 'prompt')) || (a.since - b.since)); // group, prompts first, oldest first
  const nowN = out.filter((e) => e.group === 'now').length;
  return { events: out, counts: { now: nowN, missed: out.filter((e) => e.group === 'missed').length, total: out.length }, walled };
}
