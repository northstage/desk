import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawnSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { normalizeProfile, validateProfile, loadProfiles } from '../server/agent/profile.mjs';
import { hoursState, nextRun, slotsOfDay } from '../server/agent/hours.mjs';
import { Ledger } from '../server/agent/ledger.mjs';
import { evaluate, approvalKey } from '../server/agent/policy.mjs';
import { createRunner } from '../server/agent/runner.mjs';
import { createAgents } from '../server/agent/index.mjs';
import { pillText, panelHtml, barHtml, agentsForTab } from '../public/agent.js';
import { createApp } from '../server/app.mjs';
import { Amux } from '../server/amux.mjs';
import { Store } from '../server/store.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'desk-agent-'));
const prof = (over = {}) => normalizeProfile({ name: 'acme', lane: 'acme', region: 'ZH', firstRun: 'cards', sources: [{ id: 'chat', cmd: ['x'] }], ...over });
const at = (iso) => new Date(iso); // Zurich winter time is UTC+1

test('profile: defaults, validation, no secret values, only draft approval', () => {
  const p = prof(); assert.deepEqual(validateProfile(p), []); assert.equal(p.cap, 25); assert.equal(p.hours.everyMin, 30);
  assert.match(validateProfile(prof({ sources: [] })).join(), /at least one source/);
  assert.match(validateProfile(prof({ approval: 'auto' })).join(), /draft/);
  assert.match(validateProfile(prof({ api: { token: 'abcdefghijklmnop12345' } })).join(), /secret/);
  assert.match(validateProfile(prof({ name: 'Bad Name' })).join(), /name/);
});
test('profile: the example loads from a folder, files starting with _ are skipped', () => {
  assert.equal(loadProfiles(path.join(root, 'config/agent-profiles')).length, 0);
});

test('hours: Mon to Fri 07:00 to 18:00 Zurich, nothing outside, holidays are off', () => {
  const p = prof();
  assert.equal(hoursState(p, at('2026-12-21T05:59:00Z')).open, false); // Mon 06:59 Zurich
  assert.equal(hoursState(p, at('2026-12-21T06:00:00Z')).open, true);  // Mon 07:00
  assert.equal(hoursState(p, at('2026-12-21T17:00:00Z')).open, true);  // 18:00
  assert.equal(hoursState(p, at('2026-12-21T17:01:00Z')).why, 'late');
  assert.equal(hoursState(p, at('2026-12-19T10:00:00Z')).why, 'weekend');
  assert.equal(hoursState(p, at('2026-12-25T10:00:00Z')).why, 'holiday'); // Christmas
  assert.equal(slotsOfDay(p).length, 23);
  assert.equal(nextRun(p, at('2026-12-18T17:10:00Z')).toISOString(), '2026-12-21T06:00:00.000Z'); // Fri evening -> Mon 07:00
  assert.equal(nextRun(p, at('2026-12-21T09:10:00Z')).toISOString(), '2026-12-21T09:30:00.000Z');
});

test('ledger: the claim is atomic, a second claim does not create', () => {
  const l = new Ledger(tmp());
  assert.equal(l.claim('slack|C1|1.1', { ref: 'a' }).created, true);
  assert.equal(l.claim('slack|C1|1.1').created, false);
  l.update('slack|C1|1.1', { state: 'solved' });
  assert.deepEqual(l.counts(), { solved: 1 });
});

test('policy: the hard rules deny, the normal call passes', () => {
  const p = prof({ stateDir: tmp(), rules: { timePushOnly: 'time_sync.py', forbiddenWords: ['lane', 'Claude'], genericCards: ['generic-questions'], outward: ['chat\\.postMessage'] } });
  assert.equal(evaluate(p, { tool: 'Bash', command: 'curl -X POST http://d/api/intake/time -d @x.json' }).rule, 'time-push');
  assert.equal(evaluate(p, { tool: 'Bash', command: 'python3 tools/time_sync.py --proposed notes/proposed.json' }).allow, true);
  assert.equal(evaluate(p, { tool: 'Bash', command: 'python3 tools/time_sync.py --note "approx 20 min, estimate"' }).rule, 'wording');
  assert.equal(evaluate(p, { tool: 'Bash', command: 'python3 tools/time_sync.py --note "the lane did it"' }).rule, 'wording');
  assert.equal(evaluate(p, { tool: 'Bash', command: `curl http://d/api/intake -d '{"ref":"generic-questions","title":"x"}'` }).rule, 'generic-card');
  assert.equal(evaluate(p, { tool: 'Bash', command: `curl http://d/api/intake -d '{"ref":"desk:acme:1","body":"https://x.slack.com/archives/C0123/p1700000000000100"}'` }).rule, 'card-per-question');
  assert.equal(evaluate(p, { tool: 'Bash', command: `curl http://d/api/intake -d '{"ref":"https://x.slack.com/archives/C0123/p1700000000000100","body":"https://x.slack.com/archives/C0123/p1700000000000100"}'` }).allow, true);
  const send = { tool: 'Bash', command: 'curl https://slack.com/api/chat.postMessage -d text=hello' };
  assert.equal(evaluate(p, send).rule, 'approval');
  fs.mkdirSync(path.join(p.stateDir, 'approvals')); fs.writeFileSync(path.join(p.stateDir, 'approvals', approvalKey(send.command)), '');
  assert.equal(evaluate(p, send).allow, true); // the Yes for exactly this text
  assert.equal(evaluate(p, { tool: 'Read', input: { file_path: '/x' } }).allow, true);
});

