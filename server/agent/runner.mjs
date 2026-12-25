// One check of one customer profile (#172). Step 1 is plain code: ask the sources what changed, diff against the ledger.
// Step 2 (a model agent) starts only for new or changed items, through the profile's dispatch command, and only below the daily cap.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { Ledger, fingerprint } from './ledger.mjs';
import { hoursState, nextRun } from './hours.mjs';

const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const writeJson = (f, o) => { const t = f + '.tmp'; fs.writeFileSync(t, JSON.stringify(o)); fs.renameSync(t, f); };
const dayOf = (ms, tz) => new Intl.DateTimeFormat('sv-SE', { timeZone: tz }).format(new Date(ms));

// Run a command, JSON in on stdin, text out. Never a shell.
export function execCmd(cmd, { input = '', env = {}, timeoutS = 120 } = {}) {
  return new Promise((resolve) => {
    const t0 = Date.now(); let out = '', err = '';
    const c = spawn(cmd[0], cmd.slice(1), { env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
    const to = setTimeout(() => { try { c.kill('SIGKILL'); } catch { /* gone */ } }, timeoutS * 1000);
    c.stdout.on('data', (d) => { out += d; if (out.length > 4e6) c.kill('SIGKILL'); });
    c.stderr.on('data', (d) => { err += d; });
    c.on('error', (e) => { clearTimeout(to); resolve({ code: -1, out, err: e.message, ms: Date.now() - t0 }); });
    c.on('close', (code) => { clearTimeout(to); resolve({ code, out, err: err.slice(-400), ms: Date.now() - t0 }); });
    c.stdin.on('error', () => {}); c.stdin.end(input);
  });
}

export function createRunner({ profile, intake, exec = execCmd, now = () => new Date() }) {
  const dir = profile.stateDir, ledger = new Ledger(path.join(dir, 'ledger'));
  fs.mkdirSync(dir, { recursive: true });
  const runsFile = path.join(dir, 'runs.json'), cursorFile = path.join(dir, 'cursor.json'), lockFile = path.join(dir, 'running.json'), pauseFile = path.join(dir, 'paused');
  const audit = (o) => fs.appendFileSync(path.join(dir, 'audit.jsonl'), JSON.stringify({ ts: new Date().toISOString(), profile: profile.name, ...o }) + '\n');

  const runs = () => readJson(runsFile, []);
  const todayRuns = () => { const d = dayOf(now().getTime(), profile.tz); return runs().filter((r) => dayOf(r.ts, profile.tz) === d); };
  const isPaused = () => fs.existsSync(pauseFile);
  const lock = () => { const l = readJson(lockFile, null); return l && Date.now() - l.since < 30 * 60e3 ? l : null; };

  async function run({ force = false } = {}) {
    const t = now(), hs = hoursState(profile, t), rec = { id: `r${t.getTime()}`, ts: t.getTime(), kind: 'quiet', sources: {}, cards: [], agentRuns: 0 };
    let ownLock = false;
    const finish = () => { writeJson(runsFile, [...runs(), rec].slice(-400)); if (ownLock) { try { fs.rmSync(lockFile); } catch { /* none */ } } return rec; };
    if (isPaused() && !force) { rec.kind = 'paused'; return finish(); }
    if (!hs.open && !force) { rec.kind = 'off'; rec.why = hs.why; return finish(); }
    if (lock()) { rec.kind = 'skipped'; rec.why = 'a run is already working'; return finish(); }
    writeJson(lockFile, { since: Date.now(), step: 'sources' }); ownLock = true;
    const cursors = readJson(cursorFile, {}), today = todayRuns(), usedRuns = today.reduce((n, r) => n + (r.agentRuns || 0), 0);
    const work = [];
    for (const s of profile.sources) {
      const res = await exec(s.cmd, { env: { AGENT_PROFILE: profile.name, AGENT_SOURCE: s.id, AGENT_CURSOR: String(cursors[s.id] ?? '') }, timeoutS: s.timeoutS });
      let parsed = null; if (res.code === 0) { try { parsed = JSON.parse(res.out); } catch { /* reported below */ } }
      if (!parsed || !Array.isArray(parsed.items)) { rec.sources[s.id] = { ok: false, error: res.code === 0 ? 'answer is not {items:[...]}' : `exit ${res.code}: ${res.err}`.slice(0, 200), ms: res.ms }; continue; }
      let nw = 0, ch = 0, base = 0; const first = cursors[s.id] === undefined && profile.firstRun !== 'cards'; // the first look at a source only learns what is already there: no flood of cards for old items
      for (const it of parsed.items) {
        if (!it.key || !it.title) continue;
        const key = `${s.id}|${it.key}`, fp = fingerprint(it.fingerprint ?? it.text ?? it.title), c = ledger.claim(key, { source: s.id, fp, state: 'new', ref: it.ref || it.key });
        if (c.created && first) { base++; ledger.update(key, { state: 'baseline' }); }
        else if (c.created) { nw++; work.push({ kind: 'new', source: s, item: it, key }); }
        else if (c.row.fp !== fp) { ch++; ledger.update(key, { fp, state: c.row.state === 'solved' ? 'new' : c.row.state }); work.push({ kind: 'changed', source: s, item: it, key, cardId: c.row.cardId }); }
        else if (c.row.state === 'new' && !c.row.cardId) { nw++; ledger.update(key, {}); work.push({ kind: 'new', source: s, item: it, key }); } // seen but never carded (the card call failed): try again, never lose it
        else ledger.update(key, {});
      }
      if (parsed.cursor !== undefined) cursors[s.id] = parsed.cursor;
      rec.sources[s.id] = { ok: true, new: nw, changed: ch, ...(base ? { baseline: base } : {}), seen: parsed.items.length, ms: res.ms };
    }
    // Burst guard (#177): a source that suddenly reports many new items at once is more likely to be splitting one conversation than to hold that many requests.
    // Card the first few, hold the rest behind ONE summary card (nothing is lost, nothing is analysed), and say so on the pill.
    const maxNew = profile.maxNewPerCheck || 5;
    for (const s of profile.sources) {
      const mine = work.filter((w) => w.source === s && w.kind === 'new'); if (mine.length <= maxNew) continue;
      const held = mine.slice(maxNew); for (const w of held) { work.splice(work.indexOf(w), 1); ledger.update(w.key, { state: 'held' }); }
      rec.sources[s.id].held = held.length;
      try { await intake({ source: 'agent', lane: profile.lane, ref: `held-${s.id}-${Date.now()}`, title: `${held.length} more new items from ${s.label || s.id} held back`, status: 'needs', tags: ['found-by-agent'], body: `More than ${maxNew} new items arrived from ${s.label || s.id} in one check, which usually means one conversation split into many messages. The first ${maxNew} have cards; these were held back and not analysed:\n\n` + held.slice(0, 25).map((w) => `- ${String(w.item.title).slice(0, 100)}${w.item.link ? ' ' + w.item.link : ''}`).join('\n') }); } catch (e) { rec.sources[s.id].cardError = String(e.message).slice(0, 120); }
      audit({ action: 'held', source: s.id, n: held.length });
    }
    for (const w of work) { // a card for every new request, on the same ref when it is a follow-up
      const it = w.item, src = it.source || w.source.cardSource || 'agent';
      try {
        const r = await intake({ source: src, lane: profile.lane, ref: it.ref || it.key, title: String(it.title).slice(0, 200), body: it.text ? String(it.text).slice(0, 3800) : undefined, link: it.link, person: it.person, tech: it.tech, tags: ['found-by-agent'], status: 'needs', ...(w.kind === 'changed' ? { messages: [{ who: 'agent', ts: Date.now(), text: `Changed at the source: ${String(it.text || it.title).slice(0, 600)}` }] } : {}) });
        w.cardId = r?.id || w.cardId; ledger.update(w.key, { cardId: w.cardId, state: 'carded' }); rec.cards.push(w.cardId); audit({ action: 'card', kind: w.kind, ref: it.ref || it.key, card: w.cardId });
      } catch (e) { rec.sources[w.source.id].cardError = String(e.message).slice(0, 120); }
    }
    if (work.length && profile.dispatch?.cmd) {
      writeJson(lockFile, { since: Date.now(), step: 'agent' });
      const aiWork = work.filter((w) => !profile.dispatch.sources || profile.dispatch.sources.includes(w.source.id)).slice(0, profile.dispatch.maxPerCheck || 3); // stage A: only the listed sources, a few per check
      const people = new Set(); // one AI run per person per check: the others wait for the next one
      for (const w of aiWork) {
        const who = w.item.person?.name; if (who && people.has(who)) continue; if (who) people.add(who);
        if (usedRuns + rec.agentRuns >= profile.cap) { rec.capped = true; audit({ action: 'capped', cap: profile.cap }); break; }
        const res = await exec(profile.dispatch.cmd, { input: JSON.stringify({ profile: profile.name, lane: profile.lane, kind: w.kind, cardId: w.cardId, key: w.key, item: w.item }), env: { AGENT_PROFILE: profile.name }, timeoutS: profile.dispatch.timeoutS || 900 });
        if (res.code === 0) rec.agentRuns++; audit({ action: 'dispatch', card: w.cardId, code: res.code });
        if (res.code !== 0) rec.sources[w.source.id].dispatchError = res.err.slice(0, 120);
      }
    }
    writeJson(cursorFile, cursors);
    const bad = Object.values(rec.sources).some((x) => !x.ok || x.cardError || x.dispatchError);
    rec.kind = bad ? 'failed' : rec.capped ? 'capped' : work.length ? 'worked' : 'quiet';
    const open = ledger.list().filter((r) => r.state !== 'solved').map((r) => r.ref).filter(Boolean);
    try { await intake({ heartbeat: true, lane: profile.lane, source: `agent-${profile.name}`, intervalMin: profile.hours.everyMin * 2, note: `${rec.kind}: ${work.length} new or changed`, open, complete: !bad }); } catch { /* the next run sends it again */ }
    return finish();
  }

  // What the pill and the panel show.
  function status() {
    const t = now(), hs = hoursState(profile, t), all = runs(), last = all[all.length - 1] || null, l = lock(), today = todayRuns();
    const n = nextRun(profile, t);
    let state = 'idle';
    if (l) state = 'working'; else if (isPaused()) state = 'paused'; else if (!hs.open) state = 'off';
    const stepErr = last && Object.entries(last.sources).map(([id, x]) => x.dispatchError ? `AI step: ${String(x.dispatchError).trim().slice(0, 90)}` : x.cardError ? `card not created: ${String(x.cardError).slice(0, 60)}` : null).find(Boolean);
    if (state !== 'working' && state !== 'paused' && state !== 'off' && last && last.kind === 'failed' && (Object.values(last.sources).some((x) => !x.ok) || stepErr)) state = 'problem';
    return {
      profile: profile.name, lane: profile.lane, tab: profile.tab || profile.lane, state, stepError: state === 'problem' ? stepErr || null : null, step: l?.step || null, since: l?.since || null, why: hs.why, holiday: hs.holiday || null, next: n ? n.getTime() : null, tz: profile.tz,
      hours: profile.hours, cap: profile.cap, runsToday: today.reduce((a, r) => a + (r.agentRuns || 0), 0), checksToday: today.filter((r) => ['quiet', 'worked', 'failed', 'capped'].includes(r.kind)).length,
      today: today.map((r) => ({ ts: r.ts, kind: r.kind, cards: r.cards.length, agentRuns: r.agentRuns })), last: last && { ts: last.ts, kind: last.kind, sources: last.sources },
      sources: profile.sources.map((s) => ({ id: s.id, label: s.label || s.id, ...(last?.sources[s.id] ? { ok: last.sources[s.id].ok, new: last.sources[s.id].new, changed: last.sources[s.id].changed, error: last.sources[s.id].error, ts: last.ts } : {}) })),
      ledger: ledger.counts(), held: Object.values(last?.sources || {}).reduce((a, x) => a + (x.held || 0), 0), log: readLog(dir, 30),
    };
  }
  return { run, status, pause: () => fs.writeFileSync(pauseFile, String(Date.now())), resume: () => { try { fs.rmSync(pauseFile); } catch { /* none */ } }, ledger };
}
function readLog(dir, n) {
  try { return fs.readFileSync(path.join(dir, 'audit.jsonl'), 'utf8').trim().split('\n').slice(-n).reverse().map((l) => JSON.parse(l)); } catch { return []; }
}
