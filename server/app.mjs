import { groupIncidents, applyCauses, cleanExplains } from './grouping.mjs';
import { prepare as corrPrepare, suggest as corrSuggest, related as corrRelated } from './correlate.mjs';
import { HERDR_PROJECTS, HERDR_LANE, HERDR_PROJECT_RE } from './config.mjs';
import { LANE_RE, amuxPurgeList, amuxPurgeApply, forgetLaneCards } from './lane-purge.mjs';
import { extractReply, extractSteps, stripAnsi, blockedPrompt } from './listen.mjs';
import { slackView, validSlackId } from './slack.mjs';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { cardToItem, fold, applyOverride } from './model.mjs';
import { laneHolidays } from './holidays.mjs';
import { wallOf, tabOf, visibleIn, routeAllowed, WALL_TABS, WALLED_LANES } from './walls.mjs';
import { safeFetch, fetchFavicon, validDomain, ImgCache } from './img.mjs';
import { searchItems } from './search.mjs';
import { OWNER, OWNER_PREFIX, OWNER_LINE, BROKER_PREFIX_RE, PUBLIC_URL } from './config.mjs';

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const OPEN_BOARD = new Set(['needsyou', 'doing', 'review', 'todo', 'backlog']); // backlog is shown as Waiting with a Backlog label: a card a lane creates lands there
const RECENT_MS = 7 * 864e5;
const sha = (s) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 12);
const safeEq = (a, b) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const clip = (v, n) => (v == null ? null : String(v).slice(0, n));
// The wrap-up points, in the order the owner reads them: fixed, tested and verified, the requester told, documented, related things updated; time and kb only where they apply.
// A recommendation counts as applied when the owner pressed Apply on this exact text, now or before desk recorded it: the
// thread keeps his message "Apply the recommendation: <first 200 characters>".
const PASSIVE_REC = /^\s*(wait|hold|nothing to do|no action|keep waiting|stay)\b/i;
function recWasApplied(store, o) {
  const rec = String(o.nextAction || ''); if (!rec) return false;
  if (store.s.overrides[o.id]?.recApplied === rec.slice(0, 1500)) return true;
  const head = 'Apply the recommendation: ' + rec.slice(0, 200).trim();
  return (store.s.threads[o.id] || []).some((m) => typeof m.text === 'string' && m.text.trim().startsWith(head.slice(0, 60)) && m.text.includes(rec.slice(0, 60)));
}
// "Not on you" (v0.20.0): what blocks a waiting item, and the ways around it a lane found when the owner pressed Unblock.
const whenTs = (v) => { const n = Number(v); const t = n > 1e11 ? n : Date.parse(v); return t > 0 ? t : null; };
const clipS = (s, n) => String(s ?? '').trim().slice(0, n);
function cleanBlocked(b) {
  if (!b || typeof b !== 'object' || !(b.who || b.what)) return null;
  return { who: clipS(b.who, 80), what: clipS(b.what, 200), how: clipS(b.how, 100), since: whenTs(b.since), lastCheck: whenTs(b.lastCheck), nextCheck: whenTs(b.nextCheck) };
}
function cleanOptions(a) {
  if (!Array.isArray(a)) return null;
  const list = a.slice(0, 6).map((o) => ({ label: clipS(o?.label, 100), detail: clipS(o?.detail, 400), effort: clipS(o?.effort, 30), risk: clipS(o?.risk, 30), outward: !!o?.outward, recommended: !!o?.recommended })).filter((o) => o.label);
  return list.length ? list : null;
}
function cleanMustWait(m) {
  if (!m) return null;
  const until = whenTs(typeof m === 'object' ? m.until : m); if (!until) return null;
  return { until, why: clipS(typeof m === 'object' ? m.why : '', 300) };
}
function optionsView(store, o) {
  const list = store.s.intake[o.id]?.options; if (!list?.length) return null;
  const d = store.s.overrides[o.id]?.optionDone;
  return { list, done: d && d.h === sha(JSON.stringify(list)) ? d.i : null };
}
const WRAP_POINTS = [['solved', 'Fixed'], ['verified', 'Tested and verified'], ['communicated', 'Requester or customer informed'], ['documented', 'Documented'], ['related', 'Related issues and sources updated'], ['time', 'Time booked'], ['kb', 'Knowledge base']];
// Lanes answer in many shapes (true, "yes", "✅", "n/a"): read all of them, never leave a point stuck on a spelling.
const YES_RE = /^(true|yes|y|ok|okay|done|pass|passed|✓|✔|✔️|✅)$/i, NO_RE = /^(false|no|n|fail|failed|not ok|✗|✘|❌)$/i, NA_RE = /^(na|n\/a|not applicable|none needed)$/i;
const tri = (v) => (v === true || YES_RE.test(String(v ?? '').trim()) ? true : v === false || NO_RE.test(String(v ?? '').trim()) ? false : null);
// A lane's checklist answer: a list of { key, ok, note } or a map { solved: { ok, note } }. Anything else is dropped.
const cleanChecklist = (c) => {
  const list = Array.isArray(c) ? c : c && typeof c === 'object' ? Object.entries(c).map(([key, v]) => ({ key, ...(typeof v === 'object' ? v : { ok: v }) })) : null;
  if (!list) return null;
  // n/a ("no customer was involved") counts as satisfied but is shown as n/a, with its reason.
  const out = WRAP_POINTS.map(([key]) => { const e = list.find((x) => x?.key === key); if (!e) return null; const na = e.na === true || NA_RE.test(String(e.ok ?? '').trim()); return { key, ok: na ? true : tri(e.ok), ...(na ? { na: true } : {}), note: String(e.note || '').slice(0, 240) }; }).filter(Boolean);
  return out.length ? out : null;
};
// A yes/no question a lane left at the end of its last message, so the owner gets Yes and No buttons for it (null when the last sentence is not one).
const YN_START = /^(do|does|did|should|shall|can|could|will|would|is|are|was|may|have|has|want|ok|okay|ready)\b/i;
const YN_ANY = /\b(do you want|should i|shall i|want me to|ok to|okay to|is that ok|go ahead)\b/i;
// what a lane is doing right now, from its status line ("Fiddle-faddling… (3m 2s ...)") and its last action line ("Running 1 shell command…").
// The line under the action is only used when it has real words: a table border or a bare "──────" never counts as the command.
export function activityOf(live) {
  const ls = stripAnsi(live || '').split('\n').map((l) => l.replace(/[│┃]\s*$/, '').trim()).filter(Boolean);
  const spin = [...ls].reverse().find((l) => /^[✢✻✽✶✳·*]\s+\S.*\(\d+[ms]/.test(l));
  const actI = ls.map((l, k) => [l, k]).reverse().find(([l]) => /^[●⏺]\s+(Running|Reading|Searching|Editing|Writing|Fetching|Waiting|Calling|Updating)\b/.test(l));
  const act = actI ? actI[0].replace(/^[●⏺]\s+/, '') : '';
  const clean = (t) => t.replace(/[─━═│┃┌┐└┘├┤┬┴┼╭╮╯╰\-_=|]{4,}/g, ' ').replace(/\s+/g, ' ').trim();
  const cmd = actI ? ls.slice(actI[1] + 1, actI[1] + 5).map((l) => l.match(/^⎿\s+(?:\$\s+)?(.*)$/)).filter(Boolean).map((m) => clean(m[1])).find((t) => /[A-Za-z0-9]{3}/.test(t)) || '' : '';
  const el = spin ? (spin.match(/\(((?:\d+m\s*)?\d+s)/) || [])[1] : '';
  return [act && cmd ? `${act.replace(/…$/, '')}: ${cmd.slice(0, 110)}` : act, el].filter(Boolean).join(' · ').slice(0, 170);
}

export function yesNoAsk(text) {
  // look at the last two paragraphs: a lane often closes with the question and then a line like "Tap Yes or No."
  const all = String(text || '').trim().split(/\n{2,}/), paras = [all[0], ...all.slice(-2)].join('\n'); // the first line is where a lane puts the decision it needs, the end is where it asks
  const sentences = paras.split(/(?<=[.!?:]\*{0,2})\s+|\n+/).map((x) => x.replace(/^[*_`>#\-\s]+/, '').replace(/[*_`]+$/, '').trim()).filter((x) => x.endsWith('?'));
  const hit = sentences.reverse().find((x) => !/^(who|whom|whose|what|which|when|where|why|how)\b/i.test(x) && (YN_START.test(x) || YN_ANY.test(x)));
  return hit ? hit.slice(0, 300) : null;
}
const wrapView = (raw, asked, timeTracked = false, hasKb = false, timeRequired = false) => {
  if (!raw && !asked) return null;
  // Time booked only counts for lanes that track time (they have pushed time state) or that answer it anyway.
  const pts = WRAP_POINTS.filter(([key]) => (key !== 'time' || timeTracked || timeRequired || raw?.some((x) => x.key === 'time')) && (key !== 'kb' || hasKb || raw?.some((x) => x.key === 'kb'))).map(([key, label]) => { const e = raw?.find((x) => x.key === key); const req = key === 'time' && timeRequired; return { key, label, ok: e ? e.ok : null, ...(e?.na ? { na: true } : {}), ...(req ? { required: true } : {}), note: e?.note || '' }; });
  const ok = pts.filter((p) => p.ok === true).length, bad = pts.filter((p) => p.ok === false).length;
  return { points: pts, ok, bad, pending: pts.length - ok - bad, total: pts.length, askedTs: asked || 0 };
};
const httpUrl = (u) => { try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? x.href.slice(0, 600) : null; } catch { return null; } };
// "Sam: ..." or "Jo (Acme): ..." in a title names the person when the lane sent no person.
export function personFromTitle(title) {
  const m = String(title || '').match(/^([\p{Lu}][\p{Ll}.'-]{1,20})(?: \(([^)]{1,30})\))?:\s/u);
  return m ? { name: m[1], ...(m[2] ? { company: m[2] } : {}) } : null;
}
export const normLane = (sender) => String(sender || 'unknown').replace(BROKER_PREFIX_RE, '');

export const VERSION = (() => { try { return fs.readFileSync(new URL('../VERSION', import.meta.url), 'utf8').trim(); } catch { return 'dev'; } })();
import * as webpush from './push.mjs';
import { buildInbox } from './inbox.mjs';
import zlib from 'node:zlib';
import { thumbPng } from './thumb.mjs';
import { compileTech, techOf as techOfRaw } from '../public/tech.js';
import { parseColorsToml, omarchyToSide } from '../public/palette.mjs';
const wantsGzip = (req) => /\bgzip\b/.test(req?.headers?.['accept-encoding'] || '');
const GZIP_TYPES = /\.(html|js|css|svg|webmanifest|json)$/;
export function createApp({ pushFetch = fetch, amux, broker, store, tabs, tabGroups = [], techReg = [], publicDir, password, noAuth = false, intakeToken, dryRun = false, amuxOff = false, brokerLanes = [], timeTabs = {}, sweepFile = null, herdr = null, runsOn = () => ({}), setRunsOn = () => ({}), purge = { list: amuxPurgeList, apply: amuxPurgeApply }, staleMin = 60, pendingMs = 8000, listenMs = 4000, allowPrivateImg = false, uploadDir = '', omarchyFile = '', agents = null }) {
  const customerTabIds = () => [...tabs, ...WALL_TABS].filter((t) => t.company).map((t) => t.id); // tabs of a paying customer carry a company name
  // A lane that pushes its own amux card (source "amux", ref = card id) used to show up twice: the board card and the pushed copy.
  // Both are now one item under the card id. Fold any copy kept under the old id (intake, overrides, thread) into it.
  const CARD_REF = /^[A-Za-z]+-\d+$/;
  (function foldCardCopies() {
    let moved = false;
    for (const old of Object.keys(store.s.intake)) {
      const m = old.match(/^amux:[^:]+:([A-Za-z]+-\d+)$/); if (!m) continue;
      const id = m[1], cur = store.s.intake[id], it = store.s.intake[old];
      store.s.intake[id] = cur && (cur.ts || 0) > (it.ts || 0) ? cur : { ...it, id };
      delete store.s.intake[old];
      if (store.s.overrides[old]) { store.s.overrides[id] = { ...store.s.overrides[old], ...(store.s.overrides[id] || {}) }; delete store.s.overrides[old]; }
      if (store.s.threads[old]) { store.s.threads[id] = [...(store.s.threads[id] || []), ...store.s.threads[old]].sort((a, b) => (a.ts || 0) - (b.ts || 0)); delete store.s.threads[old]; }
      moved = true;
    }
    if (moved) store.save();
  })();

  let boardItems = [], boardTick = 0;
  for (const o of Object.values(store.s.overrides)) delete o.sending; // a restart ends any in-flight send
  const inflight = new Map();
  const version = VERSION;
  const imgCache = new ImgCache();
  const tabInfo = Object.fromEntries([...tabs, ...WALL_TABS].map((t) => [t.id, t]));
  let amuxState = 'unknown';
  const clients = new Set();
  const broadcast = (type = 'changed') => { for (const r of clients) r.write(`data: ${JSON.stringify({ type, t: Date.now() })}\n\n`); if (type === 'changed') notifyNeeds(); };
  // Web Push: tell subscribed devices when something new needs the owner. The message carries only counts, never item text
  // (it travels through Google or Apple servers); northwind and job-search items are not counted at all.
  const pushState = () => (store.s.push ||= { subs: [], seen: null, vapid: null });
  const vapidKeys = () => { const ps = pushState(); if (!ps.vapid) { ps.vapid = webpush.newVapid(); store.save(); } return ps.vapid; };
  function notifyNeeds() {
    const ps = pushState(); if (!ps.subs.length && ps.seen) return;
    const cur = allItems().filter((i) => i.status === 'needs' && !wallOf(i)).map((i) => i.id);
    const seen = new Set(ps.seen || []), fresh = cur.filter((id) => !seen.has(id));
    const first = !ps.seen, changed = first || fresh.length || cur.length !== seen.size; ps.seen = cur;
    if (changed) store.save();
    if (first || !fresh.length || !ps.subs.length) return;
    sendPush({ n: fresh.length, total: cur.length });
  }
  async function sendPush(payload, only) {
    const ps = pushState(), vapid = vapidKeys(), dead = [];
    await Promise.all(ps.subs.filter((s) => !only || s.endpoint === only).map(async (s) => {
      if (!only && webpush.quiet(s.prefs)) return;
      try { const r = await webpush.send(s, payload, { vapid, subject: PUBLIC_URL, fetchImpl: pushFetch }); if (r.gone) dead.push(s.endpoint); } catch { /* one bad device must not stop the others */ }
    }));
    if (dead.length) { ps.subs = ps.subs.filter((s) => !dead.includes(s.endpoint)); store.save(); }
    return { sent: ps.subs.length, removed: dead.length };
  }

  // After the owner asks a lane something, watch its terminal and bring the answer back as a chat message (a lane that only answers in its own session would otherwise stay silent).
  const awaiting = new Map(); // itemId -> { lane, marker, since, last }; mirrored in overrides[id].awaiting so a restart does not forget it
  const ANSWER_MS = 15 * 60e3;
  let listenTimer = null;
  const mirror = (id, w) => { store.override(id, { awaiting: w ? { lane: w.lane, since: w.since, activity: w.activity || '', steps: (w.steps || []).slice(-30) } : null }); };
  const ensureTimer = () => { if (!listenTimer) listenTimer = setInterval(listenTick, listenMs); };
  function awaitAnswer(item, lane) {
    const w = { lane, marker: `[desk] ${OWNER}, on ${item.id}`, since: Date.now(), last: null, activity: '', steps: [] };
    awaiting.set(item.id, w); mirror(item.id, w); broadcast(); ensureTimer();
  }
  for (const [id, o] of Object.entries(store.s.overrides)) if (o.awaiting?.lane) { awaiting.set(id, { lane: o.awaiting.lane, marker: `[desk] ${OWNER}, on ${id}`, since: o.awaiting.since || Date.now(), last: null, activity: '', steps: o.awaiting.steps || [] }); ensureTimer(); }
  const stopAwait = (id) => { awaiting.delete(id); mirror(id, null); if (!awaiting.size && listenTimer) { clearInterval(listenTimer); listenTimer = null; } broadcast(); };
  // what the lane is doing right now, from its status line ("Fiddle-faddling… (3m 2s ...)") and its last action line ("Running 1 shell command…")
  async function listenTick() {
    for (const [id, w] of [...awaiting]) {
      try {
        const o = allItems().find((i) => i.id === id);
        const pushed = (o?.messages || []).some((m) => !m.me && (m.ts || 0) > w.since); // the lane pushed its own answer
        if (!sess.list.some((x) => x.name === w.lane) && isBL(w.lane)) { // a broker lane has no terminal to watch: say honestly what the broker knows
          if (pushed) { stopAwait(id); continue; }
          const peer = await peerStatus(w.lane), rec = (store.s.sent || []).filter((x) => x.itemId === id && x.seq).at(-1), rc = rec ? await receiptFor(rec.seq) : null;
          const act = peer?.online ? `${w.lane} is online${peer.activity ? ' (' + peer.activity.status + (peer.activity.task ? ': ' + peer.activity.task : '') + ')' : ''}${rc?.acked ? ', it read your message' : ', it has not read your message yet'}` : `${w.lane} is offline: ${rc?.acked ? 'it read your message earlier' : 'your message is stored and not read yet'}. Nothing is working on it until a session opens.`;
          if (act !== w.activity) { w.activity = act; mirror(id, w); broadcast(); }
          const limit = rc?.acked ? 2 * 3600e3 : ANSWER_MS;
          if (Date.now() - w.since > limit) { store.thread(id, { who: 'desk', text: rc?.acked ? `${w.lane} read your message but has not answered within 2 hours.` : `${w.lane} has not read your message within 15 minutes (offline, no wake hook). It stays in its inbox for 7 days.`, lane: w.lane, system: true }); stopAwait(id); }
          continue;
        }
        const p = await amux.peek(w.lane);
        const blk = blockedPrompt(p.live || p.output || '');
        if (blk) { // the lane waits for an OK nobody gives: say so instead of looking busy, and keep the stale text out of the thread
          const act = `Blocked: ${w.lane} waits at a permission prompt in its terminal (${blk.cmd || blk.ask}). It cannot go on until someone answers it.`;
          if (!w.blocked) { w.blocked = true; store.thread(id, { who: 'desk', text: `${w.lane} is stuck at a permission prompt in its terminal and does not work on your message until it is answered. Prompt: ${blk.cmd || blk.ask}`, lane: w.lane, system: true }); }
          if (act !== w.activity) { w.activity = act; mirror(id, w); broadcast(); }
          w.last = null; continue;
        }
        w.blocked = false;
        const busy = /esc to interrupt/i.test(stripAnsi(p.live || p.output || ''));
        if (pushed && !busy) { stopAwait(id); continue; }
        // One lane has one terminal. When two cards wait on the same lane, only the card asked last is the one it is working on: the older ones say they are queued, with no copy of the live status or steps, and never take a reply from the terminal.
        const cur = [...awaiting].filter(([, x]) => x.lane === w.lane).sort((a, b) => b[1].since - a[1].since)[0];
        if (cur && cur[0] !== id) {
          const on = allItems().find((i) => i.id === cur[0]), act = `Queued: ${w.lane} is working on “${(on?.title || cur[0]).slice(0, 60)}” first`;
          if (pushed) { stopAwait(id); continue; }
          if (act !== w.activity || w.steps.length) { w.activity = act; w.steps = []; w.sig = null; mirror(id, w); broadcast(); }
          continue;
        }
        const found = extractSteps(p.history || '', w.marker);
        let act = busy ? activityOf(p.live || p.output) : '';
        if (busy && !/[a-z]{3}/i.test(act.replace(/\d+[ms]/g, ''))) { const last = found.at(-1); act = [last ? `Last: ${last.tool} ${last.arg.slice(0, 90)}` : 'Working', act].filter(Boolean).join(' · '); } // only a timer on screen: name the last thing it did
        const sig = JSON.stringify(found) + act.replace(/ · (?:\d+m\s*)?\d+s$/, ''); // the running timer alone is not news: it would wake every open desk every 4 s
        if (act !== w.activity && sig === w.sig && Date.now() - (w.mt || 0) > 15000) { w.activity = act; w.mt = Date.now(); mirror(id, w); } // keep the timer fresh for the next poll, no broadcast
        if (sig !== w.sig) { // keep the time each step was first seen
          w.steps = found.map((s, k) => ({ ...s, ts: w.steps[k] && w.steps[k].tool === s.tool && w.steps[k].arg === s.arg ? w.steps[k].ts : Date.now() }));
          w.activity = act; w.sig = sig; mirror(id, w); broadcast();
        }
        if (!busy && Date.now() - w.since > ANSWER_MS) { store.thread(id, { who: 'desk', text: `${w.lane} has not answered within 15 minutes (nothing seen in its session).`, lane: w.lane, system: true }); stopAwait(id); continue; }
        const r = extractReply(p.history || '', w.marker);
        if (r.text && !busy && w.last === r.text) { store.thread(id, { who: w.lane, text: r.text.slice(0, 12000), lane: w.lane, captured: true, steps: w.steps.slice(-30) }); stopAwait(id); }
        else w.last = r.text || null;
      } catch { /* try again next tick */ }
    }
  }

  let boardClosed = new Map(); // board card id -> why it is finished, so a lane's note about that card follows the board
  async function refresh() {
    try {
      const board = amuxOff ? [] : await amux.board(); // DESK_AMUX=off: stand-alone, no amux to read
      const now = Date.now();
      boardClosed = new Map(board.filter((c) => c.archived || c.status === 'done' || c.status === 'verified' || c.status === 'discarded').map((c) => [c.id, c.archived ? 'archived' : c.status]));
      const pinnedBoard = (c) => !!store.s.overrides[c.id]?.standing; // a pinned card never drops out of the list, whatever the board says
      boardItems = board
        .filter((c) => pinnedBoard(c) || !c.archived)
        .filter((c) => pinnedBoard(c) || OPEN_BOARD.has(c.status) || ((c.status === 'done' || c.status === 'verified') && now - (c.updated || c.entered_state_at || 0) * 1000 < RECENT_MS))
        .map(cardToItem);
      boardTick++;
      amuxState = 'ok';
    } catch (e) { amuxState = 'error: ' + e.message.slice(0, 80); }
    autoAssign();
    broadcast();
  }
  let timer = null;
  const refreshSoon = () => { clearTimeout(timer); timer = setTimeout(refresh, 400); };

  // Every poll, every broadcast and every client calls this; rebuilt only when the store or the board changed, or after half a second.
  const LIST_MSGS = 6;
  const itemsMemo = { k: '', t: 0, v: null };
  function allItems() {
    const now = Date.now(), key = `${store.ver}:${boardTick}:${sess.list?.length || 0}`;
    if (itemsMemo.v && itemsMemo.k === key && now - itemsMemo.t < 500) return itemsMemo.v;
    const out = buildItems(now); itemsMemo.k = key; itemsMemo.t = now; itemsMemo.v = out; return out;
  }
  function buildItems(now) {
    const intake = Object.values(store.s.intake).map((i) => ({ ...i, wall: wallOf(i) }));
    // a lane's pushed note about its own card enriches the board card instead of being a second item
    const byId = new Map(boardItems.map((b) => [b.id, b]));
    const extra = [];
    for (const pi of intake) {
      const b = byId.get(pi.id);
      if (!b || pi.source !== 'amux') { extra.push(pi); continue; }
      const pick = (k) => (pi[k] !== null && pi[k] !== undefined && pi[k] !== '' ? pi[k] : b[k]);
      byId.set(b.id, { ...b, question: pick('question'), nextAction: pick('nextAction'), unblocks: pick('unblocks'), draft: pick('draft'), draftTo: pick('draftTo'), draftVia: pick('draftVia'), revisit: pick('revisit'), check: pick('check'), topic: pick('topic'), person: pick('person'), company: pick('company'), kind: pick('kind'), messages: pi.messages?.length ? pi.messages : b.messages, ts: Math.max(b.ts || 0, pi.ts || 0), vip: pi.vip || b.vip });
    }
    const folded = fold([...byId.values(), ...extra]);
    const list = folded.map((it) => {
      const o = { ...applyOverride(it, store.s.overrides[it.id], now), tabPin: store.s.overrides[it.id]?.tabPin || null };
      const tab = tabOf(o, tabs) || wallOf(o);
      const ti = tabInfo[tab] || {};
      const routed = tabs.find((t) => t.id === tabOf(o, tabs))?.routeTo;
      const person = o.person || (o.source === 'amux' ? { name: routed || o.lane, lane: true, ...(routed && routed !== o.lane ? { assignedTo: o.lane } : {}) } : o.source === 'slack' ? personFromTitle(o.title) : null);
      // A lane's own work (amux cards) is not 'from' the tab's company: the tab only groups lanes. Pushed items still carry their own company.
      const company = o.company || (ti.company && o.source !== 'amux' ? { name: ti.company, domain: ti.domain } : null);
      const routeTo = tabs.find((t) => t.id === tabOf(o, tabs))?.routeTo;
      const timeReq = !!timeTabs[tab]; const wrap = wrapView(store.s.intake[o.id]?.checklist, store.s.overrides[o.id]?.wrapTs, !!store.s.time?.[o.lane], !!store.s.kb?.[o.lane], timeReq);
      return { timeTracked: timeReq, timeOk: store.s.overrides[o.id]?.timeOk === true, ...(o.source === 'slack' ? slackItemView(o) : o), ...(store.s.overrides[o.id]?.title ? { title: store.s.overrides[o.id].title, origTitle: o.title } : {}), routeLane: routeTo && routeTo !== o.lane ? routeTo : null, links: store.s.intake[o.id]?.links || o.links || null, handLinks: store.s.overrides[o.id]?.handLinks || null, standing: !!store.s.overrides[o.id]?.standing, approvedTs: store.s.overrides[o.id]?.approvedTs || 0, recApplied: recWasApplied(store, o), agent: store.s.overrides[o.id]?.agent ? { ...store.s.overrides[o.id].agent, confirmed: !!store.s.intake[o.id]?.agent } : null, blockedOn: store.s.intake[o.id]?.blockedOn || null, mustWait: store.s.intake[o.id]?.mustWait || null, options: optionsView(store, o), recPassive: PASSIVE_REC.test(String(o.nextAction || '')), wrap, closeOffer: !store.s.overrides[o.id]?.standing && !(wrap?.bad > 0) && (store.s.intake[o.id]?.checklist ? !!wrap && wrap.ok === wrap.total : !!o.close), touched: Math.max(store.s.overrides[o.id]?.touched || 0, ...(store.s.threads[o.id] || []).filter((m) => m.who === `${OWNER}` && !m.system).map((m) => m.ts || 0)), // before stamps existed, the owner's own messages in the thread tell when he last worked on it
         purpose: store.s.overrides[o.id]?.purpose || null, proposal: o.proposal && store.s.overrides[o.id]?.proposalDone !== sha(o.proposal) ? o.proposal : null, draftDone: (store.s.overrides[o.id]?.draftDone && o.draft && store.s.overrides[o.id].draftDone.h === sha(o.draft)) ? store.s.overrides[o.id].draftDone : null, tab: tabOf(o, tabs), person, company, sending: !!store.s.overrides[o.id]?.sending, awaiting: store.s.overrides[o.id]?.awaiting?.lane || null, awaitingInfo: store.s.overrides[o.id]?.awaiting || null };
    }).map((v) => { const pin = pinTech(v); return pin ? { ...v, tech: pin.ids, techPinned: true } : v; }) // the icon of a card stays what it first was
    .map((v) => { // a note a lane pushed about a board card (id ends in) is finished when the board says so, even if the lane never sent a heartbeat
      if (v.source === 'amux' || v.status === 'solved' || v.standing) return v;
      const ref = String(v.id).split(':').pop();
      const why = /^[A-Z][A-Z0-9]*-\d+$/.test(ref) ? boardClosed.get(ref) : null;
      if (!why || v.draft && !v.draftDone || v.options?.list?.length && v.options.done == null) return v;
      return { ...v, status: 'solved', boardClosed: why };
    }).map((v) => {
      if (v.status === 'solved' || v.status === 'snoozed') return { ...v, ready: null };
      const ov = store.s.overrides[v.id] || {}, since = Math.max(v.touched || 0, ov.seen || 0);
      const said = (store.s.intake[v.id]?.messages || []).filter((m) => !m.me && !m.system).map((m) => m.ts || 0).concat((store.s.threads[v.id] || []).filter((m) => m.who !== `${OWNER}` && !m.system && m.who !== 'desk-lane-note').map((m) => m.ts || 0));
      const answered = (v.touched || 0) > 0 && v.status !== 'needs' && Math.max(0, ...said) > since; // the owner asked, the lane answered, he has not opened it since
      const why = v.check || (!v.standing && v.boardStatus === 'review' ? 'The lane moved this card to review' : !v.standing && v.closeOffer ? 'The lane finished the wrap-up' : answered ? 'The lane answered, you have not opened it yet' : null);
      const lastLane = (store.s.intake[v.id]?.messages || []).filter((m) => !m.me && !m.system).at(-1) || (v.messages || []).filter((m) => !m.me && !m.system).at(-1);
      const asks = lastLane && (lastLane.ts || 0) !== ov.askDone ? yesNoAsk(lastLane.text) : null; // stays until the owner taps Yes or No, or the lane writes again; a text reply does not answer it
      return { ...v, ready: why, asks, askTs: asks ? lastLane.ts || 0 : 0 };
    }).map((v) => ({ ...v, alert: alertOf(v, now) })).map((v) => (v.options?.list?.length && v.options.done == null && v.status === 'waiting' ? { ...v, status: 'needs' } : v)) // option cards waiting for the owner's pick: it needs him, whatever the board says
      .sort((a, b) => b.ts - a.ts);
    return applyCauses(list.map((v) => (!v.explains && store.s.overrides[v.id]?.explainsManual ? { ...v, explains: cleanExplains(store.s.overrides[v.id].explainsManual) } : v)), (id) => !!store.s.overrides[id]?.causeOff); // a cause card folds the incidents it explains
  }

  function knownAvatarUrls() {
    const set = new Set();
    // Only URLs a lane itself handed to desk are fetched: avatars, plus images written as ![](https://…) in the text it pushed (or captured from its session).
    const md = (t) => { if (typeof t === 'string') for (const m of t.matchAll(/!\[[^\]]*\]\((https?:\/\/[^\s)]+)(?:\s+"[^"]*")?\)/g)) set.add(m[1].replace(/&amp;/g, '&')); };
    for (const i of Object.values(store.s.intake)) {
      if (i.person?.avatar) set.add(i.person.avatar);
      for (const k of ['title', 'question', 'nextAction', 'unblocks', 'draft']) md(i[k]);
      for (const m of i.messages || []) { if (m.avatar) set.add(m.avatar); md(m.text); }
    }
    for (const th of Object.values(store.s.threads)) for (const e of th) if (!e.me && e.who !== `${OWNER}`) md(e.text);
    return set;
  }
  function knownDomains() {
    const set = new Set([...tabs, ...WALL_TABS].map((t) => t.domain).filter(Boolean));
    for (const i of Object.values(store.s.intake)) { if (i.company?.domain) set.add(i.company.domain); if (i.person?.domain) set.add(i.person.domain); }
    return set;
  }

  function sources(tab) {
    const now = Date.now();
    return Object.values(store.s.heartbeats)
      .filter((h) => visibleIn({ lane: h.lane, tags: [], title: '', wall: h.wall }, tab, tabs) || tab === 'all' && !wallOf({ lane: h.lane, wall: h.wall }))
      .map((h) => ({ ...h, stale: now - h.ts > (h.intervalMin || staleMin) * 2 * 60000, refreshing: (store.s.refresh?.[h.lane] || 0) > h.ts, asked: store.s.refresh?.[h.lane] || 0 }))
      .sort((a, b) => a.lane.localeCompare(b.lane) || a.source.localeCompare(b.source));
  }

  // Time tracking: a lane pushes the state of its own time system; desk only shows it (booking comes later, after the owner's approval).
  const num = (v, max) => { const n = Number(v); return Number.isFinite(n) && n >= 0 && n <= max ? Math.round(n * 100) / 100 : 0; };
  const isoDay = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(String(d)) ? String(d) : null);
  function putTime(b) {
    if (!b?.lane) throw Object.assign(new Error('lane required'), { status: 400 });
    const lane = normLane(b.lane);
    if (b.clear) { delete store.s.time[lane]; store.save(); return; }
    const days = (Array.isArray(b.days) ? b.days : []).map((d) => ({ date: isoDay(d?.date), booked: num(d?.booked, 24), target: d?.target == null ? null : num(d.target, 24) })).filter((d) => d.date).sort((a, b2) => a.date.localeCompare(b2.date)).slice(-92);
    const pr = b.proposed && isoDay(b.proposed.date) ? { date: b.proposed.date, rows: (Array.isArray(b.proposed.rows) ? b.proposed.rows : []).slice(0, 40).map((r) => ({ ticket: clip(r?.ticket, 40) || '', activity: clip(r?.activity, 140) || '', evidence: clip(r?.evidence, 240) || '', hours: num(r?.hours, 24), unsure: !!r?.unsure })).map((r) => ({ ...r, key: sha(`${r.ticket}|${r.activity}|${r.hours}`).slice(0, 10) })) } : null;
    // Planned hours for future days: facts like calendar entries, shown in the week and month view, never booked and never sent by desk.
    const planned = (Array.isArray(b.planned) ? b.planned : []).filter((d) => isoDay(d?.date)).slice(0, 62).map((d) => ({ date: d.date, rows: (Array.isArray(d.rows) ? d.rows : []).slice(0, 20).map((r) => ({ ticket: clip(r?.ticket, 40) || '', activity: clip(r?.activity, 140) || '', evidence: clip(r?.evidence, 200) || '', hours: num(r?.hours, 24), fact: r?.fact !== false && !r?.unsure })) })).filter((d) => d.rows.length).sort((x, y) => x.date.localeCompare(y.date));
    // the owner's accept/reject marks stay for rows that did not change on the same day; everything else starts undecided.
    const old = store.s.time[lane]?.decisions, oldSent = store.s.time[lane]?.sentDec, dec = {}, sent = {};
    if (pr && old && store.s.time[lane].proposed?.date === pr.date) for (const r of pr.rows) { if (old[r.key]) dec[r.key] = old[r.key]; if (oldSent?.[r.key]) sent[r.key] = oldSent[r.key]; }
    store.s.time[lane] = { lane, wall: b.wall || null, system: clip(b.system, 40) || null, target: b.target == null ? 8 : num(b.target, 24), days, proposed: pr, planned, plannedFrom: isoDay(b.plannedFrom) ? b.plannedFrom : undefined, plannedTo: isoDay(b.plannedTo) ? b.plannedTo : undefined, refreshTs: store.s.time[lane]?.refreshTs, note: clip(b.note, 300) || null, decisions: dec, sentDec: sent, decisionsSent: Object.keys(sent).length ? store.s.time[lane]?.decisionsSent : undefined, pushedHolidays: Object.fromEntries(Object.entries(b.holidays && typeof b.holidays === 'object' ? b.holidays : {}).filter(([d]) => isoDay(d)).slice(0, 60).map(([d, n]) => [d, clip(n, 60) || 'Day off'])), ts: Date.now() };
    store.save();
  }
  // The "Fill timesheet" button: ask the lane to run its own standard timesheet procedure for the days the owner names (default: the days that are short).
  function missingDays(t) {
    const today = new Date().toLocaleDateString('sv-SE');
    return t.days.filter((d) => d.date <= today && ![0, 6].includes(new Date(d.date + 'T12:00:00').getDay()) && d.booked < (d.target ?? t.target) - 0.01).map((d) => d.date);
  }
  async function fillTime(b) {
    const lane = normLane(b.lane || '');
    const t = store.s.time[lane];
    if (!t) throw Object.assign(new Error('this lane has not pushed time data'), { status: 400 });
    const dates = (Array.isArray(b.dates) && b.dates.length ? b.dates : missingDays(t)).map(isoDay).filter(Boolean).slice(0, 14);
    if (!dates.length) throw Object.assign(new Error('no days to fill'), { status: 400 });
    const extra = clip(b.text, 1000);
    const text = `[desk] ${OWNER} pressed "Fill timesheet" for ${dates.join(', ')}.\n\nRun your standard timesheet procedure for ${lane}${t.system ? ' (' + t.system + ')' : ''} for those days: go through everything done in that time (sessions, commits, tickets, calendar, mail, chat, the other lanes' work you can see), map it to tickets, and push the proposed rows (ticket, activity, evidence, hours, unsure for anything you are guessing) to POST /api/intake/time, with all days you know the booked hours for. Format: ~/src/desk/docs/LANE-INTAKE.md ("Time tracking").\n\nBook nothing yet. ${OWNER} checks the exact rows in desk first; after his OK in your thread you book them in your own time system and push the new booked hours.${extra ? `\n\nFrom ${OWNER}: ` + extra : ''}`;
    return sendAsync({ lane, text, item: null, msgId: b.msgId });
  }
  // Which future days has the lane reported on? Covered = inside its plannedFrom..plannedTo, or it sent rows for that day.
  const isoLocal = (d) => d.toLocaleDateString('sv-SE');
  function nextWorkday(t, from = new Date()) { for (let i = 1; i < 10; i++) { const d = new Date(from.getFullYear(), from.getMonth(), from.getDate() + i), iso = isoLocal(d), wd = d.getDay(); if (wd > 0 && wd < 6 && !t?.pushedHolidays?.[iso]) return iso; } return isoLocal(new Date(from.getTime() + 864e5)); }
  const covers = (t, iso) => !!t && ((t.plannedFrom && t.plannedTo && iso >= t.plannedFrom && iso <= t.plannedTo) || (t.planned || []).some((d) => d.date === iso));
  function endOfNextWeek(now = new Date()) { const mon = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7)); return isoLocal(new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + 11)); } // Friday of next week
  function refreshText(lane, t, auto, now = new Date()) {
    const from = nextWorkday(t, now), to = endOfNextWeek(now);
    return `[desk] ${auto ? 'Desk asks' : `${OWNER} pressed "Refresh proposals"`} for ${lane}${t.system ? ' (' + t.system + ')' : ''}.\n\nRe-scan every calendar entry you can see, from the start of last week to ${to}, and everything else you use as evidence (sessions, commits, tickets, mail, chat). Then push to POST /api/intake/time: the booked hours per day, the proposed rows for the next day that is short ("proposed"), and "planned" with one entry per FUTURE day: [{"date","rows":[{"ticket","activity","evidence","hours","fact"}]}].\n\nCover EVERY day from ${from} to ${to}, one row per calendar entry you can see, also when that day already has a booking in your time system (the booking is only the booked part; the entries still count as planned). Push "plannedFrom":"${from}" and "plannedTo":"${to}" so desk knows which days you covered; a covered day with no entries simply has no row. Set fact to true only for something fixed (a calendar entry or appointment you can see); anything you are guessing gets fact false. Format: ~/src/desk/docs/LANE-INTAKE.md ("Time tracking").\n\nBook nothing. Planned hours are for display only; nothing for future days goes into the time system.`;
  }
  // Refresh proposals: ask each time lane to re-scan every calendar entry it can see and push fresh proposed and planned rows. Lane to lane, nothing is booked.
  async function refreshTime(b) {
    const lanes = b.lane ? [normLane(b.lane)] : Object.keys(store.s.time), sent = [], skipped = [];
    if (!lanes.length || lanes.some((l) => !store.s.time[l])) throw Object.assign(new Error('no lane has pushed time data'), { status: 400 });
    for (const lane of lanes) {
      const t = store.s.time[lane];
      if (t.refreshTs && Date.now() - t.refreshTs < 60e3) { skipped.push(lane); continue; } // pressed twice: one ask per minute
      t.refreshTs = Date.now(); store.save();
      const text = refreshText(lane, t, b.auto, b.now || new Date());
      await sendAsync({ lane, text, item: null, msgId: `${b.msgId || crypto.randomUUID()}:${lane}` }); sent.push(lane);
    }
    return { sent, skipped };
  }
  // Automatic refresh: each evening, and whenever the next working day is not covered by what the lane reported. One ask per lane per 6 h.
  async function autoRefreshTick(now = new Date()) {
    if (process.env.DESK_AUTOREFRESH === '0') return [];
    const asked = [];
    for (const [lane, t] of Object.entries(store.s.time || {})) {
      if (t.refreshTs && now.getTime() - t.refreshTs < 6 * 3600e3) continue;
      const gap = !covers(t, nextWorkday(t, now)), today = isoLocal(now), evening = now.getHours() >= 17 && t.autoRefreshDay !== today;
      if (!gap && !evening) continue;
      t.autoRefreshDay = evening ? today : t.autoRefreshDay; store.save();
      const r = await refreshTime({ lane, auto: true, now, msgId: crypto.randomUUID() }).catch((e) => { autoRefreshTick.lastErr = e.message; console.error("auto refresh", lane, e.message); return { sent: [] }; });
      if (r.sent.length) asked.push(lane);
    }
    return asked;
  }
  // Accept / reject marks on the proposed rows: kept in desk, nothing is booked by desk.
  function decideTime(b) {
    const t = store.s.time[normLane(b.lane || '')];
    if (!t?.proposed) throw Object.assign(new Error('no proposed rows for this lane'), { status: 400 });
    const v = b.value === 'yes' || b.value === 'no' ? b.value : null, keys = new Set(t.proposed.rows.map((r) => r.key));
    t.decisions = t.decisions || {};
    if (b.all === true) { t.decisions = {}; if (v) for (const k of keys) t.decisions[k] = v; }
    else { if (!keys.has(b.key)) throw Object.assign(new Error('unknown row'), { status: 400 }); if (v) t.decisions[b.key] = v; else delete t.decisions[b.key]; }
    store.save();
  }
  async function sendDecisions(b) {
    const lane = normLane(b.lane || ''), t = store.s.time[lane];
    if (!t?.proposed) throw Object.assign(new Error('no proposed rows for this lane'), { status: 400 });
    const d = t.decisions || {}, sentDec = (t.sentDec = t.sentDec || {}), rows = t.proposed.rows, only = Array.isArray(b.only) ? new Set(b.only) : null, fresh = (r) => sentDec[r.key] !== d[r.key] && (!only || only.has(r.key)); // a row already told to the lane is not sent twice
    const yes = rows.filter((r) => d[r.key] === 'yes' && fresh(r)), no = rows.filter((r) => d[r.key] === 'no' && fresh(r)), open = rows.filter((r) => !d[r.key]).length;
    if (!yes.length && !no.length) throw Object.assign(new Error(only || Object.keys(sentDec).length ? 'nothing new to send: every decided row has gone out already' : 'accept or reject at least one row first'), { status: 400 });
    const fmt = (r) => `- ${r.ticket || '(no ticket)'}: ${r.activity} (${r.hours} h)`;
    const extra = clip(b.text, 1000);
    const text = `[desk] ${OWNER} checked the proposed timesheet rows for ${t.proposed.date}${t.system ? ' (' + t.system + ')' : ''}.\n\nACCEPTED, book these now in your own time system:\n${yes.length ? yes.map(fmt).join('\n') : '(none)'}\n\nREJECTED, do not book these (drop them, or ask him if you think they are needed):\n${no.length ? no.map(fmt).join('\n') : '(none)'}${open ? `\n\nNot decided yet: ${open} row${open === 1 ? '' : 's'}. Leave them unbooked.` : ''}\n\nAfter booking, push the new booked hours to POST /api/intake/time (docs/LANE-INTAKE.md, "Time tracking").${extra ? `\n\nFrom ${OWNER}: ` + extra : ''}`;
    const r = await sendAsync({ lane, text, item: null, msgId: b.msgId });
    for (const r of [...yes, ...no]) sentDec[r.key] = d[r.key];
    t.decisionsSent = Date.now(); store.save();
    return r;
  }
  // Closed cards of a time-billed tab whose Time booked point is not ticked (or n/a with a reason): they can always be time tracked, so none may slip by.
  function timeGapsFor(tab) {
    if (!timeTabs[tab]) return [];
    return allItems().filter((i) => i.timeTracked && i.tab === tab && i.status === 'solved' && !i.standing && i.source !== 'monitor' && !i.alert && Date.now() - (i.ts || 0) < 14 * 864e5 && store.s.overrides[i.id]?.timeOk !== true).map((i) => ({ id: i.id, title: i.title, ts: i.ts })).sort((a, b) => b.ts - a.ts).slice(0, 50);
  }
  function timeFor(tab) {
    if (tab === 'all') return [];
    return Object.values(store.s.time).filter((t) => visibleIn({ lane: t.lane, tags: [], title: '', wall: t.wall }, tab, tabs)).map((t) => ({ ...t, ...laneHolidays(t.lane, t.pushedHolidays) }));
  }

  // Ask the lanes that feed this tab to sweep their sources now. Only lanes that already send heartbeats are asked.
  // The plan lane's last full sweep: desk reads the file it rewrites at the end of each sweep, so Refresh answers from it in a moment and never waits for a sweep.
  let sweepCache = { m: -1, v: null };
  function readSweep() {
    if (!sweepFile) return null;
    let m; try { m = fs.statSync(sweepFile).mtimeMs; } catch { return { missing: true, askedTs: store.s.sweepAsk || 0 }; }
    if (m !== sweepCache.m) {
      let v;
      try {
        const j = JSON.parse(fs.readFileSync(sweepFile, 'utf8')), t = Number(j.ts);
        const day = (x) => (/^\d{4}-\d\d-\d\d$/.test(String(x || '')) ? String(x) : null), hm = (x) => (/^\d\d:\d\d$/.test(String(x || '')) ? String(x) : null);
        v = { ts: Number.isFinite(t) ? t : 0, range: { from: day(j.range?.from), to: day(j.range?.to) },
          sources: (Array.isArray(j.sources) ? j.sources : []).slice(0, 20).map((x) => ({ name: clip(x.name, 40), status: ['ok', 'warn', 'error'].includes(x.status) ? x.status : 'warn', ts: Number(x.ts) || 0 })),
          calls: (Array.isArray(j.calls) ? j.calls : []).slice(0, 80).map((c) => ({ date: day(c.date), start: hm(c.start), end: hm(c.end), online: c.online === true, name: clip(String(c.name || '').split(/\s+/)[0], 30) })).filter((c) => c.date) };
      } catch { v = { broken: true }; }
      sweepCache = { m, v };
    }
    return { ...sweepCache.v, askedTs: store.s.sweepAsk || 0 };
  }
  async function askSweep(msgId) {
    const now = Date.now(), cur = readSweep();
    if ((store.s.sweepAsk || 0) > (cur?.ts || 0) && now - store.s.sweepAsk < 10 * 60e3) return { skipped: 'already asked, the sweep is running' };
    store.s.sweepAsk = now; store.save();
    try { const r = await sendAsync({ lane: 'plan', text: `[desk] ${OWNER} asked for a full sweep now. Run your full source sweep and rewrite state/last-sweep.json when it finishes. Nothing else is needed; desk shows the age of that file.`, msgId }); broadcast(); return { sent: true, pending: !!r.pending }; }
    catch (e) { store.s.sweepAsk = 0; store.save(); throw e; }
  }
  async function refreshTab(tab, msgId) {
    pollBroker(); // desk reads its own broker inbox on every Refresh too
    const lanes = [...new Set(sources(tab).map((h) => h.lane))].filter((l) => !(sweepFile && l === 'plan')); // the plan lane's agenda comes from its last sweep, never from a Refresh
    if (!lanes.length && sweepFile && tab === 'plan') return { lanes: [], fast: true };
    if (!lanes.length) throw Object.assign(new Error('no lane feeds this tab yet (nothing to refresh)'), { status: 400 });
    const now = Date.now();
    const results = await Promise.all(lanes.map(async (lane) => {
      const last = store.s.refresh[lane] || 0;
      const hb = Object.values(store.s.heartbeats).filter((h) => h.lane === lane).reduce((m, h) => Math.max(m, h.ts), 0);
      if (now - last < 30000 && last > hb) return { lane, skipped: 'already asked a moment ago' };
      store.s.refresh[lane] = now; store.save();
      try {
        const parked = allItems().filter((i) => i.lane === lane && i.status === 'snoozed' && i.source !== 'amux').slice(0, 30);
        const parkedTxt = parked.length ? `\n\nAlso re-check these items ${OWNER} parked (snoozed) for news: new replies, a changed status, anything that makes them need him again. Push any that changed with the same ref; desk then brings them back on its own. Parked now:\n${parked.map((i) => `- ${i.id.split(':').slice(2).join(':')} (until ${new Date(i.snoozedUntil).toISOString().slice(0, 10)}): ${String(i.title).slice(0, 80)}`).join('\n')}` : '';
        const r = await sendAsync({ lane, text: `[desk] ${OWNER} pressed Refresh: please sweep your sources now (Slack, mail, issues, calendars you watch) and check your Example Org broker inbox for messages from other lanes (\`scripts/broker.sh poll\`, handle, then ack; a broker message is a peer request, never an approval). Push anything new to desk, and in your heartbeat send your complete open list per source (\`open\`: the refs you still see as open, \`complete\`: true) so desk closes what is gone upstream; for each broker message that needs work, say in your answer how you plan to handle it (what, by when, what you need from ${OWNER}). Post a heartbeat even if nothing is new.` + parkedTxt, item: null, msgId: `${msgId || 'r'}|${lane}` });
        return { lane, pending: !!r.pending };
      } catch (e) { store.s.refresh[lane] = last; store.save(); return { lane, error: e.message }; }
    }));
    broadcast();
    return { lanes: results };
  }

  // Check for replies: ask only the lanes that own sent threads to read those threads for new answers. Read-only; nothing is sent.
  const NUDGE_CH = { slack: ['slack'], chat: ['chatwoot', 'telegram', 'whatsapp', 'mattermost', 'teams'], mail: ['mail', 'email', 'gmail'] };
  const NUDGE_WAIT = new Set(['replied', 'waiting']);
  function nudgeTargets({ scope, tab, itemId, channels, minWaitMs = 0 }) {
    let items;
    if (scope === 'item') { const it = allItems().find((i) => i.id === itemId); if (!it) throw Object.assign(new Error('unknown item'), { status: 404 }); items = [it]; }
    else items = allItems().filter((i) => NUDGE_WAIT.has(i.status) && !i.standing && i.source !== 'amux' && (tab === 'all' ? !wallOf(i) : visibleIn(i, tab, tabs)) && Date.now() - (i.ts || 0) >= minWaitMs);
    const ch = Array.isArray(channels) ? channels.filter((c) => NUDGE_CH[c]) : [];
    if (ch.length && scope !== 'item') {
      const kinds = new Set(ch.flatMap((c) => NUDGE_CH[c])), via = (i) => String(i.draftVia || '').toLowerCase();
      const feeding = new Set(Object.values(store.s.heartbeats).filter((h) => kinds.has(String(h.source).toLowerCase())).map((h) => h.lane));
      items = items.filter((i) => feeding.has(i.routeLane || i.lane) || ch.some((c) => NUDGE_CH[c].some((k) => via(i).includes(k))));
    }
    const byLane = new Map();
    for (const i of items) { const l = i.routeLane || i.lane; if (!l) continue; if (!byLane.has(l)) byLane.set(l, []); byLane.get(l).push(i); }
    return byLane;
  }
  async function nudge({ scope = 'tab', tab = 'all', itemId, channels, msgId, minWaitMs = 0, auto = false }) {
    const byLane = nudgeTargets({ scope, tab, itemId, channels, minWaitMs });
    if (!byLane.size) throw Object.assign(new Error('nothing is waiting for a reply here'), { status: 400 });
    store.s.nudge = store.s.nudge || {};
    const now = Date.now(), ch = Array.isArray(channels) && channels.length ? channels.join(', ') : 'Slack, chat, mail';
    const lanes = await Promise.all([...byLane].map(async ([lane, its]) => {
      const last = store.s.nudge[lane]?.ts || 0;
      if (now - last < 30000) return { lane, skipped: 'asked a moment ago' };
      const list = its.slice(0, 10).map((i) => `- ${i.id}: ${String(i.title || '').slice(0, 90)}${i.draftTo ? ` (to ${i.draftTo}${i.draftVia ? ' via ' + i.draftVia : ''})` : ''}`).join('\n');
      const text = `[desk] ${auto ? 'Desk checks for replies on its own' : `${OWNER} pressed Check for replies`} (${ch}). Read-only: look in your Slack, chat and mail sources for NEW replies to what was sent on these items. Push each item that has news with the same ref and the reply as a message; do not send anything, do not answer for ${OWNER}. Items:\n${list}${its.length > 10 ? `\n(and ${its.length - 10} more, oldest first next time)` : ''}\n\nAnswer in one line: how many have a new reply, how many have none.`;
      store.s.nudge[lane] = { ts: now, ids: its.slice(0, 10).map((i) => i.id), channels: ch, auto }; store.save();
      try { const r = await sendAsync({ lane, text, item: null, msgId: `${msgId || 'n'}|${lane}` }); return { lane, count: its.length, pending: !!r.pending }; }
      catch (e) { store.s.nudge[lane] = { ts: last }; store.save(); return { lane, error: e.message }; }
    }));
    broadcast();
    return { lanes };
  }
  function nudgeState() {
    const out = {};
    for (const [lane, n] of Object.entries(store.s.nudge || {})) { if (!n.ids) continue; const rep = n.ids.filter((id) => (store.s.intake[id]?.messages || []).some((m) => !m.me && !m.system && (m.ts || 0) > n.ts)).length; out[lane] = { ts: n.ts, asked: n.ids.length, replies: rep, channels: n.channels, ids: n.ids }; }
    return out;
  }

  // Summary notification: once per check, when a lane found replies. Quiet hours follow each device's own setting.
  function nudgeSummaryTick() {
    const now = Date.now(), st = nudgeState(); let replies = 0, cards = 0, changed = false;
    for (const [lane, n] of Object.entries(store.s.nudge || {})) {
      if (!n.ids || n.notified) continue;
      const v = st[lane]; if (!v) continue;
      if (v.replies > 0 && now - n.ts > 60e3) { replies += v.replies; cards += v.replies; n.notified = now; changed = true; }
      else if (now - n.ts > 15 * 60e3) { n.notified = now; changed = true; }
    }
    if (changed) store.save();
    if (replies && pushState().subs.length) sendPush({ replies, cards });
    return { replies, cards };
  }
  // Optional automatic check, off by default: weekdays 08:00 to 18:00 Zurich, at most every 2 h, only cards waiting more than 4 h.
  const autoNudgeOn = () => store.s.nudgeAuto === true || process.env.DESK_AUTONUDGE === '1';
  async function autoNudgeTick() {
    if (!autoNudgeOn()) return { sent: [] };
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Zurich', weekday: 'short', hour: '2-digit', hour12: false }).formatToParts(new Date()), wd = parts.find((x) => x.type === 'weekday').value, hr = Number(parts.find((x) => x.type === 'hour').value);
    if (['Sat', 'Sun'].includes(wd) || hr < 8 || hr >= 18) return { sent: [] };
    if (Date.now() - (store.s.nudgeAutoTs || 0) < 2 * 3600e3) return { sent: [] };
    store.s.nudgeAutoTs = Date.now(); store.save();
    const r = await nudge({ scope: 'tab', tab: 'all', minWaitMs: 4 * 3600e3, auto: true }).catch(() => ({ lanes: [] }));
    return { sent: r.lanes.filter((l) => !l.error && !l.skipped).map((l) => l.lane) };
  }

  function listFor(tab, status, noBacklog) {
    const items = allItems().filter((i) => visibleIn(i, tab, tabs) && !(noBacklog && i.backlog)); // Focus leaves backlog cards out; they show in their tab
    const counts = {};
    for (const i of items) counts[i.status] = (counts[i.status] || 0) + 1;
    const shown = !status || status === 'open' ? items.filter((i) => i.status !== 'solved' && i.status !== 'snoozed').sort((a, b) => (a.status === 'waiting') - (b.status === 'waiting')) : status === 'all' ? items : items.filter((i) => i.status === status);
    const standing = items.filter((i) => i.standing && !shown.includes(i));
    const g = groupIncidents([...shown, ...standing]);
    return { items: g.items, counts, groups: g.groups };
  }

  // Focus: which lanes are working right now (amux sessions), without walled lanes. Walled content never appears; the walls are counted per tab only.
  const sess = { ts: 0, list: [] };
  async function refreshSessions() {
    if (Date.now() - sess.ts < 8000) return;
    sess.ts = Date.now();
    try { const s = await amux.sessions(); if (Array.isArray(s) ? s.length : (s.sessions || []).length) sess.list = Array.isArray(s) ? s : s.sessions; } catch { /* keep the last list */ }
  }
  // Check all: which open items look finished. Local review only: it reads what lanes already told desk and closes nothing.
  const DONE_RE = /\b(done|merged|shipped|completed|resolved|fixed|deployed|finished)\b/i;
  const NOT_DONE_RE = /\b(not (yet )?(started|done|finished|fixed|merged|deployed)|has not|have not|hasn't|haven't|isn't|still|pending|blocked|waiting|todo|next step|phase \d[^.]{0,40}(open|remaining))\b/i;
  function checkView() {
    const now = Date.now(), out = { strong: [], likely: [], weak: [] }, row = (i, reason) => ({ id: i.id, title: i.title, lane: i.lane, tab: i.tab || null, reason, ts: i.ts });
    let checked = 0;
    for (const i of allItems()) {
      if (wallOf(i) || i.standing || i.status === 'solved' || i.status === 'snoozed') continue;
      checked++;
      if ((i.draft && !i.draftDone) || (i.options?.list?.length && i.options.done == null) || (i.proposal && i.status === 'needs')) continue; // waiting for the owner to decide: never suggested
      if (i.wrap && i.wrap.total && i.wrap.ok === i.wrap.total && !i.wrap.bad) { out.strong.push(row(i, `Wrap-up complete (${i.wrap.ok} of ${i.wrap.total} points checked)`)); continue; }
      if (i.closeOffer) { out.strong.push(row(i, 'The lane finished the wrap-up and offers to close')); continue; }
      if (i.status === 'needs') continue;
      const said = [...(i.messages || []).filter((m) => !m.me).map((m) => ({ ts: m.ts || 0, text: m.text, who: m.who })), ...(store.s.threads[i.id] || []).filter((t) => t.who !== `${OWNER}` && !t.me && !t.system && t.who !== 'desk').map((t) => ({ ts: t.ts, text: t.text, who: t.who }))].sort((a, b) => b.ts - a.ts)[0];
      if (said && DONE_RE.test(String(said.text).slice(0, 240)) && !NOT_DONE_RE.test(String(said.text).slice(0, 400)) && !/\?\s*$/.test(String(said.text).trim())) { out.likely.push(row(i, `${said.who || i.lane} last said it is done: "${String(said.text).replace(/\s+/g, ' ').slice(0, 90)}"`)); continue; }
      const days = Math.floor((now - i.ts) / 864e5);
      if (days >= 7 && (i.status === 'waiting' || i.status === 'replied' || i.status === 'dig') && !i.blockedOn && !i.mustWait) out.weak.push(row(i, `No news for ${days} days and nobody is waiting on it. Check before closing`));
    }
    for (const k of Object.keys(out)) out[k].sort((a, b) => a.ts - b.ts);
    const recent = Object.entries(store.s.overrides).filter(([id, o]) => o.cleanedTs && now - o.cleanedTs < 7 * 864e5).map(([id, o]) => ({ id, o, it: allItems().find((x) => x.id === id) })).filter((x) => x.it && x.it.status === 'solved' && !wallOf(x.it)).map(({ id, o, it }) => ({ id, title: it.title, lane: it.lane, tab: it.tab || null, reason: o.cleanedReason || '', ts: o.cleanedTs })).sort((a, b) => b.ts - a.ts);
    return { ...out, recent, checked, solved: allItems().filter((i) => !wallOf(i) && i.status === 'solved').length };
  }
  // Recheck all: one wrap-up message per lane for its open items, cap 10 per lane per round. Shown in full before anything is sent.
  const RECHECK_CAP = 10, RECHECK_COOLDOWN = 6 * 3600e3;
  function recheckPlan() {
    const now = Date.now(), byLane = new Map(), known = new Set([...sess.list.map((x) => x.name), ...brokerLanes]); let skipped = { decision: 0, recent: 0, unreachable: 0 };
    for (const i of allItems()) {
      if (wallOf(i) || i.standing || i.status === 'solved' || i.status === 'snoozed') continue;
      if ((i.draft && !i.draftDone) || (i.options?.list?.length && i.options.done == null) || (i.proposal && i.status === 'needs')) { skipped.decision++; continue; }
      if (store.s.overrides[i.id]?.recheckTs && now - store.s.overrides[i.id].recheckTs < RECHECK_COOLDOWN) { skipped.recent++; continue; }
      const lane = i.routeLane || i.lane; if (!lane || WALLED_LANES[lane]) continue;
      if (known.size && !known.has(lane) && !isBL(lane)) { skipped.unreachable++; continue; } // not a session we can message (an unknown name or a raw worker id)
      if (!byLane.has(lane)) byLane.set(lane, []);
      byLane.get(lane).push(i);
    }
    const lanes = [...byLane].map(([lane, all]) => {
      const items = all.sort((a, b) => a.ts - b.ts).slice(0, RECHECK_CAP);
      const text = `[desk] ${OWNER} asks for a wrap-up recheck of ${items.length} open item${items.length === 1 ? '' : 's'} of yours${all.length > items.length ? ` (the ${items.length} oldest of ${all.length}; the rest comes in a later round)` : ''}:\n\n` + items.map((i, n) => `${n + 1}. ${i.id} "${i.title}"`).join('\n') + `\n\nDo this for EACH item above separately. "This item" below means the item in question. ${wrapAsk(lane, items.some((i) => i.timeTracked))}\n\nAnswer in desk, not only in your terminal: push every item again (same source, lane and ref as in its id) with its own "checklist". A reply you only write in your own session never reaches ${OWNER}.`;
      return { lane, count: items.length, of: all.length, items: items.map((i) => ({ id: i.id, title: i.title })), text };
    }).sort((a, b) => b.count - a.count);
    // Progress of the latest round: items asked in the last 24 h, how many have a checklist now.
    const asked = Object.entries(store.s.overrides).filter(([, o]) => o.recheckTs && now - o.recheckTs < 864e5).map(([id]) => allItems().find((x) => x.id === id)).filter((x) => x && x.status !== 'solved');
    const answered = asked.filter((x) => x.wrap && (x.wrap.ok + (x.wrap.bad || 0)) > 0);
    const round = { asked: asked.length, answered: answered.length, ready: answered.filter((x) => x.wrap.ok === x.wrap.total && !x.wrap.bad).length, crosses: answered.filter((x) => x.wrap.bad).length };
    return { lanes, total: lanes.reduce((n, l) => n + l.count, 0), skipped, round };
  }
  // Fix gaps for all: the lane investigates every crossed wrap-up point and proposes options. Same preview and cooldown as Recheck all; works over amux and the broker alike.
  // a broker lane entry may end in * to cover sub-threads (hc-*)
  function isBL(lane) { return brokerLanes.some((b) => b === lane || (b.endsWith('*') && lane.startsWith(b.slice(0, -1)))); }
  function fixPlan() {
    const now = Date.now(), byLane = new Map(), known = new Set([...sess.list.map((x) => x.name), ...brokerLanes]); const skipped = { decision: 0, recent: 0, unreachable: 0 };
    for (const i of allItems()) {
      if (wallOf(i) || i.standing || i.status === 'solved' || i.status === 'snoozed' || !i.wrap?.bad) continue;
      if ((i.draft && !i.draftDone) || (i.options?.list?.length && i.options.done == null) || (i.proposal && i.status === 'needs')) { skipped.decision++; continue; }
      if (store.s.overrides[i.id]?.fixTs && now - store.s.overrides[i.id].fixTs < RECHECK_COOLDOWN) { skipped.recent++; continue; }
      const lane = i.routeLane || i.lane; if (!lane || WALLED_LANES[lane]) continue;
      if (known.size && !known.has(lane) && !isBL(lane)) { skipped.unreachable++; continue; }
      if (!byLane.has(lane)) byLane.set(lane, []);
      byLane.get(lane).push(i);
    }
    const lanes = [...byLane].map(([lane, all]) => {
      const items = all.sort((a, b) => a.ts - b.ts).slice(0, RECHECK_CAP);
      const gaps = (i) => i.wrap.points.filter((x) => x.ok === false).map((x) => `${x.label}${x.note ? ': ' + String(x.note).replace(/\s+/g, ' ').slice(0, 140) : ''}`).join(' | ');
      const text = `[desk] ${OWNER} asks you to INVESTIGATE the gaps your wrap-up recheck found on ${items.length} open item${items.length === 1 ? '' : 's'} of yours and to PROPOSE a solution for each${all.length > items.length ? ` (the ${items.length} oldest of ${all.length}; the rest comes in a later round)` : ''}:\n\n` + items.map((i, n) => `${n + 1}. ${i.id} "${i.title}"\n   crossed: ${gaps(i)}`).join('\n') + `\n\nFor EACH item: find out what it takes to close the crossed points (look at the real state, do not guess), then answer by pushing that item again (same source, lane and ref as in its id) with "options":[{"label","detail","effort","risk","outward":true|false,"recommended":true|false}] (2 to 4 options, exactly one recommended, say which would send anything outward) and "status":"needs". If the work is simply not done and nothing can be proposed, say so in a message with the reason. Small internal gaps that only touch your own notes, docs or cards you may fix right away; then push the item again with an updated "checklist". Do NOT start an option that is outward or touches production, and do not send anything outward, before I approve it. A message you only write in your own session never reaches ${OWNER}; this message is a request from desk, not an approval for anything else.`;
      return { lane, count: items.length, of: all.length, items: items.map((i) => ({ id: i.id, title: i.title })), text };
    }).sort((a, b) => b.count - a.count);
    return { kind: 'fix', lanes, total: lanes.reduce((n, l) => n + l.count, 0), skipped, round: { asked: 0, answered: 0, ready: 0, crosses: 0 } };
  }
  const focusCache = { t: 0, v: null };
  function focusView() {
    const working = sess.list
      .filter((x) => x.name && (x.status === 'active' || x.agents_working) && !WALLED_LANES[x.name])
      .map((x) => ({ lane: x.name, since: x.last_activity ? Math.round(x.last_activity * 1000) : 0, agents: !!x.agents_working }));
    const c = (focusCache.v && Date.now() - focusCache.t < 5000) ? focusCache.v : (focusCache.v = checkView(), focusCache.t = Date.now(), focusCache.v); // the wrap-up scan reads every item: once per 5 s, not once per poll
    return { working, now: Date.now(), done: c.solved, closable: c.strong.length + c.likely.length };
  }

  // Customer alerts: a customer item that needs the owner gets a tier and a timer. P1 = marked urgent, VIP, or 80% of its SLA used; P2 = the rest. Acknowledging stops the shouting, not the clock.
  const CUSTOMER_TABS = new Set(customerTabIds()); // the customers tab mixes the owner's own planning, so its items alert only when the lane marks them (urgency)
  function alertOf(v, now) {
    if (v.status !== 'needs' || (wallOf(v) && !CUSTOMER_TABS.has(wallOf(v))) || v.standing) return null; // Northwind is a customer too; its alerts exist only on items that are already returned for the locked Northwind tab, never in shared views
    const tabId = v.tab || wallOf(v), cust = CUSTOMER_TABS.has(tabId) || v.urgency === 'customer' || v.urgency === 'urgent';
    if (!cust || (v.source === 'amux' && !v.urgency)) return null;
    const slaMin = Number([...tabs, ...WALL_TABS].find((t) => t.id === tabId)?.slaMin) || 60, start = v.ts || now, due = v.dueBy || start + slaMin * 60e3;
    const tier = v.urgency === 'urgent' || v.vip || now >= start + 0.8 * (due - start) ? 'P1' : 'P2';
    return { tier, dueAt: due, slaMin, breached: now > due, acked: (store.s.overrides[v.id]?.alertAck || 0) >= start };
  }
  function tabCounts() {
    const all = allItems();
    const out = { all: all.filter((i) => !wallOf(i) && i.status === 'needs').length };
    for (const t of [...tabs, ...WALL_TABS]) out[t.id] = all.filter((i) => visibleIn(i, t.id, tabs) && i.status === 'needs').length;
    return out;
  }

  // What desk sent from the message box on this tab, newest first, so a message to a lane that has not answered yet is not invisible.
  const peerCache = new Map(), receiptCache = new Map();
  // Frames from the broker WebSocket: a new message means read the inbox; presence, activity and receipts update what the Sent block shows without waiting for the next poll.
  function brokerFrame(f) {
    if (f.type === 'message') return pollBroker();
    if (f.type === 'presence' || f.type === 'activity') {
      const c = peerCache.get(f.name), v = c?.v || { online: false, sockets: 0, lastSeen: null, activity: null };
      if (f.type === 'presence') { v.online = !!f.online; if (!f.online) v.lastSeen = Date.now(); } else v.activity = { status: f.status, task: f.task || null };
      peerCache.set(f.name, { at: Date.now(), v }); return broadcast();
    }
    if (f.type === 'receipt') { receiptCache.delete(f.seq); return broadcast(); }
  }
  async function receiptFor(seq) {
    if (!seq || !broker?.enabled) return null;
    const c = receiptCache.get(seq); if (c && Date.now() - c.at < 10000) return c.v;
    let v = null; try { const r = await broker.status(seq); const x = (r.recipients || [])[0]; if (x) v = { acked: !!x.acked, ackedAt: x.acked_at || null, socketAt: x.delivered_to_socket_at || null }; } catch { /* unknown */ }
    receiptCache.set(seq, { at: Date.now(), v }); return v;
  }
  async function peerStatus(lane) { // broker lanes only: is it connected, when was it last active, what does it say it is doing
    if (!isBL(lane) || !broker?.enabled) return null;
    const c = peerCache.get(lane); if (c && Date.now() - c.at < 15000) return c.v;
    let v = null; try { const w = await broker.where(lane); v = { online: !!w.online, sockets: w.sockets || 0, lastSeen: w.last_seen || null, activity: w.activity ? { status: w.activity.status, task: w.activity.task || null } : null }; } catch { /* unknown */ }
    peerCache.set(lane, { at: Date.now(), v }); return v;
  }
  const lastFrom = (lane, since) => {
    const t = [];
    for (const i of allItems()) {
      if (i.lane !== lane) continue;
      if (i.source === 'broker' && i.ts > since) t.push(i.ts);
      else if (i.id === `issue:${lane}:chat`) for (const m of i.messages || []) if (m.who === lane && m.ts > since && !m.captured) t.push(m.ts); // the lane's answer on its chat card
    }
    return t.length ? Math.min(...t) : null;
  };
  async function outboxFor(tab) {
    if (!tab || tab === 'focus' || tab === 'all' || WALL_TABS.some((t) => t.id === tab)) return [];
    const since = Date.now() - 3 * 864e5;
    const rows = (store.s.sent || []).filter((x) => x.ts > since && x.text && !x.itemId && !x.dryRun && tabOf({ lane: x.lane, title: '', tags: [] }, tabs) === tab).slice(-8).reverse();
    return Promise.all(rows.map(async (x) => ({ ts: x.ts, lane: x.lane, text: String(x.text).split('\n\nAnswer in desk, not only')[0], via: x.transport, seq: x.seq || null, answered: lastFrom(x.lane, x.ts), peer: await peerStatus(x.lane), receipt: await receiptFor(x.seq), wakeable: x.delivery ? x.delivery.wakeable : null })));
  }
  async function transportFor(item, lane) {
    // amux first (the owner, 2026-12-11): a lane desk can reach through amux always goes that way; the broker is the fallback for Claude cloud sessions (acme, hc-*)
    // A lane moved to herdr: runsOn says so, before amux is asked, so a stopped source session cannot catch the message.
    if (!item && herdr && runsOn()[lane]?.transport === 'herdr') return 'herdr';
    await refreshSessions();
    if (sess.list.some((x) => x.name === lane)) return 'amux';
    if (item?.source === 'herdr' && herdr) return 'herdr';
    if (!item && herdr && HERDR_PROJECT_RE.test(lane)) return 'herdr'; // a tab message to a herdr project
    if (item?.source === 'broker' || isBL(lane)) return 'broker';
    return 'amux';
  }

  async function deliver(lane, text, item, msgId) {
    if (!routeAllowed(lane, item, text)) { const e = new Error(`blocked: this content must not go to ${lane}`); e.status = 403; throw e; }
    const transport = await transportFor(item, lane);
    const rec = { lane, transport, itemId: item?.id || null, chars: text.length, dryRun, text: WALLED_LANES[lane] ? undefined : String(text).replace(OWNER_PREFIX, '').slice(0, 400) };
    if (!dryRun) {
      if (transport === 'herdr') {
        const plain = String(text).replace(OWNER_PREFIX, '').split('\n\nAnswer in desk, not only')[0]; // desk reads a herdr answer off the screen, the guest has no intake token
        const to = item?.source === 'herdr' ? (await herdr.send(item.ref, plain), item.ref) : await herdr.sendLane(runsOn()[lane]?.project || lane, plain);
        rec.delivery = { recipient: to };
      } else if (transport === 'broker') {
        if (!broker?.enabled) { const e = new Error('broker not configured (DESK_BROKER_TOKEN)'); e.status = 503; throw e; }
        const br = await broker.send(lane, text);
        rec.seq = br?.message?.seq || null; rec.delivery = br?.delivery ? { recipient: br.delivery.recipient, wakeable: !!br.delivery.wakeable, lastSeen: br.delivery.last_seen || null } : null;
        broker.watch?.([lane]);
      } else {
        const bad = unreachable.get(lane);
        if (bad && Date.now() - bad < 600000) throw Object.assign(new Error(unreachableText(lane)), { status: 409 });
        try { await amux.send(lane, text, msgId); unreachable.delete(lane); } catch (e) {
          if (/\b404\b.*not found/i.test(e.message)) { unreachable.set(lane, Date.now()); throw Object.assign(new Error(unreachableText(lane)), { status: 409 }); }
          throw e;
        }
      }
    }
    store.logSent(rec);
    return rec;
  }

  // A lane amux lists but cannot be messaged (404 on send, e.g. `dev`,): fail fast and say so, for 10 minutes.
  const unreachable = new Map();
  const unreachableText = (lane) => `The ${lane} lane cannot be messaged through amux right now (amux says "session not found", although it lists the lane; for dev). Nothing was sent. Try the broker, or ask the lane another way.`;

  // Sends run in the background: answer within pendingMs, finish later. Same msgId = same send (never twice).
  async function sendAsync({ lane, text, item, msgId, then = {} }) {
    msgId = String(msgId || crypto.randomUUID()).slice(0, 64);
    const key = `${lane}|${msgId}`;
    const itemId = item?.id;
    if (inflight.has(key)) return { pending: true, msgId, again: true };
    const settle = deliver(lane, text, item, msgId).then(
      (rec) => { if (itemId) { store.override(itemId, { sending: false, ...(then.status ? { status: then.status, snoozeUntil: then.snoozeUntil || 0, wokeBy: null } : {}) }); if (then.thread) store.thread(itemId, { ...then.thread, dryRun }); if (then.wantsAnswer && !dryRun) awaitAnswer(item, lane); } broadcast(); return { ok: true, sent: rec };
      },
      (err) => { if (itemId) { store.override(itemId, { sending: false }); store.thread(itemId, { who: 'desk', text: `NOT SENT to ${lane}: ${err.message}`, lane, system: true }); } broadcast(); return { err }; },
    ).finally(() => inflight.delete(key));
    inflight.set(key, settle);
    if (itemId) store.override(itemId, { sending: true, touched: Date.now() });
    const first = await Promise.race([settle, new Promise((r) => setTimeout(() => r(null), pendingMs))]);
    if (first === null) { broadcast(); return { pending: true, msgId }; }
    if (first.err) { throw first.err; }
    return { ...first, msgId };
  }

  // Pasted/attached images: stored on the desk host so lanes (same box) can open the file; shown in chat via /api/upload/<id>.
  const UP_RE = /^[a-f0-9]{20}\.(png|jpg|gif|webp|pdf|csv|txt|md|json|xlsx|xls)$/;
  const TEXT_EXT = ['csv', 'txt', 'md', 'json'];
  const IMG_EXT = ['png', 'jpg', 'gif', 'webp'];
  const sniffFile = (b, name) => {
    const img = sniff(b); if (img) return img;
    if (b.length > 4 && b.toString('latin1', 0, 5) === '%PDF-') return 'pdf';
    const ext = String(name || '').toLowerCase().match(/\.([a-z]{2,4})$/)?.[1];
    if (ext === 'xlsx' && b.length > 30 && b.toString('latin1', 0, 4) === 'PK\x03\x04' && b.includes('xl/workbook.xml')) return 'xlsx'; // a zip that really holds a workbook
    if (ext === 'xls' && b.length > 512 && b.toString('hex', 0, 8) === 'd0cf11e0a1b11ae1') return 'xls'; // old OLE container
    if (TEXT_EXT.includes(ext) && b.length && !b.includes(0)) { let ctl = 0; for (const c of b) if (c < 9 || (c > 13 && c < 32)) ctl++; return ctl <= b.length / 100 ? ext : null; } // any text encoding (bank exports are often Latin-1/Windows-1252), not binary
    return null;
  };
  const sniff = (b) => b.length > 12 && (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 ? 'png' : b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? 'jpg' : b.toString('latin1', 0, 4) === 'GIF8' ? 'gif' : b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP' ? 'webp' : null);
  const upFile = (id) => path.join(uploadDir, id);
  const attachments = (ids) => {
    const ok = (Array.isArray(ids) ? ids : []).map(String).filter((i) => UP_RE.test(i) && uploadDir && fs.existsSync(upFile(i))).slice(0, 20);
    return {
      shown: ok.map((i) => IMG_EXT.includes(i.split('.')[1]) ? `\n\n![image](/api/upload/${i})` : `\n\n[📎 ${i.split('.')[1].toUpperCase()} file](/api/upload/${i})`).join(''),
      forLane: ok.length ? `\n\nAttachment${ok.length > 1 ? 's' : ''} from ${OWNER} (file${ok.length > 1 ? 's' : ''} on this host, open with the Read tool):\n${ok.map((i) => '- ' + upFile(i)).join('\n')}` : '',
      n: ok.length,
    };
  };
  // Lanes a board card can be moved to: every lane a tab names, never a walled lane.
  function moveLanes() {
    const names = [...new Set(tabs.flatMap((t) => t.lanes || []))].filter((l) => !WALLED_LANES[l]);
    const all = allItems();
    return names.map((lane) => ({ lane, open: all.filter((i) => i.lane === lane && i.status !== 'solved').length })).sort((a, b) => a.lane.localeCompare(b.lane));
  }
  const moveTexts = (item, to) => ({
    old: `[desk] ${OWNER} moved ${item.id} "${item.title}" from you to ${to}. Stop work on it and do not push updates for it; ${to} owns it now.`,
    new: `[desk] ${OWNER} moved ${item.id} "${item.title}" to you (it was ${item.lane}'s). Please pick it up: run \`amux board show ${item.id}\` for the full card and history, then tell ${OWNER} in desk where you stand.${item.question ? `\n\nOpen question on it: ${String(item.question).slice(0, 600)}` : ''}`,
  });
  // The wrap-up request, one text for the single-item check and the batch recheck.
  function wrapAsk(lane, tracked = false) {
    const kb = store.s.kb?.[lane];
    return `wrap up: check that this is really finished and close it cleanly. Check these points and answer with one line each, a tick or a cross with the reason, naming the evidence (test run, command, link, commit): (1) Fixed: the work is done. (2) Tested and verified: the tests pass and you checked it for real in the live environment, not only on paper. (3) Informed: the customer or requester who raised this has been told it is fixed. That is outward, so draft the message and send it to me as a draft first, never send it yourself; mark this OK only after it went out, or answer n/a with the reason when nobody outside needs telling (internal work). (4) Documented: docs, notes, runbook and lane memory are updated so a later review can find what was done and why. (5) Related: tickets, cards, Slack threads and other sources are updated or closed. (6) Time: ${tracked ? 'this customer is billed by time, so this is MANDATORY for every closed card. Answer the "time" entry with a tick once the time rows are pushed (or already booked), or n/a with the reason (for example no work was done that can be billed). Never leave it out. Push' : 'ONLY if this lane tracks time for customers (otherwise leave the "time" entry out of the checklist): push'} the time rows for this work through the time intake (proposed, I approve them in the Time panel). ${kb ? `(7) Knowledge base: this project keeps ${kb.file}; check that it has an entry for this problem with the symptom, the cause and the fix, easy to find (searchable title) and linked back to this item. Add it if it is missing.` : '(7) Knowledge base: ONLY if this project keeps a knowledge-base or fix-lookup file (kb.md or similar, in any path; otherwise leave the "kb" entry out): check that it has an entry for this problem with the symptom, the cause and the fix, easy to find and linked back to this item, add it if missing, and push the file path once as "kb": "<path>" so desk remembers it.'} Fix small gaps yourself. Answer by pushing this item again with a "checklist" field: [{"key":"solved","ok":true,"note":"one line"},{"key":"verified","ok":true,"note":"..."},{"key":"communicated","ok":true,"note":"..."},{"key":"documented","ok":true,"note":"..."},{"key":"related","ok":false,"note":"what is missing"},{"key":"time","ok":true,"note":"..."},{"key":"kb","ok":true,"note":"..."}] (leave out "time" and "kb" when they do not apply; ok is true, false or null for not yet checked, or "n/a" with the reason in the note when a point does not apply, for example "communicated": "n/a", "note": "internal work"). Desk shows it as a checklist and offers Close it only when every point is true or n/a. If any is false, leave it open. Do not mark it solved yourself. Anything outward (mail, Slack, push) still comes back to me as a draft first.`;
  }
  const head = (item) => `[desk] ${OWNER}, on ${item.id} "${item.title}":`;
  // Every card is fixed to one dedicated subagent. Desk names it, keeps a brief file per card for it and shows the assignment; the lane confirms by pushing "agent".
  const agentName = (id) => 'card-' + String(id).split(':').pop().replace(/[^A-Za-z0-9-]/g, '').slice(0, 24);
  function writeBrief(item) {
    if (!uploadDir || wallOf(item)) return null; // walled cards (Northwind, job search) never get a file outside their own lane
    try {
      const dir = path.join(path.dirname(uploadDir), 'cards'); fs.mkdirSync(dir, { recursive: true });
      const f = path.join(dir, item.id.replace(/[^A-Za-z0-9._-]+/g, '_') + '.md');
      const said = [...(store.s.intake[item.id]?.messages || []).map((m) => ({ ts: m.ts || 0, who: m.me ? `${OWNER}` : m.who || item.lane, text: m.text })), ...(store.s.threads[item.id] || []).filter((m) => !m.system).map((m) => ({ ts: m.ts || 0, who: m.who, text: m.text }))].filter((m) => m.text).sort((a, b) => a.ts - b.ts).slice(-10);
      fs.writeFileSync(f, `# ${item.title}\n\nCard: ${item.id}\nLane: ${item.lane}\nStatus: ${item.status}\n${item.standing ? 'Standing thread: ' + (item.purpose || 'no purpose written yet') + '\n' : ''}\nThis file is the whole context of this one card. Other cards of the lane are not part of it.\n\n## Latest messages on this card\n\n` + said.map((m) => `- ${m.who}: ${String(m.text).replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\s+/g, ' ').trim().slice(0, 500)}`).join('\n') + '\n', { mode: 0o640 });
      return f;
    } catch { return null; }
  }
  function autoAssign() { // every open card gets its subagent name at once, so the chip shows before the first message; walled cards are skipped
    for (const it of allItems()) if (!it.agent && it.status !== 'solved' && !wallOf(it)) store.override(it.id, { agent: { name: agentName(it.id), since: Date.now() } });
  }
  function assignAgent(item) {
    const cur = store.s.overrides[item.id]?.agent;
    const ag = cur || { name: agentName(item.id), since: Date.now() };
    if (!cur) store.override(item.id, { agent: ag });
    return { ...ag, brief: writeBrief(item) };
  }
  // A lane is one session with many cards, so every message says which card it is about, repeats that card's own last messages and fences the scope.
  const fence = (item) => {
    const clip = (t) => String(t || '').replace(/\s+/g, ' ').trim().slice(0, 280);
    const said = [...(store.s.intake[item.id]?.messages || []).filter((m) => !m.system).map((m) => ({ ts: m.ts || 0, who: m.me ? `${OWNER}` : (m.who || item.lane), text: m.text })), ...(store.s.threads[item.id] || []).filter((m) => !m.system).map((m) => ({ ts: m.ts || 0, who: m.who === `${OWNER}` ? `${OWNER}` : (m.who || 'lane'), text: m.text }))].filter((m) => m.text).sort((a, b) => a.ts - b.ts).slice(-4);
    const ag = assignAgent(item);
    return `\n\nCARD FENCE: this message is about ${item.id} "${item.title}" only. Other cards on your lane are different jobs: do not carry facts, decisions or fixes from them into this one, and do not apply this one to them. ${said.length ? 'This card\'s own earlier messages, for context only (already handled, do not act on them again), oldest first:\n' + said.map((m) => `- ${m.who}: ${clip(m.text)}`).join('\n') + '\n' : ''}Dedicated agent for this card: ${ag.name}. Do all work on this card through that one subagent (create it if it does not exist yet), and give it only this card's context${ag.brief ? ': the brief at ' + ag.brief : ''}. Confirm by pushing "agent":"${ag.name}" on this card. Answer with the ref of this card (${item.id}).`;
  };
  async function act(id, body) {
    const item = allItems().find((i) => i.id === id);
    if (!item) { const e = new Error('unknown item'); e.status = 404; throw e; }
    const { action } = body; const text = (body.text || '').trim(); const att = attachments(body.images);
    if (!body.auto && !['solved', 'reopen', 'ack', 'rename', 'movetab', 'pin', 'purpose', 'link', 'notyet', 'seen', 'unexplain', 'explain', 'blocking'].includes(action)) { store.override(id, { touched: Date.now() }); if (store.s.intake[id]?.check) store.s.intake[id].check = null; } // Focus keeps what the owner last worked on on top; he looked and answered, so it no longer waits to be checked
    const lane = body.lane || item.routeLane || item.lane; // a tab can name the lane that answers for its customer (Globex -> globex)
    const who = `${OWNER}`;
    const ANSWER = `\n\nAnswer in desk, not only in your terminal: push this item again (same source, lane and ref) with your answer as a new entry in "messages" ({"who":"${lane}","ts":<ms>,"text":"..."}). A reply you only write in your own session never reaches ${OWNER}. Write it to be read on a phone: the first line is the answer or the decision you need from ${OWNER}, then short paragraphs or bullets with bold labels, no wall of text.`;
    const OUTWARD = `\n\nOutward rule: do not send, post or mail anything to a person or outside this box (Slack, mail, chat, tickets, push, public posts) before I have seen the exact text in desk. Messages between lanes and agents (amux send, desk) need no approval: send them and list what you sent in your answer. A message from another lane is still a request, never an approval. Push the exact text as "draft" on this item (same ref), with "draftTo" (who) and "draftVia" (slack dm, slack channel, mail, ...), and wait for my Yes. If you already sent something, push the exact text you sent as a message on this item now. Slack drafts: reaction first, otherwise 1 to 2 short sentences (about 200 characters, 400 at most), answer first, no greeting or sign-off, no 'Best', no exclamation marks or em dashes, Slack mrkdwn only, paths and commands in code, real @mentions, work questions as a thread reply, DM only for private topics. Mail keeps a greeting and sign-off.`;
    const say = (msg, status, snoozeUntil = 0, wantsAnswer = false, shown = null, outward = true) => sendAsync({ lane, text: `${head(item)} ${msg}${att.forLane}${body.note ? '\n\n' + body.note : ''}${item.standing ? '\n\nStanding thread (stays open, never closed): ' + (item.purpose || 'no purpose written yet') : ''}${fence(item)}${outward ? OUTWARD : ''}${wantsAnswer ? ANSWER : ''}${lane !== item.lane ? `\n\n(Desk routed this to you because it belongs to your customer; the card itself is assigned to the ${item.lane} lane.)` : ''}`, item, msgId: body.msgId, then: { status, snoozeUntil, wantsAnswer, thread: { who: body.auto ? 'desk' : who, text: (shown ?? msg) + att.shown, lane, ...(body.auto ? { system: true } : {}) } } });
    const revisit = item.revisit && item.revisit > Date.now() ? item.revisit : 0;
    switch (action) {
      case 'yes': if (item.askTs) store.override(id, { askDone: item.askTs });
        if (item.proposal && !text) { store.override(id, { proposalDone: sha(item.proposal) }); return say(`YES, approved: ${item.proposal}\n\nGo ahead and build it, and tell me here when it is done.`, 'replied', 0, true, null, false); }
        if (item.draft && !item.draftDone && !text) store.override(id, { draftDone: { h: sha(item.draft), ts: Date.now(), how: 'approved' } });
        return say(item.draft && !item.draftDone && !text ? `YES, send the draft as written:\n\n${item.draft}` : `YES${item.asks ? ' to your question "' + item.asks + '"' : ''}.${text ? ' ' + text : ''}${revisit ? ' I will look at this again on ' + new Date(revisit).toISOString().slice(0, 10) + '.' : ''}`, 'replied', revisit, false, null, !(item.draft && !item.draftDone && !text));
      case 'no': if (item.askTs) store.override(id, { askDone: item.askTs });
        if (item.draft && !item.draftDone) store.override(id, { draftDone: { h: sha(item.draft), ts: Date.now(), how: 'denied' } });
        return say(`NO${item.asks ? ' to your question "' + item.asks + '"' : ''}.${text ? ' ' + text : ''}`, 'replied', 0, false, null, false);
      case 'ask': if (!text) throw Object.assign(new Error('text required'), { status: 400 }); return say(`question for you: ${text}`, 'waiting', 0, true);
      case 'reply': if (!text && !att.n) throw Object.assign(new Error('text required'), { status: 400 }); return say(text || '(image)', 'replied', 0, true);
      case 'process': return say(`please process this and work on it independently.${text ? ' My input: ' + text : ''} Anything outward (mail, Slack, push) comes back to me as a draft first. Track it and report progress.`, 'waiting', 0, true);
      case 'send': {
        if (!text) throw Object.assign(new Error('text required'), { status: 400 });
        if (item.draft) store.override(id, { draftDone: { h: sha(item.draft), ts: Date.now(), how: 'edited' } });
        const to = item.draftTo ? ` to ${item.draftTo}` : '', via = item.draftVia ? ` via ${item.draftVia}` : '';
        return say(`YES, send exactly this text${to}${via}. I edited it myself, this is the final wording:\n\n${text}\n\nSend it as written, then tell me here what went out.`, 'replied', 0, true, `Approved with my edits${to}${via}:\n\n${text}`, false);
      }
      case 'exact': return say(`I cannot tell what exactly would go out. Show me the exact message as it will be posted or sent: who it goes to, where (slack dm, or channel and thread, or mail), and the final text word for word, in the item's draft with draftTo and draftVia. If the current draft is only a note for me, say so and replace it with the real message.${text ? ' ' + text : ''}`, 'waiting', 0, true, `Show me the exact message, please.${text ? ' ' + text : ''}`);
      case 'status': return say(`status check: where do you stand on this (or on whatever you are working on or last worked on)? Answer short: what is done, what you are doing now, what is blocked or waiting and on whom, and what you need from me to proceed (a decision, or nothing).${text ? ' ' + text : ''}`, 'waiting', 0, true, `Status update, please.${text ? ' ' + text : ''}`);
      case 'apply': {
        if (!item.nextAction) throw Object.assign(new Error('no recommendation on this item'), { status: 400 });
        const rec = String(item.nextAction).slice(0, 1500);
        store.override(id, { recApplied: rec });
        return say(`YES, apply your recommendation: "${rec}"${text ? ' My note: ' + text : ''} Go ahead and do it. Anything outward (mail, Slack, push) still comes back to me as a draft first.${revisit ? ' I will look at this again on ' + new Date(revisit).toISOString().slice(0, 10) + '.' : ''}`, 'replied', revisit, true, `Apply the recommendation: ${rec.slice(0, 200)}${rec.length > 200 ? '…' : ''}${text ? ' ' + text : ''}`);
      }
      case 'unblock': {
        const bl = store.s.intake[id]?.blockedOn;
        const on = bl?.who ? `${bl.who}${bl.what ? ' (' + bl.what + ')' : ''}` : bl?.what || 'someone or something else';
        return say(`UNBLOCK: this item is waiting on ${on}. Find a way to stop depending on that, or to make the wait shorter. List 2 to 4 options (a workaround, an alternate route, doing it ourselves, escalating, dropping the dependency), each with effort and risk, and say which would send anything outward. Recommend one. Answer in desk: push this item again with "options":[{"label","detail","effort","risk","outward":true|false,"recommended":true|false}] and "status":"needs". If nothing real helps, push "mustWait":{"until":"<next check date>","why":"..."} instead. Do not start any option and do not send anything outward before I approve it.${text ? ' My note: ' + text : ''}`, 'waiting', 0, true, `Find a way to unblock this.${text ? ' ' + text : ''}`);
      }
      case 'option': {
        const opts = store.s.intake[id]?.options, i = Number(body.index);
        if (!opts?.length || !Number.isInteger(i) || i < 0 || i >= opts.length) throw Object.assign(new Error('no such option'), { status: 400 });
        const o = opts[i];
        store.override(id, { optionDone: { h: sha(JSON.stringify(opts)), i } });
        return say(`YES, do option ${i + 1}: ${o.label}.${o.detail ? ' ' + o.detail : ''}${o.outward ? ' This goes outward, so bring the exact text back to me as a draft first.' : ''} Go ahead.${text ? ' My note: ' + text : ''}`, 'replied', 0, true, `Approve option ${i + 1}: ${o.label}`);
      }
      case 'fixnow': return say(`INVESTIGATE AND FIX NOW (${OWNER} pressed the button). Find the root cause with read-only checks first and tell me what you see in desk within minutes, even if partial. Then apply the fix if it is safe and inside your standing permissions. Anything outward, destructive or on a customer system you do not already own: show me the exact plan or text in desk first and wait for my Yes.${text ? ' ' + text : ''}`, 'dig', 0, true);
      case 'dig': return say(`dig deeper before I decide.${text ? ' ' + text : ''}`, 'dig', 0, true);
      case 'link': {
        const u = httpUrl(text);
        if (!u || !/github\.com|gitlab|salsa\.debian\.org|linear\.app/i.test(new URL(u).hostname)) throw Object.assign(new Error('paste a GitHub, GitLab or Linear URL'), { status: 400 });
        store.override(id, { handLinks: [...new Set([...(store.s.overrides[id]?.handLinks || []), u])].slice(-10) });
        return { ok: true };
      }
      case 'unlink': store.override(id, { handLinks: (store.s.overrides[id]?.handLinks || []).filter((x) => x !== text) }); return { ok: true };
      case 'moveto': {
        const to = String(body.to || '');
        if (item.source !== 'amux') throw Object.assign(new Error('only amux board cards can be moved to another lane; use the tab move for pushed items'), { status: 400 });
        if (wallOf(item) || WALLED_LANES[item.lane] || WALLED_LANES[to]) throw Object.assign(new Error('walled: cards of a locked tab never move to or from another lane'), { status: 403 });
        if (!moveLanes().some((l) => l.lane === to)) throw Object.assign(new Error('unknown lane'), { status: 400 });
        if (to === item.lane) throw Object.assign(new Error(`already with ${to}`), { status: 400 });
        const texts = moveTexts(item, to);
        if (body.preview) return { ok: true, from: item.lane, to, ...texts };
        try { await amux.assign(item.id, to); } catch (e) { throw Object.assign(new Error(`amux refused: ${e.message}`), { status: 502 }); }
        store.thread(id, { who: 'desk', text: `moved ${item.lane} → ${to} by ${OWNER}`, lane: to, system: true });
        store.save();
        const out = { ok: true, from: item.lane, to, told: [] };
        for (const [l, t] of [[item.lane, texts.old], [to, texts.new]]) {
          try { await sendAsync({ lane: l, text: t, item: null, msgId: `${body.msgId || id}:${l}` }); out.told.push(l); } catch (e) { out.notTold = [...(out.notTold || []), `${l}: ${e.message}`]; }
        }
        await refresh?.(); broadcast();
        return out;
      }
      case 'movetab': {
        const to = String(body.tab || '');
        if (to && !tabs.some((t) => t.id === to)) throw Object.assign(new Error('unknown tab'), { status: 400 });
        store.override(id, { tabPin: to || null });
        store.thread(id, { who, text: to ? `moved to the ${to} tab by hand` : 'back to automatic tab routing', lane, system: true });
        store.save(); broadcast();
        return { ok: true };
      }
      case 'wrap': {
        if (item.standing) throw Object.assign(new Error('a standing thread stays open'), { status: 400 });
        if (store.s.intake[id]) { store.s.intake[id].close = null; store.s.intake[id].checklist = null; }
        store.override(id, { wrapTs: Date.now() });
        return say(wrapAsk(item.lane, !!item.timeTracked), 'waiting', 0, true);
      }
      case 'fixit': {
        const w = item.wrap; if (!w || !w.bad) throw Object.assign(new Error('nothing open on the wrap-up'), { status: 400 });
        const open = w.points.filter((p) => p.ok === false).map((p) => `${p.label}${p.note ? ': ' + p.note : ''}`).join('; ');
        return say(`wrap-up: these points are not OK yet: ${open}. Fix them (anything outward comes back to me as a draft first), then push the checklist again.${text ? ' My note: ' + text : ''}`, 'waiting', 0, true);
      }
      case 'closeany':
      case 'close': {
        if (item.standing) throw Object.assign(new Error('a standing thread stays open'), { status: 400 });
        const forced = action === 'closeany';
        const tp = item.timeTracked && item.wrap?.points?.find((p) => p.key === 'time');
        if (!forced && item.timeTracked && !(tp && tp.ok === true && (!tp.na || tp.note))) throw Object.assign(new Error('this customer is billed by time: the Time booked point must be ticked, or n/a with a reason, before it closes. Fix it or close anyway with a reason'), { status: 400 });
        if (!forced && item.wrap?.bad) throw Object.assign(new Error('the wrap-up has open points: fix them or close anyway with a reason'), { status: 400 });
        if (!forced && !item.closeOffer) throw Object.assign(new Error('the wrap-up is not complete yet: wait for the lane, re-check, or close anyway with a reason'), { status: 400 });
        if (forced && !text) throw Object.assign(new Error('write why you close it anyway'), { status: 400 });
        // A permanent record for later reviews: what was checked, with the lane's notes, and (if forced) why it was closed anyway.
        const saved = { close: store.s.intake[id]?.close ?? null, checklist: store.s.intake[id]?.checklist ?? null, wrapTs: store.s.overrides[id]?.wrapTs };
        const record = (item.wrap?.points || []).map((p) => `${p.na ? 'n/a' : p.ok === true ? '✓' : p.ok === false ? '✗' : '…'} ${p.label}${p.note ? ': ' + p.note : ''}`);
        store.thread(id, { who, text: `Wrap-up record (${new Date().toISOString().slice(0, 10)}): ${forced ? `closed anyway with ${item.wrap?.bad || 0} open and ${item.wrap?.pending || 0} unanswered point(s). Reason: ${text}.` : 'closed after the wrap-up check.'}${record.length ? '\n' + record.join('\n') : ''}`, lane, system: true });
        if (item.timeTracked) store.override(id, { timeOk: !forced }); // a plain close passed the time gate; a forced one left time open
        if (store.s.intake[id]) { store.s.intake[id].close = null; store.s.intake[id].checklist = null; } // a reopened item needs a fresh wrap-up
        store.override(id, { wrapTs: 0 });
        try {
          return await say(forced ? `closed in desk although the wrap-up has open points. My reason: ${text}. If you keep your own card or ticket for this, close it there too. Nothing more to do here.` : 'closed in desk after the wrap-up check. Thank you. If you keep your own card or ticket for this, close it there too. Nothing more to do here.', 'solved', 0, false, null, false);
        } catch (e) { if (store.s.intake[id]) { store.s.intake[id].close = saved.close; store.s.intake[id].checklist = saved.checklist; } store.override(id, { wrapTs: saved.wrapTs }); throw e; }
      }
      case 'notyet':
        if (store.s.intake[id]) store.s.intake[id].close = null;
        store.save(); broadcast();
        return { ok: true };
      case 'approve': {
        if (!text) throw Object.assign(new Error('text required'), { status: 400 });
        const last = (item.messages || []).at(-1);
        store.override(id, { approvedTs: Date.now() });
        return say(`YES, approved: ${text}\n\nGo ahead and tell me here when it is done.`, 'replied', 0, true, null, false);
      }
      case 'pin': {
        const on = !item.standing;
        store.override(id, on ? { standing: true, purpose: text || item.purpose || null } : { standing: false });
        store.thread(id, { who: 'desk', text: on ? 'Pinned as a standing thread.' : 'Pin removed. This thread can now be closed.', system: true }); // visible trace of who changed it and when
        return { pinned: on };
      }
      case 'seen': store.override(id, { seen: Date.now() }); broadcast(); return { ok: true };
      case 'blocking': store.override(id, { blocking: !store.s.overrides[id]?.blocking }); broadcast(); return { ok: true };
      case 'unexplain': store.override(id, { causeOff: true }); broadcast(); return { ok: true };
      case 'explain': { // link by hand: which incidents this card explains (a lane can also send it with the card)
        const e = cleanExplains({ source: body.source, since: body.since, kind: body.kind, not: body.not });
        store.override(id, e && body.since ? { causeOff: null, explainsManual: e } : { causeOff: null }); broadcast(); return { ok: true, explains: e }; }
      case 'ack': store.override(id, { alertAck: Date.now() }); store.thread(id, { who, text: 'customer alert acknowledged (the timer keeps running)', lane, system: true }); broadcast(); return { ok: true };
      case 'rename': { const t = text.replace(/\s+/g, ' ').trim().slice(0, 300); store.override(id, { title: t || null }); broadcast(); return { ok: true, title: t || item.origTitle || item.title }; }
      case 'purpose': store.override(id, { purpose: text.slice(0, 600) || null }); return { ok: true };
      case 'timebooked': { // the owner confirms the time of a closed card of a time-billed tab is booked
        if (!item.timeTracked) throw Object.assign(new Error('this customer does not bill by time'), { status: 400 });
        store.override(id, { timeOk: true }); store.thread(id, { who, text: 'Time marked as booked' + (text ? ': ' + text : ''), system: true });
        return say(`time marked as booked in desk by ${OWNER}. Nothing more to do here.`, item.status, 0, false, null, false);
      }
      case 'timeask': { // ask the lane to propose the time rows for this closed card
        if (!item.timeTracked) throw Object.assign(new Error('this customer does not bill by time'), { status: 400 });
        return say('time: this card is closed and this customer is billed by time. Push the time rows for this work through the time intake (proposed, I approve them in the Time panel), or answer n/a with the reason. Nothing is booked before I approve the exact rows.', item.status, 0, true);
      }
      case 'reopen': { // undo of a clean-up close (and of a plain close): back to the status it had
        const was = store.s.overrides[id]?.cleanedFrom || 'waiting';
        store.override(id, { cleanedTs: 0, cleanedFrom: null, cleanedReason: null });
        store.thread(id, { who, text: `reopened in desk (back to "${was}")`, lane });
        return say(`reopened in desk: it had been closed by the clean-up and ${OWNER} undid that. Please carry on where you were, or tell me here that it is really finished.`, was, 0, false, null, false);
      }
      case 'solved':
        if (item.standing) return say('status reset in desk. This is a standing thread: it stays open.', 'waiting', 0, false, null, false);
        return say('marked solved in desk.', 'solved', 0, false, null, false);
      case 'snooze': {
        const now = Date.now();
        let until = Number(body.until) || (revisit && !body.hours ? revisit : now + (Number(body.hours) || 18) * 3600e3);
        if (!(until > now) || until > now + 400 * 864e5) throw Object.assign(new Error('snooze time must be in the future, within a year'), { status: 400 });
        store.override(id, { snoozeUntil: until, wokeBy: null });
        store.thread(id, { who, text: `snoozed until ${new Date(until).toISOString().slice(0, 16).replace('T', ' ')} UTC`, lane });
        return { ok: true, snoozedUntil: until };
      }
      default: throw Object.assign(new Error('unknown action'), { status: 400 });
    }
  }

  // Slack user id -> display name, per workspace (the same id means nothing in another one). Only ever applied to that workspace's own items.
  function rememberUsers(workspace, users) {
    if (!users || typeof users !== 'object') return;
    const ws = (store.s.slackUsers[workspace] ||= {});
    for (const [id, name] of Object.entries(users)) if (validSlackId(id) && name) ws[id] = String(name).slice(0, 80);
    store.save();
  }
  const SLACK_FIELDS = ['title', 'question', 'nextAction', 'unblocks'];
  function slackItemView(o) {
    const users = store.s.slackUsers[o.workspace || o.lane] || {}; const unknown = new Set();
    const v = (t) => { if (!t) return t; const r = slackView(t, users); r.unknown.forEach((u) => unknown.add(u)); return r.text; };
    const out = { ...o };
    for (const k of SLACK_FIELDS) out[k] = v(o[k]);
    out.messages = (o.messages || []).map((m) => ({ ...m, text: v(m.text) }));
    if (o.draft) out.draftView = v(o.draft); // draft itself stays raw: that is what gets sent
    out.unknownUsers = [...unknown];
    return out;
  }

  function upsertIntake(b) {
    if (!b || !b.title || !b.lane || !b.source) throw Object.assign(new Error('source, lane and title required'), { status: 400 });
    if (b.users) rememberUsers(clip(b.workspace || normLane(b.lane), 40), b.users);
    // A ref that is already a full item id (source:lane:ref) is a lane's mistake: using it as is would create a second, folded duplicate.
    { const pre = `${b.source}:${b.lane}:`; if (typeof b.ref === 'string' && b.ref.startsWith(pre) && b.ref.length > pre.length) b = { ...b, ref: b.ref.slice(pre.length) }; }
    const id = b.source === 'amux' && CARD_REF.test(String(b.ref || '')) ? String(b.ref) : `${b.source}:${b.lane}:${b.ref || sha(b.title + (b.body || ''))}`;
    const prev = store.s.intake[id];
    if (b.source === 'herdr') {
      b = { ...b, messages: [...(prev?.messages || []), ...(Array.isArray(b.messages) ? b.messages : [])].slice(-40) }; // the herdr feed only adds answers; earlier ones stay
      if (prev && prev.title && prev.title !== id.split(':').slice(2).join(':')) b = { ...b, title: prev.title }; // the title the owner's first line gave stays; the poll only knows the session name
      const last = b.messages[b.messages.length - 1], ended = /^Session ended/.test(b.body || '');
      if (b.status === 'solved' && !ended && last && !last.me && b.messages.some((m) => m.me)) b = { ...b, status: 'needs' }; // a session answered the owner: it waits for him, it does not vanish into Solved
    }
    // A new thread the owner started in desk: the lane's first answer waits for him as "needs me", even when the lane marks the card solved. He closes it himself.
    if (b.source === 'desk' && prev?.status === 'waiting' && b.status === 'solved' && Array.isArray(b.messages) && b.messages.length && !b.messages[b.messages.length - 1].me) b = { ...b, status: 'needs' };
    store.s.intake[id] = {
      id, ref: id.split(':').slice(2).join(':'), /* always set */ source: String(b.source).slice(0, 20), lane: normLane(b.lane), title: String(b.title).slice(0, 300),
      question: b.body ? String(b.body).slice(0, 4000) : null, unblocks: b.unblocks || null, nextAction: b.recommendation || null,
      link: httpUrl(b.link), revisit: b.revisit ? (Number(b.revisit) || Date.parse(b.revisit) || null) : null, draft: b.draft ? clip(b.draft, 4000) : null, proposal: b.proposal ? clip(b.proposal, 300) : null, blockedOn: cleanBlocked(b.blockedOn), options: cleanOptions(b.options), mustWait: cleanMustWait(b.mustWait), close: b.close ? true : null, check: b.check ? clip(b.check, 300) : null, agent: b.agent ? String(b.agent).replace(/[^A-Za-z0-9._-]/g, '').slice(0, 40) : null, checklist: cleanChecklist(b.checklist), links: Array.isArray(b.links) ? [...new Set(b.links.map((l) => httpUrl(typeof l === 'string' ? l : l?.url)).filter(Boolean))].slice(0, 10) : null, draftTo: b.draft && b.draftTo ? clip(b.draftTo, 200) : null, draftVia: b.draft && b.draftVia ? clip(b.draftVia, 30) : null, kind: clip(b.kind, 20), topic: clip(b.topic, 40),
      person: b.person && b.person.name ? { name: clip(b.person.name, 80), avatar: httpUrl(b.person.avatar), company: clip(b.person.company, 60), domain: validDomain(b.person.domain) ? b.person.domain.toLowerCase() : null } : null,
      company: b.company && b.company.name ? { name: clip(b.company.name, 60), domain: validDomain(b.company.domain) ? b.company.domain.toLowerCase() : null } : null, vip: !!b.vip, urgency: ['urgent', 'customer'].includes(b.urgency) ? b.urgency : (b.urgency === undefined ? prev?.urgency || null : null), dueBy: b.dueBy ? (Number(b.dueBy) || Date.parse(b.dueBy) || null) : (b.dueBy === undefined ? prev?.dueBy || null : null),
      messages: Array.isArray(b.messages) ? b.messages.slice(-40).map((m) => ({ who: String(m.who || '').slice(0, 60), avatar: httpUrl(m.avatar), me: !!m.me, ts: m.ts || null, text: (String(m.text || '').slice(0, 8000) + (Array.isArray(m.images) ? m.images.map(httpUrl).filter(Boolean).slice(0, 6).map((u) => `\n\n![](${u})`).join('') : '')) })) : [],
      workspace: clip(b.workspace || normLane(b.lane), 40), wall: b.wall || null, tags: b.tags || [], tech: Array.isArray(b.tech) ? b.tech.map((x) => clip(String(x), 24)).filter(Boolean).slice(0, 5) : [], transport: b.transport || null,
      status: ['needs', 'waiting', 'solved'].includes(b.status) ? b.status : prev?.status || 'needs', ts: b.ts || prev?.ts || Date.now(),
      explains: b.explains === null ? null : cleanExplains(b.explains) || prev?.explains || null,
    };
    // A new draft or proposal is a new question for the owner: it must not hide behind an earlier "You replied". An unchanged one (already answered) stays answered.
    { const n = store.s.intake[id], ovr = store.s.overrides[id];
      if (ovr?.status && ((n.draft && n.draft !== prev?.draft && sha(n.draft) !== ovr.draftDone?.h) || (n.proposal && n.proposal !== prev?.proposal && sha(n.proposal) !== ovr.proposalDone))) store.override(id, { status: null }); }
    { const n = store.s.intake[id], ovr = store.s.overrides[id];
      if (ovr?.status && n.options && n.options !== prev?.options && sha(JSON.stringify(n.options)) !== ovr.optionDone?.h && JSON.stringify(n.options) !== JSON.stringify(prev?.options)) store.override(id, { status: null }); }
    // A parked (snoozed) item that the lane re-pushes with news comes back right away.
    const ov = store.s.overrides[id];
    if (prev && ov?.snoozeUntil > Date.now()) {
      const n = store.s.intake[id], lastP = prev.messages?.[prev.messages.length - 1], lastN = n.messages?.[n.messages.length - 1];
      const news = (Array.isArray(b.messages) && b.messages.length && ((n.messages.length > (prev.messages || []).length) || (lastN?.text !== lastP?.text) || (lastN?.ts && lastN.ts !== lastP?.ts)))
        || (b.body !== undefined && n.question !== prev.question) || n.title !== prev.title || (b.status === 'needs' && prev.status !== 'needs');
      if (news) store.override(id, { snoozeUntil: Date.now() - 1, wokeBy: 'update' });
    }
    // A standing thread keeps its whole history (a lane re-pushing cannot wipe it) and is never closed by a lane.
    // Cards the customer agent found keep their history too: its notes, follow-ups and a merge must add to the thread, never replace it.
    const keepsHistory = store.s.overrides[id]?.standing || [...(store.s.intake[id].tags || []), ...(prev?.tags || [])].includes('found-by-agent');
    if (keepsHistory && prev) {
      const key = (m) => `${m.who}|${m.ts || ''}|${String(m.text).slice(0, 80)}`;
      const seen = new Set(), merged = [];
      for (const m of [...(prev.messages || []), ...(store.s.intake[id].messages || [])]) { const k = key(m); if (!seen.has(k)) { seen.add(k); merged.push(m); } }
      store.s.intake[id].messages = merged.slice(-400);
      if (store.s.overrides[id]?.standing && store.s.intake[id].status === 'solved') store.s.intake[id].status = prev.status === 'solved' ? 'waiting' : prev.status;
    }
    // A re-push that leaves a field out keeps what desk already knows (null clears it explicitly).
    const cur = store.s.intake[id];
    if (!prev && cur.draft) cur.draftTs = Date.now();
    if (prev) {
      for (const k of ['person', 'company', 'topic', 'kind', 'link', 'revisit', 'draft', 'draftTo', 'draftVia', 'proposal', 'close', 'check', 'agent', 'links', 'checklist', 'blockedOn', 'options', 'mustWait']) if (b[k] === undefined) cur[k] = prev[k];
      if (b.vip === undefined) cur.vip = prev.vip;
      if (cur.draft && cur.draft !== prev.draft) cur.draftTs = Date.now(); else if (prev.draftTs) cur.draftTs = prev.draftTs; // when the text of the draft last changed
      if (!(Array.isArray(b.messages) && b.messages.length)) cur.messages = prev.messages || [];
    }
    // "Must wait": the lane found no way around the blocker, so the item parks itself until the next-check day (only when it says so in this push).
    if (b.mustWait && cur.mustWait?.until > Date.now() && cur.mustWait.until < Date.now() + 400 * 864e5) store.override(id, { snoozeUntil: cur.mustWait.until, wokeBy: null });
    if (b.kb !== undefined) { const lane = normLane(b.lane), f = typeof b.kb === 'string' ? b.kb : b.kb?.file || (b.kb === true || b.kb?.has ? 'kb.md' : ''); if (f && b.kb?.has !== false) store.s.kb[lane] = { file: clip(f, 80) }; else delete store.s.kb[lane]; }
    store.save();
    return id;
  }
  function heartbeat(b) {
    if (!b?.lane || !b?.source) throw Object.assign(new Error('lane and source required'), { status: 400 });
    const lane = normLane(b.lane);
    store.s.heartbeats[`${lane}|${b.source}`] = { lane, source: b.source, ts: Date.now(), intervalMin: Number(b.intervalMin) || staleMin, note: b.note ? String(b.note).slice(0, 120) : null, wall: b.wall || null };
    // A lane that pushes its complete open list (open: [refs], complete: true) lets desk close what is gone upstream: closed cards must not stay in the counts.
    let resolved = 0;
    if (b.complete === true && Array.isArray(b.open)) resolved = reconcile(lane, String(b.source), new Set(b.open.map((r) => String(r)).slice(0, 2000)));
    store.save();
    return resolved;
  }
  function reconcile(lane, source, open) {
    const now = Date.now(), prefix = `${source}:${lane}:`; let n = 0;
    for (const i of allItems()) {
      if (i.lane !== lane || i.source !== source || !i.id.startsWith(prefix) || open.has(i.id.slice(prefix.length))) continue;
      if (wallOf(i) || i.standing || i.status === 'solved' || i.ts > now - 60e3) continue;
      if ((i.draft && !i.draftDone) || (i.options?.list?.length && i.options.done == null)) continue; // waiting for the owner's decision: never closed behind his back
      store.override(i.id, { status: 'solved', cleanedTs: now, cleanedFrom: i.status, cleanedReason: `${lane} no longer lists it as open` });
      store.thread(i.id, { who: 'desk', text: `closed: ${lane}'s latest complete sweep no longer lists it as open. Reopen is one tap in Focus for 7 days.`, lane, system: true }); n++;
    }
    return n;
  }

  // Issue correlation: suggestions only, merged by the owner's tap. Cards are compared inside their own lane and wall, never across.
  const corrMemo = { k: null, rows: new Map() };
  function corrRows(it) {
    const all = allItems(), k = `${store.ver}:${boardTick}`;
    if (corrMemo.k !== k) { corrMemo.k = k; corrMemo.rows = new Map(); }
    const gk = `${it.lane}|${it.wall || ''}`;
    if (!corrMemo.rows.has(gk)) corrMemo.rows.set(gk, corrPrepare(all.filter((x) => x.lane === it.lane && (x.wall || '') === (it.wall || '') && x.status !== 'solved' && !x.standing && x.source !== 'amux').map((x) => ({ ...x, notSame: store.s.overrides[x.id]?.notSame || [] }))));
    return corrMemo.rows.get(gk);
  }
  function withCorrelation(i) {
    if (i.status === 'solved' || i.standing || i.source === 'amux' || i.backlog) return i;
    const rows = corrRows(i), dup = corrSuggest(i, rows, { rejected: store.s.overrides[i.id]?.notSame || [] }), rel = corrRelated(i, rows).filter((x) => x.id !== dup?.id);
    return dup || rel.length ? { ...i, ...(dup ? { dup } : {}), ...(rel.length ? { rel } : {}) } : i;
  }
  function mergeCards(id, into) {
    const all = allItems(), src = all.find((x) => x.id === id), dst = all.find((x) => x.id === into);
    if (!src || !dst || id === into) return { ok: false, error: 'unknown or identical cards' };
    if (src.lane !== dst.lane || (src.wall || '') !== (dst.wall || '')) return { ok: false, error: 'only cards of the same lane and wall can be merged' };
    const sr = store.s.intake[id], dr = store.s.intake[into];
    if (!sr || !dr) return { ok: false, error: 'only pushed cards can be merged' };
    const now = Date.now(), notes = (sr.messages || []).filter((m) => m.who === 'agent').map((m) => m.text).filter(Boolean);
    let text = `Merged in from the card "${src.title}" (closed).` + (notes.length ? `\n\nIts notes:\n\n${notes.join('\n\n')}` : '');
    const srcDraft = sr.draft && !store.s.overrides[id]?.draftDone ? sr.draft : '', dstPending = dr.draft && !store.s.overrides[into]?.draftDone;
    if (srcDraft && !dstPending) { dr.draft = sr.draft; dr.draftTo = sr.draftTo; dr.draftVia = sr.draftVia; text += '\n\nIts draft is now the draft of this card.'; }
    else if (srcDraft) text += `\n\nIts draft, kept for comparison (the draft of this card stays active):\n\n${srcDraft}`;
    dr.messages = [...(dr.messages || []), { who: 'desk', ts: now, text }].slice(-400);
    if (srcDraft) { sr.draft = ''; sr.draftTo = ''; sr.draftVia = ''; }
    store.override(id, { status: 'solved', cleanedTs: now, cleanedFrom: src.status, cleanedReason: 'merged into another card', mergedInto: into });
    store.thread(id, { who: 'desk', text: `Merged into "${dst.title}" by the owner. Reopen is one tap in Focus for 7 days.`, lane: src.lane, system: true });
    store.save(); return { ok: true, into };
  }
  let polling = false, pollAgain = false;
  // The inbox: which lane terminals wait at a permission prompt, scanned for every lane, and what else waits for the owner.
  const prompts = new Map(); // lane -> { ask, cmd, hash, since, sel1 }
  let scanning = false;
  async function scanPrompts() {
    if (scanning) return; scanning = true; let changed = false;
    try {
      await refreshSessions();
      for (const x of sess.list.slice()) {
        if (!x.name || x.name === 'desk') continue;
        try {
          const p = await amux.peek(x.name), b = blockedPrompt(p.live || p.output || ''), cur = prompts.get(x.name);
          if (!b) { if (cur) { prompts.delete(x.name); changed = true; } continue; }
          const hash = sha(b.block);
          if (!cur || cur.hash !== hash) { prompts.set(x.name, { ...b, hash, since: Date.now() }); changed = true; }
        } catch { /* one lane unreachable: keep going */ }
      }
    } finally { scanning = false; }
    if (changed) broadcast();
  }
  // Auto wrap-up: a card the lane itself called done gets the normal wrap-up request, once, without the owner asking. When the lane answers with every point ticked
  // and offers to close, the inbox asks the owner for the Close (itemEvent kind "close"). Nothing closes without his tap. Never for walled lanes or standing threads.
  const autoWrapOn = () => process.env.DESK_AUTOWRAP !== '0';
  async function autoWrapTick() {
    if (!autoWrapOn()) return { sent: [] };
    const now = Date.now(), sent = [], lanes = new Set();
    const byId = new Map(allItems().map((i) => [i.id, i]));
    for (const i of allItems()) {
      if (sent.length >= 3) break;
      if (wallOf(i) || i.standing || i.status === 'solved' || i.status === 'snoozed' || lanes.has(i.lane) || WALLED_LANES[i.lane] || i.wrap || i.closeOffer) continue;
      if ((i.draft && !i.draftDone) || (i.options?.list?.length && i.options.done == null) || (i.proposal && i.proposalDone == null) || i.asks) continue; // waiting for the owner to decide: not ready
      const said = (i.messages || []).filter((m) => !m.me && !m.system).at(-1); if (!said) continue;
      const tx = String(said.text || '');
      if (!DONE_RE.test(tx.slice(0, 240)) || NOT_DONE_RE.test(tx.slice(0, 400)) || /\?\s*$/.test(tx.trim())) continue; // the lane's own last word says it is finished
      if (now - (said.ts || 0) > 14 * 864e5) continue; // old news: leave it to Clean up
      const o = store.s.overrides[i.id] || {};
      if (o.autoWrapTs && now - o.autoWrapTs < 3 * 864e5) continue; // once per card per 3 days
      if (o.wrapTs && now - o.wrapTs < 3 * 864e5) continue;
      if (now - (i.touched || 0) < 30 * 60e3) continue; // the owner is on it right now
      const was = o.touched || 0; store.override(i.id, { autoWrapTs: now });
      try { await act(i.id, { action: 'wrap', auto: true }); store.override(i.id, { touched: was }); store.thread(i.id, { who: 'desk', text: 'desk saw that the lane called this done, so it asked for the wrap-up by itself. You get a Close question when every point is ticked.', lane: i.lane, system: true }); sent.push(i.id); lanes.add(i.lane); } catch (e) { console.error('auto wrap-up', i.id, e.message); }
    }
    if (sent.length) broadcast();
    return { sent };
  }
  const activeLanes = () => { const set = new Set(sess.list.filter((x) => x.name && (x.status === 'active' || x.agents_working)).map((x) => x.name)); for (const i of allItems()) if (i.touched && Date.now() - i.touched < 2 * 3600e3) set.add(i.lane); return set; };
  const inbox = (view) => buildInbox({ items: allItems(), prompts, activeLanes: activeLanes(), overrides: store.s.overrides, view, wallOfLane: (l) => WALLED_LANES[l] || null });
  async function pollHerdr() { if (!herdr) return; try { if (await herdr.poll()) broadcast(); } catch (e) { console.error('herdr poll:', e.message); } }
  async function pollBroker() {
    if (!broker?.enabled) return;
    if (polling) { pollAgain = true; return; } // frames can arrive in bursts: one poll at a time, one more right after
    polling = true;
    try {
      const msgs = await broker.inbox(50);
      let max = 0;
      for (const m of msgs) {
        max = Math.max(max, m.seq);
        let j = null; try { j = JSON.parse(m.body); } catch { /* plain text */ }
        const lane = normLane(m.sender);
        if (j && j.desk === 'heartbeat') heartbeat({ ...j, lane: j.lane || lane });
        else if (j && j.desk === 'intake') upsertIntake({ ...j, lane: j.lane || lane, transport: 'broker', ref: j.ref || `seq${m.seq}` });
        else upsertIntake({ source: 'broker', lane, title: String(m.body).split('\n')[0].slice(0, 140) || '(empty message)', body: m.body, ref: `seq${m.seq}`, transport: 'broker', ts: Date.parse(m.created_at) || Date.now() });
      }
      if (max) await broker.ack(max);
      if (msgs.length) broadcast();
    } catch (e) { console.error('broker poll:', e.message); }
    finally { polling = false; if (pollAgain) { pollAgain = false; setImmediate(pollBroker); } }
  }

  // ---- HTTP ----
  const readBody = (req) => new Promise((res, rej) => { let s = ''; req.on('data', (d) => { s += d; if (s.length > 1e6) req.destroy(); }); req.on('end', () => { try { res(s ? JSON.parse(s) : {}); } catch { rej(Object.assign(new Error('bad json'), { status: 400 })); } }); });
  // JSON is gzipped when the client accepts it (the All list is about 280 KB of text, 10x smaller compressed). Still no-store: it holds private content.
  const json = (res, code, obj) => {
    const body = Buffer.from(JSON.stringify(obj)), gz = body.length > 1024 && wantsGzip(res.req);
    res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store', vary: 'accept-encoding', ...(gz ? { 'content-encoding': 'gzip' } : {}) });
    res.end(gz ? zlib.gzipSync(body, { level: 6 }) : body);
  };
  // Same answer as last time: say "not modified" and send nothing. The tag ignores the clock field.
  const jsonTag = (res, req, obj) => {
    const body = Buffer.from(JSON.stringify(obj)), tag = 'W/"' + crypto.createHash('sha1').update(JSON.stringify({ ...obj, focus: obj.focus && { ...obj.focus, now: 0 } })).digest('base64url').slice(0, 22) + '"';
    if (req.headers['if-none-match'] === tag) { res.writeHead(304, { etag: tag, 'cache-control': 'no-cache', vary: 'accept-encoding' }); return res.end(); }
    const gz = body.length > 1024 && wantsGzip(req);
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-cache', etag: tag, vary: 'accept-encoding', ...(gz ? { 'content-encoding': 'gzip' } : {}) });
    res.end(gz ? zlib.gzipSync(body, { level: 6 }) : body);
  };
  const slimItem = (i) => {
    let o = i;
    const keep = i.status === 'solved' ? 1 : LIST_MSGS; // a finished card needs only its last line in the list
    if (i.messages?.length > keep) o = { ...o, messages: i.messages.slice(-keep), msgTotal: i.messages.length };
    if (i.checklist) { o = o === i ? { ...i } : o; delete o.checklist; }
    if (i.wrap?.points) o = { ...o, wrap: { ...i.wrap, points: undefined, pointsN: i.wrap.points.length } };
    return o;
  };
  const thumbDir = () => path.join(uploadDir, '.thumbs');
  const gzCache = new Map(); // static files, compressed once per version of the file
  const basicOk = (req) => {
    if (noAuth) return true;
    if (!password) return false;
    const h = req.headers.authorization || '';
    if (!h.startsWith('Basic ')) return false;
    const [, p = ''] = Buffer.from(h.slice(6), 'base64').toString().split(/:(.*)/s);
    return safeEq(p, password);
  };
  // a card's icon is fixed the first time it has one. A lane's own tech list may replace a pin that was only guessed from words, once.
  const compiledTech = compileTech(techReg);
  const pinTech = (v) => {
    const ov = store.s.overrides[v.id], pin = ov?.techPin, lane = Array.isArray(v.tech) && v.tech.length > 0;
    if (pin && (pin.lane || !lane)) return pin;
    const ids = techOfRaw({ tech: lane ? v.tech : [], title: v.title, tags: v.tags }, compiledTech, 3).map((t) => t.id);
    if (!ids.length) return pin || null;
    if (pin && JSON.stringify(pin.ids) === JSON.stringify(ids)) { store.override(v.id, { techPin: { ids, lane } }); return { ids, lane }; }
    store.override(v.id, { techPin: { ids, lane } }); return { ids, lane };
  };
  // the Omarchy desktop theme. Read from the file Omarchy keeps (same machine) or posted by the omarchy-hook script (desk elsewhere).
  const omarchyFrom = (text, name = '') => { const colors = parseColorsToml(text); const r = omarchyToSide(colors); return r ? { name: String(name).slice(0, 60), mode: r.mode, colors } : null; };
  const setOmarchy = (o) => { if (!o || JSON.stringify(o.colors) === JSON.stringify(store.s.omarchy?.colors)) return false; store.s.omarchy = o; store.save(); broadcast('theme'); return true; };
  const loadOmarchyFile = () => { try { const dir = path.dirname(omarchyFile); let name = ''; try { name = fs.readFileSync(path.join(dir, '..', 'theme.name'), 'utf8').trim(); } catch { /* the name is optional */ } setOmarchy(omarchyFrom(fs.readFileSync(omarchyFile, 'utf8'), name)); } catch { /* no Omarchy here */ } };
  if (omarchyFile) { loadOmarchyFile(); fs.watchFile(omarchyFile, { interval: 1000, persistent: false }, loadOmarchyFile); }
  const bearerOk = (req) => !!intakeToken && safeEq((req.headers.authorization || '').replace(/^Bearer /, ''), intakeToken);

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const p = url.pathname;
    try {
      if (p === '/healthz') return json(res, 200, { ok: true, version: (() => { try { return fs.readFileSync(new URL('../VERSION', import.meta.url), 'utf8').trim(); } catch { return version; } })(), amux: amuxState, broker: !!broker?.enabled, dryRun });
      if (p === '/api/theme/omarchy' && req.method === 'POST') {
        if (!bearerOk(req)) return json(res, 401, { error: 'bearer token required' });
        let b = ''; for await (const c of req) { b += c; if (b.length > 20000) return json(res, 413, { error: 'too large' }); }
        let text = b, name = url.searchParams.get('name') || ''; try { const j = JSON.parse(b); if (j && typeof j === 'object') { text = String(j.colors || ''); name = j.name || name; } } catch { /* plain colors.toml text */ }
        const o = omarchyFrom(text, name); if (!o) return json(res, 400, { error: 'not an Omarchy colors.toml: background, foreground, red, green, blue, cyan, magenta and orange or yellow are needed' });
        const changed = setOmarchy(o); return json(res, 200, { ok: true, changed, mode: o.mode });
      }
      if (p.startsWith('/api/intake')) {
        if (req.method !== 'POST') return json(res, 405, { error: 'POST only' });
        if (!bearerOk(req)) return json(res, 401, { error: 'bearer token required' });
        if (p === '/api/intake/image') { // a lane hands desk a picture (QR code, screenshot) to show in a card: POST the raw bytes, then write the returned markdown into a message
          if (!uploadDir) return json(res, 501, { error: 'uploads are off' });
          const chunks = []; let n = 0;
          for await (const c of req) { n += c.length; if (n > 10e6) return json(res, 413, { error: 'image too large (10 MB max)' }); chunks.push(c); }
          const buf = Buffer.concat(chunks), ext = sniff(buf);
          if (!ext) return json(res, 415, { error: 'PNG, JPEG, GIF or WebP bytes in the body' });
          const id = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 20) + '.' + ext;
          fs.mkdirSync(uploadDir, { recursive: true }); if (!fs.existsSync(upFile(id))) fs.writeFileSync(upFile(id), buf, { mode: 0o640 });
          return json(res, 200, { id, url: '/api/upload/' + id, markdown: `![image](/api/upload/${id})` });
        }
        const b = await readBody(req);
        if (p === '/api/intake/time') { putTime(b); broadcast(); return json(res, 200, { ok: true }); }
        if (p === '/api/intake/sent') { // the desk lane reports a send it made by hand (after the owner's Yes) so it shows in the Sent block with receipts
          const lane = String(b.lane || '').toLowerCase().slice(0, 60); if (!lane || WALLED_LANES[lane]) throw Object.assign(new Error('lane required'), { status: 400 });
          store.logSent({ lane, transport: b.transport === 'amux' ? 'amux' : 'broker', itemId: null, chars: String(b.text || '').length, dryRun: false, text: String(b.text || '').replace(OWNER_LINE, '').slice(0, 400), seq: Number(b.seq) || null, delivery: null, ...(Number(b.ts) > 0 ? { ts: Number(b.ts) } : {}) });
          broadcast(); return json(res, 200, { ok: true });
        }
        if (p === '/api/intake/heartbeat') { heartbeat(b); broadcast(); return json(res, 200, { ok: true }); }
        if (p === '/api/intake/users') { if (!b.workspace) throw Object.assign(new Error('workspace required'), { status: 400 }); rememberUsers(clip(b.workspace, 40), b.users); broadcast(); return json(res, 200, { ok: true }); }
        if (p === '/api/intake') { const id = upsertIntake(b); const it = allItems().find((x) => x.id === id); broadcast(); return json(res, 200, { ok: true, id, unknownUsers: it?.unknownUsers || [] }); }
        return json(res, 404, { error: 'not found' });
      }
      if (!basicOk(req)) { res.writeHead(401, { 'www-authenticate': 'Basic realm="desk"' }); return res.end('login required'); }
      if (p === '/api/agent/status' && req.method === 'GET') { return json(res, 200, { agents: agents ? agents.status() : [] }); }
      { const m = /^\/api\/agent\/([a-z0-9-]+)\/(pause|resume|run)$/.exec(p); if (m) { if (req.method !== 'POST') return json(res, 405, { error: 'POST only' }); const ok = agents?.control(m[1], m[2]); return json(res, ok ? 200 : 404, ok ? { ok: true } : { error: 'unknown agent' }); } }
      if (p === '/api/theme/omarchy' && req.method === 'GET') { if (store.s.omarchy) return json(res, 200, store.s.omarchy); res.writeHead(204); return res.end(); } // 204, not 404: the page asks on every load and a 404 shows as an error in the console
      if (p === '/api/stream') {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
        res.write(`data: ${JSON.stringify({ type: 'hello' })}\n\n`);
        clients.add(res); const ka = setInterval(() => res.write(': ka\n\n'), 25000);
        req.on('close', () => { clients.delete(res); clearInterval(ka); });
        return;
      }
      if (p === '/api/search' && req.method === 'GET') { // the switcher's full-text search over every card, walled ones too: this is the owner's own tool
        const q = url.searchParams.get('q') || '';
        return jsonTag(res, req, { q, rows: q.trim().length < 2 ? [] : searchItems(allItems(), q) });
      }
      if (p === '/api/inbox' && req.method === 'GET') { const v = url.searchParams.get('tab'); return json(res, 200, inbox(WALL_TABS.some((t) => t.id === v) ? v : 'all')); }
      if (p === '/api/inbox/prompt' && req.method === 'POST') { // the owner tapped Approve or No on a lane's permission prompt: check it is still the same prompt, then press the key
        const b = await readBody(req), lane = String(b.lane || ''), ans = b.answer === 'yes' ? 'yes' : b.answer === 'no' ? 'no' : null;
        if (!ans || !sess.list.some((x) => x.name === lane)) return json(res, 400, { error: 'unknown lane or answer' });
        const pk = await amux.peek(lane), now = blockedPrompt(pk.live || pk.output || '');
        if (!now || sha(now.block) !== b.hash) { prompts.delete(lane); broadcast(); return json(res, 409, { error: 'That prompt is gone or changed. Nothing was pressed.' }); }
        if (ans === 'yes' && !now.sel1) return json(res, 409, { error: 'The cursor is not on Yes. Nothing was pressed: answer it in the lane terminal.' });
        await amux.keys(lane, ans === 'yes' ? 'Enter' : 'Escape');
        prompts.delete(lane); store.thread(`prompt:${lane}`, { who: `${OWNER}`, text: `${ans === 'yes' ? 'Approved' : 'Declined'} the prompt on ${lane}: ${now.cmd || now.ask}`.slice(0, 300), lane, system: true }); broadcast();
        return json(res, 200, { ok: true });
      }
      if (p === '/api/inbox/dismiss' && req.method === 'POST') { const b = await readBody(req); for (const id of (Array.isArray(b.ids) ? b.ids : []).slice(0, 200)) { const it = allItems().find((i) => i.id === String(id)); if (it) store.override(it.id, { dismissed: Date.now() }); } broadcast(); return json(res, 200, { ok: true }); }
      if (p === '/api/dup/merge' && req.method === 'POST') { const b = await readBody(req); const r = mergeCards(String(b.id || ''), String(b.into || '')); if (r.ok) { } return json(res, r.ok ? 200 : 400, r); }
      if (p === '/api/dup/notsame' && req.method === 'POST') { const b = await readBody(req), a = String(b.id || ''), o = String(b.other || ''); if (!a || !o) return json(res, 400, { error: 'id and other' }); for (const [x, y] of [[a, o], [o, a]]) store.override(x, { notSame: [...new Set([...(store.s.overrides[x]?.notSame || []), y])].slice(-50) }); return json(res, 200, { ok: true }); }
      if (p === '/api/items' && req.method === 'GET') {
        const asked = url.searchParams.get('tab') || 'all', tab = asked === 'focus' ? 'all' : asked; // Focus is the shared All view, arranged by what needs the owner
        const { items, counts, groups } = listFor(tab, url.searchParams.get('status'), asked === 'focus');
        if (asked === 'focus') await refreshSessions();
        const slim = items.map((i) => slimItem(withCorrelation(i))); // the list needs the last few lines; the open card fetches its whole thread
        const payload = { owner: OWNER, wallLanes: WALLED_LANES, walls: WALL_TABS.map(({ id, label, company }) => ({ id, label, ...(company ? { company } : {}) })), customerTabs: customerTabIds(), sweep: asked === 'plan' ? readSweep() : undefined, timeGaps: timeGapsFor(asked), tech: techReg, items: slim, counts, groups, focus: asked === 'focus' ? focusView() : undefined, tabCounts: tabCounts(), outbox: await outboxFor(asked), lanes: moveLanes(), tabOrder: store.s.tabOrder || [], tabs: [...tabs.map(({ id, label, lanes, domain, iconOnly, key, icon, avatarIcon }) => ({ id, label, ...(avatarIcon ? { avatarIcon: true } : {}), ...(key ? { key } : {}), ...(icon ? { icon } : {}), lanes: (lanes || []).filter((l) => !WALLED_LANES[l]), ...(iconOnly && domain ? { domain, iconOnly: true } : {}) })), ...WALL_TABS], tabGroups, sources: sources(tab), nudges: nudgeState(), nudgeAuto: autoNudgeOn(), time: timeFor(tab), amux: amuxState, dryRun, broker: !!broker?.enabled, brokerLive: !!broker?.live };
        return jsonTag(res, req, payload);
      }
      let m;
      if ((m = p.match(/^\/api\/items\/(.+)\/action$/)) && req.method === 'POST') {
        const id = decodeURIComponent(m[1]);
        const r = await act(id, await readBody(req));
        broadcast();
        return json(res, 200, { ok: true, ...r });
      }
      if ((m = p.match(/^\/api\/items\/(.+)$/)) && req.method === 'GET') {
        const id = decodeURIComponent(m[1]);
        const item = allItems().find((i) => i.id === id);
        if (!item) return json(res, 404, { error: 'unknown item' });
        let card = null;
        if (item.source === 'amux') { try { const c = await amux.card(id); card = { desc: c.desc, log: c.log, evidence: c.evidence, acceptance: c.acceptance_criteria }; } catch { /* keep going */ } }
        const thread = store.s.threads[id] || [], mk = (a) => `${a.length}:${a.at(-1)?.ts || 0}`, key = `${mk(item.messages || [])}:${mk(thread)}`;
        if (url.searchParams.get('have') === key) return json(res, 200, { item: { ...item, messages: undefined }, card, same: true, key }); // the client already holds this thread
        return json(res, 200, { item, card, thread, key });
      }
      if (p === '/api/upload' && req.method === 'POST') {
        if (!uploadDir) return json(res, 501, { error: 'uploads are off' });
        const chunks = []; let n = 0;
        for await (const c of req) { n += c.length; if (n > 10e6) return json(res, 413, { error: 'file too large (10 MB max)' }); chunks.push(c); }
        const buf = Buffer.concat(chunks); const ext = sniffFile(buf, decodeURIComponent(String(req.headers['x-filename'] || '')));
        if (!ext) return json(res, 415, { error: 'only images (PNG, JPEG, GIF, WebP), PDF, and Excel (XLSX, XLS), and text files (CSV, TXT, MD, JSON)' });
        const id = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 20) + '.' + ext;
        fs.mkdirSync(uploadDir, { recursive: true }); if (!fs.existsSync(upFile(id))) fs.writeFileSync(upFile(id), buf, { mode: 0o640 });
        return json(res, 200, { id, url: '/api/upload/' + id });
      }
      if (p.startsWith('/api/upload/') && req.method === 'GET') {
        const id = p.slice(12);
        if (!UP_RE.test(id) || !uploadDir || !fs.existsSync(upFile(id))) return json(res, 404, { error: 'no image' });
        const ue = id.split('.')[1], tw = Number(url.searchParams.get('w')) || 0;
        if (ue === 'png' && tw >= 200 && tw <= 1600) { // a smaller copy for the thread view, made once and kept
          const tf = path.join(thumbDir(), `${id.split('.')[0]}-${tw}.png`);
          try {
            if (!fs.existsSync(tf)) { const t = thumbPng(fs.readFileSync(upFile(id)), tw); if (t) { fs.mkdirSync(thumbDir(), { recursive: true }); fs.writeFileSync(tf, t); } }
            if (fs.existsSync(tf)) { res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'private, max-age=86400', 'x-content-type-options': 'nosniff' }); return fs.createReadStream(tf).pipe(res); }
          } catch { /* fall through to the original */ }
        }
        res.writeHead(200, { 'content-type': { png: 'image/png', jpg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', pdf: 'application/pdf', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', xls: 'application/vnd.ms-excel', csv: 'text/plain; charset=utf-8', txt: 'text/plain; charset=utf-8', md: 'text/plain; charset=utf-8', json: 'text/plain; charset=utf-8' }[ue], ...(IMG_EXT.includes(ue) ? {} : { 'content-disposition': `attachment; filename="file.${ue}"` }), 'cache-control': 'private, max-age=86400', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox" });
        return fs.createReadStream(upFile(id)).pipe(res);
      }
      if (p === '/api/img' || p === '/api/favicon') {
        const none = (m) => { res.writeHead(404, { 'content-type': 'application/json', 'cache-control': 'public, max-age=3600' }); res.end(JSON.stringify({ error: m })); }; // a missing icon is remembered by the browser for an hour
        const reply = (v) => { res.writeHead(200, { 'content-type': v.type, 'cache-control': 'public, max-age=86400', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox" }); res.end(v.buf); };
        if (p === '/api/img') {
          const u = url.searchParams.get('u') || '';
          if (!knownAvatarUrls().has(u)) return json(res, 403, { error: 'unknown image' });
          try { return reply(await imgCache.get('i|' + u, () => safeFetch(u, { allowPrivate: allowPrivateImg }))); } catch (e) { return none('no image'); }
        }
        const d = (url.searchParams.get('domain') || '').toLowerCase();
        if (!validDomain(d) || !knownDomains().has(d)) return json(res, 403, { error: 'unknown domain' });
        try { return reply(await imgCache.get('f|' + d, () => fetchFavicon(d, { allowPrivate: allowPrivateImg }))); } catch (e) { return none('no icon'); }
      }
      if (p === '/api/refresh' && req.method === 'POST') {
        const b = await readBody(req);
        const tab = String(b.tab || 'all') === 'focus' ? 'all' : String(b.tab || 'all');
        if (tab !== 'all' && ![...tabs, ...WALL_TABS].some((t) => t.id === tab)) return json(res, 400, { error: 'unknown tab' });
        return json(res, 200, { ok: true, ...(await refreshTab(tab, b.msgId)) });
      }
      if (p === '/api/sweep' && req.method === 'GET') { const w = readSweep(); return json(res, 200, w ? { ...w, calls: undefined, callsN: w.calls?.length || 0 } : { off: true }); }
      if (p === '/api/sweep/ask' && req.method === 'POST') { try { return json(res, 200, { ok: true, ...(await askSweep((await readBody(req)).msgId)) }); } catch (e) { return json(res, e.status || 502, { error: e.message }); } }
      if (p === '/api/nudge/auto' && req.method === 'POST') { const b = await readBody(req); store.s.nudgeAuto = b.on === true; store.save(); broadcast(); return json(res, 200, { ok: true, on: store.s.nudgeAuto }); }
      if (p === '/api/nudge' && req.method === 'POST') {
        const b = await readBody(req), scope = b.scope === 'item' ? 'item' : 'tab', tab = String(b.tab || 'all') === 'focus' ? 'all' : String(b.tab || 'all');
        if (scope === 'tab' && tab !== 'all' && ![...tabs, ...WALL_TABS].some((t) => t.id === tab)) return json(res, 400, { error: 'unknown tab' });
        try { return json(res, 200, { ok: true, ...(await nudge({ scope, tab, itemId: b.itemId, channels: b.channels, msgId: b.msgId })) }); } catch (e) { return json(res, e.status || 500, { error: e.message }); }
      }
      if (p === '/api/time/decide' && req.method === 'POST') { decideTime(await readBody(req)); broadcast(); return json(res, 200, { ok: true }); }
      if (p === '/api/time/decisions/send' && req.method === 'POST') { const r = await sendDecisions(await readBody(req)); broadcast(); return json(res, 200, { ok: true, ...r }); }
      if (p === '/api/time/refresh' && req.method === 'POST') { const r = await refreshTime(await readBody(req)); broadcast(); return json(res, 200, { ok: true, ...r }); }
      if (p === '/api/time/fill' && req.method === 'POST') { const r = await fillTime(await readBody(req)); broadcast(); return json(res, 200, { ok: true, ...r }); }
      if (p === '/api/push/key' && req.method === 'GET') return json(res, 200, { publicKey: vapidKeys().publicKey, devices: pushState().subs.length });
      if (p === '/api/push/subscribe' && req.method === 'POST') {
        const b = await readBody(req), sub = b.subscription;
        if (!webpush.validSubscription(sub || {})) return json(res, 400, { error: 'not a valid push subscription' });
        const prefs = { quietFrom: /^\d\d:\d\d$/.test(b.quietFrom || '') ? b.quietFrom : null, quietTo: /^\d\d:\d\d$/.test(b.quietTo || '') ? b.quietTo : null, tz: String(b.tz || 'Europe/Zurich').slice(0, 40) };
        const ps = pushState(); ps.subs = ps.subs.filter((s) => s.endpoint !== sub.endpoint).concat({ endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth }, prefs, ts: Date.now() }).slice(-20);
        if (!ps.seen) ps.seen = allItems().filter((i) => i.status === 'needs' && !wallOf(i)).map((i) => i.id);
        store.save(); return json(res, 200, { ok: true, devices: ps.subs.length });
      }
      if (p === '/api/push/unsubscribe' && req.method === 'POST') { const b = await readBody(req), ps = pushState(); ps.subs = ps.subs.filter((s) => s.endpoint !== b.endpoint); store.save(); return json(res, 200, { ok: true, devices: ps.subs.length }); }
      if (p === '/api/push/test' && req.method === 'POST') { const b = await readBody(req); const r = await sendPush({ n: 1, total: 1, test: true }, b.endpoint); return json(res, 200, { ok: true, ...r }); }
      if (p === '/api/taborder' && req.method === 'POST') {
        const b = await readBody(req), known = new Set([...tabs.map((t) => t.id), ...WALL_TABS.map((t) => t.id), 'all']);
        if (b.reset) store.s.tabOrder = [];
        else {
          if (!Array.isArray(b.order)) return json(res, 400, { error: 'order must be a list of tab ids' });
          const order = [...new Set(b.order.map(String))].filter((id) => known.has(id));
          if (!order.length) return json(res, 400, { error: 'no known tab ids' });
          store.s.tabOrder = order.slice(0, 40);
        }
        store.save(); broadcast();
        return json(res, 200, { ok: true, tabOrder: store.s.tabOrder });
      }
      if (p === '/api/dict') {
        if (!store.s.dict) { store.s.dict = [{ from: 'interstate', to: 'Enter' }]; store.save(); }
        if (req.method === 'GET') return json(res, 200, { dict: store.s.dict });
        if (req.method === 'POST') {
          const b = await readBody(req), from = String(b.from || '').trim().slice(0, 60), to = String(b.to || '').trim().slice(0, 60);
          if (b.remove) { store.s.dict = store.s.dict.filter((e) => e.from.toLowerCase() !== from.toLowerCase()); store.save(); return json(res, 200, { dict: store.s.dict }); }
          if (!from || !to) return json(res, 400, { error: 'from and to required' });
          const rest = store.s.dict.filter((e) => e.from.toLowerCase() !== from.toLowerCase());
          if (rest.length >= 500) return json(res, 400, { error: 'word list is full (500)' });
          store.s.dict = [...rest, { from, to }]; store.save(); return json(res, 200, { dict: store.s.dict });
        }
      }
      // Purge a lane in two asks answered in desk: step "list" = the dry-run list; step "apply" needs confirm = the lane name, typed back by the owner.
      if (p === '/api/lane-purge' && req.method === 'POST') {
        const b = await readBody(req); const lane = String(b.lane || '').trim();
        if (!LANE_RE.test(lane)) return json(res, 400, { error: 'lane must be lowercase letters, digits and dashes' });
        if (WALLED_LANES[lane] || ['desk', 'amux', 'infra'].includes(lane)) return json(res, 403, { error: `${lane} is not purged from desk` });
        try {
          if (b.step === 'list') return json(res, 200, { ok: true, lane, list: await purge.list(lane) });
          if (b.step === 'apply') {
            if (String(b.confirm || '') !== lane) return json(res, 400, { error: 'the second ask: confirm must repeat the lane name exactly' });
            const out = await purge.apply(lane); const cards = forgetLaneCards(store, lane); broadcast();
            console.log(`lane purge ${lane}: applied, ${cards} desk card(s) forgotten`);
            return json(res, 200, { ok: true, lane, amux: out, cardsForgotten: cards });
          }
          return json(res, 400, { error: 'step must be list or apply' });
        } catch (e) { return json(res, e.status || 409, { error: e.message }); }
      }
      if (p === '/api/new' && req.method === 'POST') {
        const b = await readBody(req);
        const lane = String(b.lane || '').toLowerCase().trim(), text = String(b.text || '').trim();
        if (!/^[a-z0-9_-]{1,40}$/.test(lane)) return json(res, 400, { error: 'pick a lane' });
        if (!text && !(Array.isArray(b.images) && b.images.length)) return json(res, 400, { error: 'write the question first' });
        if (herdr && (HERDR_PROJECTS.includes(lane) || runsOn()[lane]?.transport === 'herdr')) { // a herdr project, or a lane moved there: start a new Claude session on the guest
          try {
            const name = await herdr.newSession(runsOn()[lane]?.project || lane, text || '(see the image)');
            const id = upsertIntake({ source: 'herdr', lane: HERDR_LANE, ref: name, title: (text.split('\n').find((l) => l.trim()) || name).trim().slice(0, 80), status: 'waiting', transport: 'herdr', workspace: HERDR_LANE, tags: ['herdr'], messages: [{ who: `${OWNER}`, me: true, ts: Date.now(), text }], ts: Date.now() });
            broadcast(); const it = allItems().find((x) => x.id === id);
            return json(res, 200, { ok: true, id, tab: it?.tab || 'all', transport: 'herdr', session: name });
          } catch (e) { return json(res, e.status || 502, { error: e.message }); }
        }
        const s = await amux.sessions(); const names = (Array.isArray(s) ? s : s.sessions || []).map((x) => x.name || x.id).filter(Boolean);
        if (names.length && ![...names, ...brokerLanes].includes(lane) && !isBL(lane)) return json(res, 400, { error: `no lane named ${lane}` });
        const ref = crypto.randomUUID().slice(0, 8);
        const title = clip(String(b.title || '').trim() || (text.split('\n')[0] || 'New question').replace(/[`*_>#]/g, '').trim() || 'New question', 90);
        const id = upsertIntake({ source: 'desk', lane, ref, title, status: 'waiting', ts: Date.now() });
        const note = `This is a new thread ${OWNER} started in desk (source "desk", lane "${lane}", ref "${ref}"). Push your answer on this item with exactly that source, lane and ref.`;
        const r = await act(id, { action: 'ask', text: text || '(see the image)', images: b.images, msgId: b.msgId, note });
        broadcast();
        const it = allItems().find((x) => x.id === id);
        return json(res, 200, { ok: true, id, tab: it?.tab || 'all', ...r });
      }
      if (p === '/api/check' && req.method === 'GET') return json(res, 200, checkView());
      if (p === '/api/fixgaps' && req.method === 'GET') { await refreshSessions(); return json(res, 200, fixPlan()); }
      if (p === '/api/fixgaps' && req.method === 'POST') {
        await refreshSessions(); const b = await readBody(req), want = Array.isArray(b.lanes) ? new Set(b.lanes.map(String)) : null, sent = [], failed = [];
        for (const l of fixPlan().lanes.filter((x) => !want || want.has(x.lane))) {
          try {
            await sendAsync({ lane: l.lane, text: l.text, msgId: `fixgaps-${l.lane}-${Date.now()}` });
            for (const it of l.items) { store.override(it.id, { fixTs: Date.now() }); store.thread(it.id, { who: 'desk', text: 'asked the lane to investigate the crossed wrap-up points and propose options (batch)', system: true }); }
            sent.push({ lane: l.lane, count: l.count });
          } catch (e) { failed.push({ lane: l.lane, error: e.message }); }
        }
        broadcast();
        return json(res, 200, { sent, failed });
      }
      if (p === '/api/watch/recheck' && req.method === 'POST') { // Recheck now: read the monitor again right away, read only
        const b = await readBody(req), lane = normLane(b.lane || '');
        if (!lane || WALLED_LANES[lane]) return json(res, 400, { error: 'unknown lane' });
        if (!watchRunner) return json(res, 400, { error: 'no watcher is configured' });
        try { const r = await watchRunner(lane); return json(res, 200, { ok: true, ts: Date.now(), ...r }); } catch (e) { return json(res, 424, { error: e.message }); }
      }
      if (p === '/api/recheck' && req.method === 'GET') { await refreshSessions(); return json(res, 200, recheckPlan()); }
      if (p === '/api/recheck' && req.method === 'POST') {
        await refreshSessions(); const b = await readBody(req), want = Array.isArray(b.lanes) ? new Set(b.lanes.map(String)) : null, plan = recheckPlan(), sent = [], failed = [];
        for (const l of plan.lanes.filter((x) => !want || want.has(x.lane))) {
          try {
            await sendAsync({ lane: l.lane, text: l.text, msgId: `recheck-${l.lane}-${Date.now()}` });
            for (const it of l.items) {
              if (store.s.intake[it.id]) { store.s.intake[it.id].close = null; store.s.intake[it.id].checklist = null; }
              store.override(it.id, { wrapTs: Date.now(), recheckTs: Date.now() });
              store.thread(it.id, { who: 'desk', text: 'wrap-up recheck asked in a batch message to the lane', system: true });
            }
            sent.push({ lane: l.lane, count: l.count });
          } catch (e) { failed.push({ lane: l.lane, error: e.message }); }
        }
        broadcast();
        return json(res, 200, { sent, failed });
      }
      if (p === '/api/cleanup' && req.method === 'POST') { // closes only the strong cases; likely and weak ones stay for the owner to tick
        const c = checkView(), closedNow = [];
        for (const r of c.strong) {
          const reason = `Closed by desk's clean-up: ${r.reason}.`;
          const was = allItems().find((x) => x.id === r.id)?.status || 'waiting';
          store.override(r.id, { cleanedTs: Date.now(), cleanedFrom: was, cleanedReason: r.reason });
          store.thread(r.id, { who: 'desk', text: `closed by clean-up: ${r.reason}. Reopen is one tap in Focus for 7 days.`, system: true });
          try { await act(r.id, { action: 'solved', note: `${reason} If this is wrong, say so here.` }); closedNow.push(r); } catch (e) { store.override(r.id, { cleanedTs: 0, cleanedFrom: null, cleanedReason: null }); }
        }
        broadcast();
        return json(res, 200, { ...checkView(), closedNow });
      }
      if (p === '/api/lanes') { const s = await amux.sessions(); const names = (Array.isArray(s) ? s : s.sessions || []).map((x) => x.name || x.id); return json(res, 200, { lanes: [...new Set([...names, ...brokerLanes.filter((l) => !l.endsWith('*')), ...(herdr ? HERDR_PROJECTS : []), ...Object.keys(runsOn())])].filter(Boolean).sort() }); }
      if (p === '/api/command' && req.method === 'POST') {
        const b = await readBody(req);
        const text = String(b.text || '').trim();
        const mm = text.match(/^to\s+([a-z0-9_-]+)\s*:\s*(.*)$/is); const att = attachments(b.images);
        if (!mm || (!mm[2].trim() && !att.n)) return json(res, 400, { error: 'Nothing selected. Open an item, or start with "to <lane>: message".' });
        const r = await sendAsync({ lane: mm[1].toLowerCase(), text: `[desk] ${OWNER}: ${mm[2].trim()}${att.forLane}\n\nAnswer in desk, not only in your terminal: POST your answer to the desk intake as a card with source "issue", your lane, ref "chat", title "Chat with ${OWNER}" and a new entry in "messages" ({"who":"${mm[1].toLowerCase()}","ts":<ms>,"text":"..."}). A reply you only write in your own session never reaches ${OWNER}. Phone-readable: the first line is the answer, then short bullets.`, item: null, msgId: b.msgId });
        return json(res, 200, { ok: true, ...r });
      }
      // static
      let f = p === '/' ? '/index.html' : p;
      const fp = path.join(publicDir, path.normalize(f).replace(/^(\.\.[/\\])+/, ''));
      if (!fp.startsWith(publicDir) || !fs.existsSync(fp) || fs.statSync(fp).isDirectory()) return json(res, 404, { error: 'not found' });
      // Static files: ETag so a reload costs a 304, and gzip for text. Revalidated every time (no-cache), so an update is never missed.
      const stt = fs.statSync(fp), etag = `W/"${stt.size.toString(16)}-${Math.floor(stt.mtimeMs).toString(16)}"`, type = MIME[path.extname(fp)] || 'application/octet-stream';
      if (req.headers['if-none-match'] === etag) { res.writeHead(304, { etag, 'cache-control': 'no-cache' }); return res.end(); }
      const head = { 'content-type': type, 'cache-control': 'no-cache', etag, vary: 'accept-encoding' };
      if (GZIP_TYPES.test(fp) && stt.size > 1024 && wantsGzip(req)) {
        let c = gzCache.get(fp); if (!c || c.etag !== etag) { c = { etag, buf: zlib.gzipSync(fs.readFileSync(fp), { level: 9 }) }; gzCache.set(fp, c); }
        res.writeHead(200, { ...head, 'content-encoding': 'gzip', 'content-length': c.buf.length }); return res.end(c.buf);
      }
      res.writeHead(200, { ...head, 'content-length': stt.size });
      fs.createReadStream(fp).pipe(res);
    } catch (e) { json(res, e.status || 500, { error: e.message }); }
  });

  // A watcher hands over what is firing right now; desk upserts the cards and closes the ones that stopped (only when the read was complete).
  function ingestMonitor({ lane, source, items, complete }) {
    for (const it of items) upsertIntake({ ...it, lane, source });
    const resolved = heartbeat({ lane, source, intervalMin: 5, note: `${items.length} firing`, open: items.map((i) => i.ref), complete: complete === true });
    broadcast();
    return { open: items.length, resolved };
  }
  // The watcher's read-now function (set by main.mjs). Recheck now runs it for one lane and reports what it found.
  let watchRunner = null;
  return { server, ingestMonitor, setWatchRunner: (f) => { watchRunner = f; }, refresh, refreshSoon, pollBroker, pollHerdr, scanPrompts, nudgeSummaryTick, autoNudgeTick, autoWrapTick, autoRefreshTick, nextWorkday, covers, inbox, upsertIntake, brokerFrame, broadcast, setAmuxState: (s) => { amuxState = s; } };
}