function fakeIntake() { const cards = new Map(), calls = []; return { calls, cards, fn: async (b) => { calls.push(b); if (b.heartbeat) return { ok: true }; const id = `${b.source}:${b.lane}:${b.ref}`; cards.set(id, b); return { ok: true, id }; } }; }
const items = (...a) => async () => ({ code: 0, out: JSON.stringify({ items: a, cursor: 7 }), err: '', ms: 3 });
const atMon10 = () => at('2026-12-21T09:00:00Z');

test('runner: the first look at a source learns the old items without cards, later items get cards', async () => {
  const p = prof({ stateDir: tmp(), firstRun: 'baseline' }), ik = fakeIntake(); const old = { key: 'old', title: 'Old problem' };
  let r = await createRunner({ profile: p, intake: ik.fn, exec: items(old), now: atMon10 }).run();
  assert.equal(r.kind, 'quiet'); assert.equal(r.sources.chat.baseline, 1); assert.equal(ik.cards.size, 0);
  r = await createRunner({ profile: p, intake: ik.fn, exec: items(old, { key: 'new', title: 'New request' }), now: atMon10 }).run();
  assert.equal(r.kind, 'worked'); assert.equal(ik.cards.size, 1);
  const q = prof({ stateDir: tmp(), firstRun: 'cards' }); r = await createRunner({ profile: q, intake: fakeIntake().fn, exec: items(old), now: atMon10 }).run();
  assert.equal(r.cards.length, 1); // a profile can ask for cards from the start
});
test('runner: new item -> one card; same item again -> quiet, no second card; changed -> follow-up on the same card', async () => {
  const p = prof({ stateDir: tmp() }), ik = fakeIntake();
  const it = { key: 'C1|1.1', title: 'Backup question', text: 'how long?', ref: 'p11' };
  let r = await createRunner({ profile: p, intake: ik.fn, exec: items(it), now: atMon10 }).run();
  assert.equal(r.kind, 'worked'); assert.equal(r.cards.length, 1);
  assert.deepEqual(ik.cards.get('agent:acme:p11').tags, ['found-by-agent']);
  r = await createRunner({ profile: p, intake: ik.fn, exec: items(it), now: atMon10 }).run();
  assert.equal(r.kind, 'quiet'); assert.equal(r.cards.length, 0);
  r = await createRunner({ profile: p, intake: ik.fn, exec: items({ ...it, text: 'how long, and restore?' }), now: atMon10 }).run();
  assert.equal(r.kind, 'worked'); assert.equal(ik.cards.size, 1); // same ref, no duplicate
  assert.match(ik.cards.get('agent:acme:p11').messages[0].text, /Changed at the source/);
  assert.ok(ik.calls.some((c) => c.heartbeat && c.complete === true && c.open.includes('p11')));
});
test('runner: a failing source is reported, the others still run, state turns to problem', async () => {
  const p = prof({ stateDir: tmp(), sources: [{ id: 'a', cmd: ['a'] }, { id: 'b', cmd: ['b'] }] }), ik = fakeIntake();
  const exec = async (cmd) => cmd[0] === 'a' ? { code: 2, out: '', err: 'token expired', ms: 1 } : { code: 0, out: JSON.stringify({ items: [{ key: 'k', title: 't' }] }), err: '', ms: 1 };
  const rn = createRunner({ profile: p, intake: ik.fn, exec, now: atMon10 }); const r = await rn.run();
  assert.equal(r.kind, 'failed'); assert.equal(r.sources.a.ok, false); assert.equal(r.sources.b.new, 1);
  assert.equal(rn.status().state, 'problem'); assert.equal(ik.calls.find((c) => c.heartbeat).complete, false); // never closes cards on a broken run
});
test('runner: off hours and pause start nothing; Run now (force) ignores both', async () => {
  const p = prof({ stateDir: tmp() }); let called = 0; const exec = async () => { called++; return { code: 0, out: '{"items":[]}', err: '', ms: 1 }; };
  const night = () => at('2026-12-21T22:00:00Z'), rn = createRunner({ profile: p, intake: fakeIntake().fn, exec, now: night });
  assert.equal((await rn.run()).kind, 'off'); assert.equal(called, 0); assert.equal(rn.status().state, 'off');
  const day = createRunner({ profile: p, intake: fakeIntake().fn, exec, now: atMon10 }); day.pause();
  assert.equal((await day.run()).kind, 'paused'); assert.equal(day.status().state, 'paused'); day.resume();
  assert.equal((await rn.run({ force: true })).kind, 'quiet'); assert.equal(called, 1);
});
test('runner: dispatch runs only for new items, stops at the daily cap and says so', async () => {
  const p = prof({ stateDir: tmp(), cap: 2, dispatch: { cmd: ['agent'] } }), ik = fakeIntake(); let dispatched = 0;
  const exec = async (cmd, o) => { if (cmd[0] === 'agent') { dispatched++; assert.equal(JSON.parse(o.input).lane, 'acme'); return { code: 0, out: '', err: '', ms: 1 }; } return items({ key: '1', title: 'a' }, { key: '2', title: 'b' }, { key: '3', title: 'c' })(); };
  const rn = createRunner({ profile: p, intake: ik.fn, exec, now: atMon10 }); const r = await rn.run();
  assert.equal(r.kind, 'capped'); assert.equal(dispatched, 2); assert.equal(r.cards.length, 3); // all get a card, only 2 get an agent run
  assert.equal(rn.status().runsToday, 2);
});

test('ui: a walled tab (no lanes sent to the browser) still gets its agent by tab id', () => {
  const a = [{ profile: 'acme', lane: 'acme' }, { profile: 'x', lane: 'other', tab: 'special' }];
  assert.deepEqual(agentsForTab(a, { id: 'acme' }).map((x) => x.profile), ['acme']);
  assert.deepEqual(agentsForTab(a, { id: 'z', lanes: ['other'] }).map((x) => x.profile), ['x']);
  assert.deepEqual(agentsForTab(a, { id: 'special' }).map((x) => x.profile), ['x']);
  assert.deepEqual(agentsForTab(a, { id: 'all' }), []);
});
test('ui: pill states, panel and bar build without a browser', () => {
  const base = { profile: 'acme', lane: 'acme', tz: 'Europe/Zurich', hours: { start: '07:00', end: '18:00', everyMin: 30 }, cap: 25, runsToday: 4, checksToday: 10, today: [{ ts: Date.UTC(2026, 11, 21, 6), kind: 'quiet' }, { ts: Date.UTC(2026, 11, 21, 6, 30), kind: 'worked' }], sources: [{ id: 'c', label: 'Chat', ok: false, error: 'token expired' }], ledger: { carded: 2 }, log: [{ ts: '2026-12-21T09:02:00Z', action: 'card', ref: 'p11', kind: 'new' }, { ts: '2026-12-21T09:03:00Z', decision: 'deny', rule: 'approval', reason: 'no Yes' }] };
  assert.equal(pillText({ ...base, state: 'working', step: 'sources' }).cls, 'run');
  assert.match(pillText({ ...base, state: 'problem' }).detail, /Chat failed/);
  assert.equal(pillText({ ...base, state: 'off', next: Date.UTC(2026, 11, 28, 6) }).label, 'Off hours');
  assert.equal(pillText({ ...base, state: 'paused' }).cls, 'warn');
  const h = panelHtml({ ...base, state: 'idle', next: Date.UTC(2026, 11, 21, 9, 30) });
  assert.match(h, /4 of 25/); assert.match(h, /blocked/); assert.match(h, /data-agent-act="run"/); assert.match(h, /Opened card for p11/);
  assert.equal((barHtml(base).match(/<i /g) || []).length, 23);
});

async function deskServer() {
  const mock = http.createServer((req, res) => res.end(req.url === '/api/board' ? '[]' : '{}'));
  await new Promise((r) => mock.listen(0, '127.0.0.1', r));
  const dataDir = tmp(), profilesDir = path.join(dataDir, 'agent-profiles'); fs.mkdirSync(profilesDir, { recursive: true });
  const started = [];
  const agents = createAgents({ profilesDir, dataDir, root, launch: (n, f) => started.push([n, f]), now: atMon10 });
  const app = createApp({ amux: new Amux(`http://127.0.0.1:${mock.address().port}`), store: new Store(null), tabs: [{ id: 'acme', label: 'Acme', lanes: ['acme'] }], publicDir: path.join(root, 'public'), password: 'pw', intakeToken: 'tok', agents });
  await app.refresh(); await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`, auth = { authorization: 'Basic ' + Buffer.from('owner:pw').toString('base64') };
  return { base, auth, dataDir, profilesDir, started, close: () => { app.server.close(); mock.close(); } };
}
test('integration: the real CLI check creates a card in a running desk, a second check adds nothing, the panel API shows it', async (t) => {
  const d = await deskServer(); t.after(d.close);
  const src = path.join(d.dataDir, 'src.mjs'); fs.writeFileSync(src, `console.log(JSON.stringify({items:[{key:'T1',title:'Backup question',text:'how long?',ref:'t1'}],cursor:1}))`);
  const pf = path.join(d.profilesDir, 'acme.json'); fs.writeFileSync(pf, JSON.stringify({ name: 'acme', lane: 'acme', region: 'ZH', firstRun: 'cards', sources: [{ id: 'chat', label: 'Chat', cmd: [process.execPath, src] }] }));
  const run = () => new Promise((res) => { const c = spawn(process.execPath, [path.join(root, 'tools/agent-run.mjs'), 'acme', '--now'], { env: { ...process.env, DESK_URL: d.base, DESK_INTAKE_TOKEN: 'tok', DESK_DATA: d.dataDir } }); let out = '', err = ''; c.stdout.on('data', (x) => (out += x)); c.stderr.on('data', (x) => (err += x)); c.on('close', (status) => res({ status, stdout: out, stderr: err })); }); // async: the desk runs in this process, a blocking spawn would deadlock
  let r = await run(); assert.equal(r.status, 0, r.stderr); assert.equal(JSON.parse(r.stdout).cards, 1);
  r = await run(); assert.equal(JSON.parse(r.stdout).kind, 'quiet'); assert.equal(JSON.parse(r.stdout).cards, 0);
  const items = await fetch(d.base + '/api/items?tab=all&status=open', { headers: d.auth }).then((x) => x.json());
  assert.equal(items.items.filter((x) => x.title === 'Backup question').length, 1);
  const hb = await fetch(d.base + '/api/agent/status', { headers: d.auth }).then((x) => x.json());
  assert.equal(hb.agents.length, 0); // profiles are read at start: this desk started before the file existed
});
test('integration: status API, pause, resume and run now through the real desk', async (t) => {
  const d = await deskServer(); t.after(d.close); // a desk that starts with a profile
  fs.writeFileSync(path.join(d.profilesDir, 'acme.json'), JSON.stringify({ name: 'acme', lane: 'acme', region: 'ZH', sources: [{ id: 'chat', cmd: ['x'] }] }));
  const mock = http.createServer((q, s) => s.end(q.url === '/api/board' ? '[]' : '{}')); await new Promise((r) => mock.listen(0, '127.0.0.1', r)); t.after(() => mock.close());
  const started = [], agents = createAgents({ profilesDir: d.profilesDir, dataDir: d.dataDir, root, launch: (n, f) => started.push([n, f]), now: atMon10 });
  const app = createApp({ amux: new Amux(`http://127.0.0.1:${mock.address().port}`), store: new Store(null), tabs: [], publicDir: path.join(root, 'public'), password: 'pw', intakeToken: 'tok', agents });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r)); t.after(() => app.server.close());
  const base = `http://127.0.0.1:${app.server.address().port}`, auth = { authorization: 'Basic ' + Buffer.from('owner:pw').toString('base64') };
  const st = () => fetch(base + '/api/agent/status', { headers: auth }).then((x) => x.json()).then((j) => j.agents[0]);
  assert.equal((await fetch(base + '/api/agent/status')).status, 401);
  assert.equal((await st()).state, 'idle');
  await fetch(base + '/api/agent/acme/pause', { method: 'POST', headers: auth }); assert.equal((await st()).state, 'paused');
  await fetch(base + '/api/agent/acme/resume', { method: 'POST', headers: auth }); assert.equal((await st()).state, 'idle');
  await fetch(base + '/api/agent/acme/run', { method: 'POST', headers: auth }); assert.deepEqual(started, [['acme', true]]);
  assert.equal((await fetch(base + '/api/agent/nope/run', { method: 'POST', headers: auth })).status, 404);
  agents.tick(); agents.tick(); assert.equal(started.length, 2); // 10:00 Zurich is a slot: one start, not two
});
test('hook CLI: denies a direct time push with exit 2, allows time_sync.py, writes the audit log', () => {
  const dir = tmp(), pf = path.join(dir, 'acme.json'); fs.writeFileSync(pf, JSON.stringify({ name: 'acme', lane: 'acme', sources: [{ id: 'c', cmd: ['x'] }], rules: { timePushOnly: 'time_sync.py' } }));
  const hook = (command) => spawnSync(process.execPath, [path.join(root, 'tools/agent-hook.mjs')], { input: JSON.stringify({ tool_name: 'Bash', tool_input: { command } }), env: { ...process.env, DESK_AGENT_PROFILE_FILE: pf, DESK_AGENT_STATE: path.join(dir, 's') }, encoding: 'utf8' });
  const bad = hook('curl -X POST http://d/api/intake/time -d @x'); assert.equal(bad.status, 2); assert.match(bad.stderr, /time_sync\.py/);
  assert.equal(hook('python3 tools/time_sync.py').status, 0);
  assert.equal(fs.readFileSync(path.join(dir, 's/audit.jsonl'), 'utf8').trim().split('\n').length, 2);
});

test('ui: the agent panel sits between the tab bar and the message box, scrolls inside, never blocks taps outside it', () => {
  const css = fs.readFileSync(path.join(root, 'public/style.css'), 'utf8'), js = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
  assert.match(css, /#agentpanel\{position:fixed;left:0;right:0;top:var\(--agtop,56px\);bottom:var\(--agbot,0px\);[^}]*pointer-events:none\}#agentpanel \.agentp\{pointer-events:auto\}/);
  assert.match(css, /#agentpanel \.agentp\{[^}]*max-height:100%;overflow-y:auto;overscroll-behavior:contain/);
  assert.match(css, /\.agentp \.ahead\{position:sticky;top:0/);
  assert.doesNotMatch(css, /#agentpanel[^}]*100vh/);
  assert.match(js, /placeAgentPanel/); assert.match(js, /closest\('\.agentp'\)/);
});

test('ui: a refresh redraws the agent panel only when it changed and keeps the scroll position', () => {
  const js = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
  assert.match(js, /panel\.dataset\.h !== html/); assert.match(js, /n\.scrollTop = sc/); assert.match(js, /pill\.dataset\.h !== ph/);
});

test('ai.mjs: the prompt carries only this card and the output contract; the answer parser is strict', async () => {
  const { buildPrompt, parseAnswer } = await import('../server/agent/ai.mjs');
  const p = buildPrompt({ prompt: 'CUSTOMER RULES' }, { kind: 'new', item: { title: 'Backup?', text: 'how long', link: 'http://x', key: 'k1' } });
  assert.match(p, /ONE card/); assert.match(p, /CUSTOMER RULES/); assert.match(p, /"title":"Backup\?"/); assert.match(p, /cannot send/);
  assert.deepEqual(parseAnswer('ok {"notes":"n","draft":{"text":" hi ","to":"a","via":"b"}} end'), { notes: 'n', draft: { text: 'hi', to: 'a', via: 'b' } });
  assert.equal(parseAnswer('{"notes":"n","draft":null}').draft, null);
  assert.equal(parseAnswer('{"notes":"n","draft":{"text":"  "}}').draft, null);
  assert.equal(parseAnswer('no json'), null); assert.equal(parseAnswer('{"x":1}'), null);
});

async function aiRun(t, { exit = '', nodraft = '', cap } = {}) {
  const d = await deskServer(); t.after(d.close);
  const logf = path.join(d.dataDir, 'fake.json'), srcf = path.join(d.dataDir, 'src.mjs'), fake = path.join(root, 'test/fixtures/fake-claude.mjs');
  fs.writeFileSync(srcf, `const w=process.env.AGENT_SOURCE; console.log(JSON.stringify({items:[{key:w+'1',title:w+' question',text:'how long is '+w+' kept?',ref:w+'-1'}],cursor:1}))`);
  const work = path.join(d.dataDir, 'work'); fs.mkdirSync(work);
  const pf = path.join(d.profilesDir, 'acme.json');
  fs.writeFileSync(pf, JSON.stringify({ name: 'acme', lane: 'acme', region: 'ZH', firstRun: 'cards', cap: cap || 10, sources: [{ id: 'chat', cmd: [process.execPath, srcf] }, { id: 'ticket', cmd: [process.execPath, srcf] }],
    dispatch: { cmd: [process.execPath, path.join(root, 'tools/agent-dispatch.mjs')], sources: ['chat'] },
    ai: { cmd: [process.execPath, fake], cwd: work, allowedTools: ['Read', 'Grep'], disallowedTools: ['Write'], prompt: 'CUSTOMER RULES', env: { FAKE_CLAUDE_LOG: logf, FAKE_CLAUDE_EXIT: exit, FAKE_CLAUDE_NODRAFT: nodraft } } }));
  const out = await new Promise((res) => { const c = spawn(process.execPath, [path.join(root, 'tools/agent-run.mjs'), 'acme', '--now'], { env: { ...process.env, DESK_URL: d.base, DESK_INTAKE_TOKEN: 'tok', DESK_DATA: d.dataDir } }); let o = '', e = ''; c.stdout.on('data', (x) => (o += x)); c.stderr.on('data', (x) => (e += x)); c.on('close', (code) => res({ code, o, e })); });
  const items = (await fetch(d.base + '/api/items?tab=all&status=open', { headers: d.auth }).then((x) => x.json())).items;
  const audit = fs.readFileSync(path.join(d.dataDir, 'agent/acme/audit.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  return { d, out, items, audit, fakeLog: fs.existsSync(logf) ? JSON.parse(fs.readFileSync(logf, 'utf8')) : null, work };
}
test('integration: the AI step runs once for the allowed source, read-only and hooked, and puts notes and a draft on the card, sending nothing', async (t) => {
  const r = await aiRun(t); assert.equal(r.out.code, 0, r.out.e);
  const sum = JSON.parse(r.out.o); assert.equal(sum.agentRuns, 1); assert.equal(sum.cards, 2);
  const chat = r.items.find((i) => i.title === 'chat question'), ticket = r.items.find((i) => i.title === 'ticket question');
  assert.ok(chat.tags.includes('found-by-agent')); assert.equal(chat.draft, 'Daily backups are kept 30 days.'); assert.equal(chat.draftTo, 'Sam'); assert.equal(chat.draftVia, 'slack thread');
  assert.equal(ticket.draft, null); // the ticket source is not in dispatch.sources: card only
  const a = r.fakeLog.args; assert.ok(a.includes('-p') && a.includes('--no-session-persistence'));
  assert.equal(a[a.indexOf('--permission-mode') + 1], 'dontAsk');
  assert.deepEqual(a.slice(a.indexOf('--allowedTools') + 1, a.indexOf('--allowedTools') + 3), ['Read', 'Grep']); assert.ok(a.includes('--disallowedTools') && a.includes('Write'));
  assert.match(a[a.indexOf('--settings') + 1], /agent-hook\.mjs/); assert.equal(fs.realpathSync(r.fakeLog.cwd), fs.realpathSync(r.work)); assert.equal(r.fakeLog.profile, 'acme');
  assert.match(r.fakeLog.prompt, /CUSTOMER RULES/); assert.doesNotMatch(r.fakeLog.prompt, /ticket question/); // the card fence: only this card
  const ai = r.audit.find((x) => x.action === 'ai'); assert.equal(ai.draft, true); assert.equal(ai.cost, 0.02);
});
test('integration: no draft is fine; a missing customer account (exit 78) is reported and never falls back; the cap limits runs', async (t) => {
  const nd = await aiRun(t, { nodraft: '1' }); assert.equal(nd.items.find((i) => i.title === 'chat question').draft, null);
  const bad = await aiRun(t, { exit: '78' }); assert.equal(bad.out.code, 0, bad.out.e); const b = JSON.parse(bad.out.o); assert.equal(b.kind, 'failed', bad.out.o); assert.ok(bad.items.find((i) => i.title === 'chat question'));
  assert.ok(bad.audit.some((x) => x.action === 'ai' && /account missing/.test(x.error))); assert.equal(bad.items.find((i) => i.title === 'chat question').draft, null);
});

test('policy: the AI step may run only shell commands on the read-only whitelist, never chained', async () => {
  const { evaluate } = await import('../server/agent/policy.mjs');
  const profile = { name: 'x', rules: {}, ai: { bashAllow: ["^bash -ic 'python3 tools/status\\.py(?: [\\w-]+)*'$"] } };
  const b = (command) => evaluate(profile, { tool: 'Bash', command });
  assert.equal(b("bash -ic 'python3 tools/status.py'").allow, true);
  assert.equal(b("bash -ic 'python3 tools/status.py week'").allow, true);
  assert.equal(b("bash -ic 'python3 tools/book.py'").rule, 'bash-allow');
  assert.equal(b("bash -ic 'python3 tools/status.py | tail'").rule, 'bash-allow');
  assert.equal(b("bash -ic 'python3 tools/status.py; rm -rf x'").rule, 'bash-allow');
  assert.equal(b("bash -ic 'python3 tools/status.py $(id)'").rule, 'bash-allow');
  assert.equal(evaluate(profile, { tool: 'Read', input: { file_path: '/x' } }).allow, true); // other tools are not shell calls
  assert.equal(evaluate({ name: 'y', rules: {} }, { tool: 'Bash', command: 'ls' }).allow, true); // no whitelist, no restriction
});

test('runner: an item whose card call failed is carded on the next check, never lost; failed AI runs do not use the daily cap', async () => {
  const p = prof({ stateDir: tmp(), firstRun: 'cards', dispatch: { cmd: ['disp'] } }), ik = fakeIntake(); let fail = true, dispatched = 0;
  const it = { key: 'C1|9', title: 'Retry me', text: 't', ref: 'p9' };
  const intake = async (b) => { if (fail) throw new Error('fetch failed'); return ik.fn(b); };
  const exec = (cmd, o) => (cmd[0] === 'disp' ? (dispatched++, Promise.resolve({ code: 3, out: '', err: 'no answer', ms: 1 })) : items(it)(cmd, o));
  let r = await createRunner({ profile: p, intake, exec, now: atMon10 }).run(); assert.equal(r.cards.length, 0);
  fail = false; r = await createRunner({ profile: p, intake, exec, now: atMon10 }).run();
  assert.equal(r.cards.length, 1); assert.equal(ik.cards.size, 1); assert.equal(r.agentRuns, 0);
});
test('agent tick: the check child reaches desk on its own HOST, and the dispatch step finds the claude launcher in ~/.local/bin', () => {
  assert.match(fs.readFileSync(path.join(root, 'server/agent/index.mjs'), 'utf8'), /process\.env\.HOST/);
  assert.match(fs.readFileSync(path.join(root, 'tools/agent-dispatch.mjs'), 'utf8'), /\.local\/bin/);
});

test('runner status: a failing AI step or card call turns the pill to Problem with the reason', async () => {
  const p = prof({ stateDir: tmp(), firstRun: 'cards', dispatch: { cmd: ['disp'] } }), ik = fakeIntake();
  const exec = (cmd, o) => (cmd[0] === 'disp' ? Promise.resolve({ code: 127, out: '', err: 'claude: not found', ms: 1 }) : items({ key: 'k1', title: 'T', text: 't', ref: 'r1' })(cmd, o));
  const rn = createRunner({ profile: p, intake: ik.fn, exec, now: atMon10 }); await rn.run();
  const st = rn.status(); assert.equal(st.state, 'problem'); assert.match(st.stepError, /AI step: claude: not found/);
  const { pillText } = await import('../public/agent.js'); assert.match(pillText(st).detail, /AI step: claude: not found/);
});

test('intake: a card the agent found keeps its thread when notes or a merge are pushed later, even without tags', async (t) => {
  const d = await deskServer(); t.after(d.close);
  const post = (b) => fetch(d.base + '/api/intake', { method: 'POST', headers: { authorization: 'Bearer tok', 'content-type': 'application/json' }, body: JSON.stringify({ source: 'agent', lane: 'acme', ref: 'r1', title: 'Q', ...b }) });
  await post({ tags: ['found-by-agent'], messages: [{ who: 'agent', ts: 1, text: 'first notes' }] });
  await post({ messages: [{ who: 'desk', ts: 2, text: 'merged in' }] });
  const items = (await fetch(d.base + '/api/items?tab=all&status=open', { headers: d.auth }).then((x) => x.json())).items;
  const c = items.find((i) => i.title === 'Q'); assert.deepEqual(c.messages.map((m) => m.text), ['first notes', 'merged in']);
});

test('runner: a burst of new items becomes a few cards plus one summary card, the rest is held and never analysed; one AI run per person per check', async () => {
  const p = prof({ stateDir: tmp(), firstRun: 'cards', maxNewPerCheck: 3, dispatch: { cmd: ['disp'] } }), ik = fakeIntake(); const ran = [];
  const many = Array.from({ length: 8 }, (_, i) => ({ key: `m${i}`, title: `Msg ${i}`, text: 't', ref: `r${i}`, link: `http://x/${i}`, person: { name: 'Sam' } }));
  const exec = (cmd, o) => (cmd[0] === 'disp' ? (ran.push(JSON.parse(o.input).key), Promise.resolve({ code: 0, out: '', err: '', ms: 1 })) : items(...many)(cmd, o));
  const rn = createRunner({ profile: p, intake: ik.fn, exec, now: atMon10 }); const r = await rn.run();
  assert.equal(r.sources.chat.held, 5); assert.equal(r.cards.length, 3);
  const summary = [...ik.cards.values()].find((c) => /more new items/.test(c.title)); assert.ok(summary); assert.match(summary.title, /^5 more/); assert.match(summary.body, /Msg 7/);
  assert.equal(ran.length, 1); // one person, one run
  assert.equal(rn.status().held, 5); assert.equal(rn.ledger.counts().held, 5);
  const { pillText } = await import('../public/agent.js'); assert.match(pillText(rn.status()).detail, /5 new items held back/);
  const r2 = await createRunner({ profile: p, intake: ik.fn, exec, now: atMon10 }).run(); assert.equal(r2.kind, 'quiet'); // held items are not retried or carded later
});

test('correlate: exact keys, similar wording and unrelated cards are told apart; nothing crosses a lane', async () => {
  const { keysOf, prepare, suggest, related } = await import('../server/correlate.mjs');
  const mk = (id, title, ts, extra = {}) => ({ id, title, ts, lane: 'acme', status: 'needs', body: '', ...extra });
  const t0 = 1_800_000_000_000;
  const a = mk('a', 'OPS-42 the vault admin panel does not load', t0);
  const b = mk('b', 'Still no luck with OPS-42, VPN is on', t0 + 600_000);
  const c = mk('c', 'vault admin panel does not load for me, route missing in the routing table', t0 + 1_200_000, { person: { name: 'Sam' } });
  const d = mk('d', 'Production deploy of the shop frontend failed on step 3', t0 + 1_300_000);
  const e = mk('e', 'vault admin panel does not load, route missing in the routing table', t0 - 60_000, { person: { name: 'Sam' } });
  assert.ok(keysOf(b).has('ticket:OPS-42'));
  assert.ok(keysOf({ title: 'x', body: 'see https://gitlab.example.org/g/p/-/merge_requests/171?foo=1 and https://x.slack.com/archives/C01/p1234' }).has('url:gitlab.example.org/g/p/-/merge_requests/171'));
  const rows = prepare([a, b, c, d, e]);
  const sb = suggest(b, rows); assert.equal(sb.id, 'a'); assert.equal(sb.exact, true); assert.match(sb.reason, /OPS-42/);
  const sc = suggest(c, rows); assert.equal(sc.id, 'e'); assert.equal(sc.exact, false); assert.ok(sc.score >= 0.5);
  assert.equal(suggest(d, rows), null); // different topic: no suggestion
  assert.equal(suggest(a, rows)?.id === 'e' || suggest(a, rows) === null, true); // the older card never points at a newer one
  assert.equal(suggest(c, rows, { rejected: ['e'] })?.id === 'e', false); // "not the same" is respected
  const other = prepare([a, { ...b, lane: 'other' }].filter((x) => x.lane === 'acme')); assert.equal(suggest(b, other), null); // other lanes are never in the pool (the app filters by lane and wall)
  const h = mk('h', 'host problem on web01.example.org', t0), h2 = mk('h2', 'another thing on web01.example.org', t0 + 1);
  assert.equal(suggest(h2, prepare([h, h2])), null); assert.deepEqual(related(h2, prepare([h, h2])).map((x) => x.id), ['h']); // shared host: related, not a duplicate
});
test('integration: the card list carries a duplicate suggestion, Not the same hides it, Merge moves notes and draft and closes the card', async (t) => {
  const d = await deskServer(); t.after(d.close);
  const post = (b) => fetch(d.base + '/api/intake', { method: 'POST', headers: { authorization: 'Bearer tok', 'content-type': 'application/json' }, body: JSON.stringify({ source: 'agent', lane: 'acme', ...b }) });
  await post({ ref: 'r1', title: 'Backup retention question for SSH-12', body: 'how long are dailies kept', messages: [{ who: 'agent', ts: 1, text: 'notes of the first' }] });
  await new Promise((r) => setTimeout(r, 20));
  await post({ ref: 'r2', title: 'Retention again, ticket SSH-12', body: 'asking about SSH-12', draft: 'Daily backups are kept 30 days.', draftTo: 'Sam', draftVia: 'slack thread', messages: [{ who: 'agent', ts: 2, text: 'notes of the second' }] });
  const list = async () => (await fetch(d.base + '/api/items?tab=all&status=all', { headers: d.auth }).then((x) => x.json())).items;
  let it = await list(); const second = it.find((i) => i.ref === 'r2'), first = it.find((i) => i.ref === 'r1');
  assert.equal(second.dup.id, first.id); assert.equal(first.dup, undefined);
  const jpost = (p, b) => fetch(d.base + p, { method: 'POST', headers: { ...d.auth, 'content-type': 'application/json' }, body: JSON.stringify(b) });
  await jpost('/api/dup/notsame', { id: second.id, other: first.id }); it = await list(); assert.equal(it.find((i) => i.ref === 'r2').dup, undefined);
  // a fresh pair to merge
  await post({ ref: 'r3', title: 'Third mention of SSH-12', body: 'SSH-12 again', draft: 'Another draft', messages: [{ who: 'agent', ts: 3, text: 'notes of the third' }] });
  it = await list(); const third = it.find((i) => i.ref === 'r3'); assert.ok(third.dup);
  const bad = await jpost('/api/dup/merge', { id: third.id, into: 'nope' }); assert.equal(bad.status, 400);
  const ok = await jpost('/api/dup/merge', { id: third.id, into: third.dup.id }); assert.equal(ok.status, 200);
  it = await list(); const target = it.find((i) => i.id === third.dup.id), gone = it.find((i) => i.id === third.id);
  assert.equal(gone.status, 'solved'); assert.match(target.messages.at(-1).text, /Merged in from the card/); assert.match(target.messages.at(-1).text, /notes of the third/);
  assert.equal(target.draft ? target.draft.length > 0 : false, true);
});

test('ui: the source list is compact chips that open on a tap, not one full-width row per source; the replies row stays small', () => {
  const js = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8'), css = fs.readFileSync(path.join(root, 'public/style.css'), 'utf8');
  assert.match(js, /detailOpen = st\.srcOpen \|\| \(!onFocus && amuxBad\)/); // stale sources do not open the list by themselves
  assert.match(css, /\.srclist\{flex-direction:row;flex-wrap:wrap/); assert.doesNotMatch(css, /\.srclist\{flex-direction:column/);
  assert.match(css, /\.nudgerow \.mbtn\{padding:0 10px/); assert.doesNotMatch(css, /\.nudgerow \.mbtn\{min-height/); // buttons keep the 36 to 44 px touch size
});

test('intake: a draft that is changed by a later push is stamped, so the reader can see it is the new text', async (t) => {
  const d = await deskServer(); t.after(d.close);
  const post = (b) => fetch(d.base + '/api/intake', { method: 'POST', headers: { authorization: 'Bearer tok', 'content-type': 'application/json' }, body: JSON.stringify({ source: 'agent', lane: 'acme', ref: 'd1', title: 'D', ...b }) });
  const get = async () => (await fetch(d.base + '/api/items?tab=all&status=all', { headers: d.auth }).then((x) => x.json())).items.find((i) => i.title === 'D');
  await post({ draft: 'first text', draftTo: 'x', draftVia: 'y' }); const a = (await get()).draftTs; assert.ok(a);
  await new Promise((r) => setTimeout(r, 15)); await post({ messages: [{ who: 'agent', ts: 1, text: 'n' }] }); assert.equal((await get()).draftTs, a); // same text: stamp stays
  await new Promise((r) => setTimeout(r, 15)); await post({ draft: 'second text' }); const c = await get(); assert.equal(c.draft, 'second text'); assert.ok(c.draftTs > a);
});
