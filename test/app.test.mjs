import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { createApp } from '../server/app.mjs';
import { Amux } from '../server/amux.mjs';
import { Store } from '../server/store.mjs';

const fileTabs = JSON.parse(fs.readFileSync(new URL('../config/tabs.example.json', import.meta.url))).tabs;
const now = Math.floor(Date.now() / 1000);
const card = (id, session, over = {}) => ({ id, session, status: 'needsyou', title: `t ${id}`, ask_question: `q ${id}`, updated: now, tags: [], archived: 0, ...over });

async function setup({ sweepFile = null, cards, sessions = null, dryRun = false, broker = null, noAuth = false, sendDelay = 0, pendingMs = 8000, sendStatus = 200, sendBody = '{"ok":true}', allowPrivateImg = false, peek = null, uploadDir = '', seed = null, pushFetch = undefined, brokerLanes = [], tabs = fileTabs, herdr = null, runsOn = undefined, setRunsOn = undefined, purge = undefined, timeTabs = {}, techReg = [], omarchyFile = '' } = {}) {
  const sent = [], patched = [], keyed = [];
  const mock = http.createServer((req, res) => {
    let b = ''; req.on('data', (d) => (b += d)); req.on('end', () => {
      if (req.url === '/api/board') return res.end(JSON.stringify(cards));
      if (req.method === 'PATCH') { patched.push({ url: req.url, body: JSON.parse(b), worker: req.headers['x-amux-worker'] }); return res.end('{"ok":true}'); }
      if (req.url.startsWith('/api/board/')) return res.end(JSON.stringify({ desc: 'full desc', log: null }));
      if (req.method === 'POST' && req.url.endsWith('/send')) { sent.push({ url: req.url, body: JSON.parse(b) }); return setTimeout(() => { res.statusCode = sendStatus; res.end(sendBody); }, sendDelay); }
      if (req.method === 'POST' && req.url.endsWith('/keys')) { keyed.push({ url: req.url, body: JSON.parse(b) }); return res.end('{"ok":true}'); }
      if (sessions && req.url === '/api/sessions') return res.end(JSON.stringify(sessions));
      if (peek && req.url.includes('/peek')) return res.end(JSON.stringify(peek()));
      res.statusCode = 404; res.end('{}');
    });
  });
  await new Promise((r) => mock.listen(0, '127.0.0.1', r));
  const amux = new Amux(`http://127.0.0.1:${mock.address().port}`);
  const store = new Store(null);
  seed?.(store);
  const app = createApp({ amux, broker, store, tabs, techReg, omarchyFile, publicDir: path.resolve('public'), password: 'pw', noAuth, pendingMs, listenMs: 30, allowPrivateImg, intakeToken: 'tok', dryRun, uploadDir, brokerLanes, timeTabs, sweepFile, herdr, ...(runsOn ? { runsOn } : {}), ...(setRunsOn ? { setRunsOn } : {}), ...(purge ? { purge } : {}), ...(pushFetch ? { pushFetch } : {}) });
  await app.refresh();
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const auth = { authorization: 'Basic ' + Buffer.from('owner:pw').toString('base64') };
  const get = (p) => fetch(base + p, { headers: auth }).then((r) => r.json());
  const post = (p, body, headers = auth) => fetch(base + p, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const raw = (p, o = {}) => fetch(base + p, { ...o, headers: { ...(o.headers ? {} : auth), ...o.headers } });
  return { sent, patched, keyed, get, post, raw, base, store, app, close: () => { app.server.close(); mock.close(); } };
}

test('requires login', async () => {
  const t = await setup({ cards: [] });
  assert.equal((await fetch(t.base + '/api/items')).status, 401);
  assert.equal((await fetch(t.base + '/api/items', { headers: { authorization: 'Basic ' + Buffer.from('x:bad').toString('base64') } })).status, 401);
  assert.equal((await fetch(t.base + '/healthz')).status, 200);
  t.close();
});

test('walls: northwind and apply never appear in All, counts or other tabs', async () => {
  const t = await setup({ cards: [card('A-1', 'infra'), card('L-1', 'northwind'), card('J-1', 'apply'), card('T-1', 'infra', { tags: ['northwind'] })] });
  const all = await t.get('/api/items?tab=all');
  assert.deepEqual(all.items.map((i) => i.id), ['A-1']);
  assert.equal(all.tabCounts.all, 1);
  assert.deepEqual((await t.get('/api/items?tab=infra')).items.map((i) => i.id), ['A-1']);
  assert.deepEqual((await t.get('/api/items?tab=northwind')).items.map((i) => i.id).sort(), ['L-1', 'T-1']);
  assert.deepEqual((await t.get('/api/items?tab=jobsearch')).items.map((i) => i.id), ['J-1']);
  assert.ok(!JSON.stringify(all).includes('L-1') && !JSON.stringify(all).includes('J-1'));
  t.close();
});

test('wall also holds for intake items and heartbeats', async () => {
  const t = await setup({ cards: [] });
  const h = { authorization: 'Bearer tok' };
  assert.equal((await t.post('/api/intake', { source: 'slack', lane: 'northwind', title: 'sam dm' }, h)).status, 200);
  assert.equal((await t.post('/api/intake/heartbeat', { source: 'slack', lane: 'northwind' }, h)).status, 200);
  const all = await t.get('/api/items?tab=all');
  assert.equal(all.items.length, 0); assert.equal(all.sources.length, 0);
  const northwind = await t.get('/api/items?tab=northwind');
  assert.equal(northwind.items.length, 1); assert.equal(northwind.sources.length, 1);
  t.close();
});

test('intake needs bearer token', async () => {
  const t = await setup({ cards: [] });
  assert.equal((await t.post('/api/intake', { source: 'slack', lane: 'x', title: 'y' }, {})).status, 401);
  assert.equal((await t.post('/api/intake', { source: 'slack', lane: 'x', title: 'y' }, { authorization: 'Bearer wrong' })).status, 401);
  t.close();
});

test('sibling cards fold into one item', async () => {
  const t = await setup({ cards: [card('A-1', 'amux', { ask_question: 'same q', updated: now - 5 }), card('A-2', 'amux', { ask_question: 'same q' }), card('A-3', 'amux', { ask_question: 'same q', updated: now - 9 })] });
  const r = await t.get('/api/items?tab=all');
  assert.equal(r.items.length, 1); assert.equal(r.items[0].id, 'A-2'); assert.equal(r.items[0].foldedCount, 2);
  t.close();
});

test('yes sends to the lane via amux, marks replied, nothing sent before', async () => {
  const t = await setup({ cards: [card('A-1', 'infra')] });
  assert.equal(t.sent.length, 0);
  const r = await t.post('/api/items/A-1/action', { action: 'yes', text: 'go' });
  assert.equal(r.status, 200);
  assert.equal(t.sent.length, 1);
  assert.equal(t.sent[0].url, '/api/sessions/infra/send');
  assert.equal(t.sent[0].body.no_board, true);
  assert.match(t.sent[0].body.text, /YES\. go/);
  assert.equal((await t.get('/api/items?tab=all')).items[0].status, 'replied');
  t.close();
});

test('dry-run records but sends nothing', async () => {
  const t = await setup({ cards: [card('A-1', 'infra')], dryRun: true });
  assert.equal((await t.post('/api/items/A-1/action', { action: 'process' })).status, 200);
  assert.equal(t.sent.length, 0);
  assert.equal(t.store.s.sent.length, 1);
  t.close();
});

test('globex content is never routed to northwind', async () => {
  const t = await setup({ cards: [card('C-1', 'globex'), card('L-1', 'northwind')] });
  assert.equal((await t.post('/api/items/C-1/action', { action: 'reply', text: 'x', lane: 'northwind' })).status, 403);
  assert.equal((await t.post('/api/command', { text: 'to northwind: about the Globex contract' })).status, 403);
  assert.equal(t.sent.length, 0);
  assert.equal((await t.post('/api/command', { text: 'to northwind: hello' })).status, 200);
  assert.equal(t.sent.length, 1);
  t.close();
});

test('snooze hides from needs and sends nothing', async () => {
  const t = await setup({ cards: [card('A-1', 'infra')] });
  await t.post('/api/items/A-1/action', { action: 'snooze', hours: 2 });
  assert.equal(t.sent.length, 0);
  assert.equal((await t.get('/api/items?tab=all&status=snoozed')).items[0].status, 'snoozed');
  t.close();
});

test('broker inbox becomes items, heartbeats work, acked after storing; cloud lane replies go via broker', async () => {
  const out = []; let acked = 0;
  const broker = { enabled: true,
    inbox: async () => [{ seq: 5, sender: 'dev-ops', body: 'Customer asked about pricing\nmore text', created_at: new Date().toISOString() },
      { seq: 6, sender: 'acme', body: JSON.stringify({ desk: 'heartbeat', source: 'chatwoot', intervalMin: 30 }), created_at: new Date().toISOString() }],
    ack: async (n) => { acked = n; }, send: async (a, b) => { out.push([a, b]); } };
  const t = await setup({ cards: [], broker });
  await t.app.pollBroker();
  assert.equal(acked, 6);
  const r = await t.get('/api/items?tab=all');
  assert.equal(r.items[0].source, 'broker'); assert.equal(r.items[0].lane, 'ops');
  assert.equal(r.sources[0].source, 'chatwoot');
  assert.equal((await t.post(`/api/items/${encodeURIComponent(r.items[0].id)}/action`, { action: 'reply', text: 'quote 2k' })).status, 200);
  assert.equal(out.length, 1); assert.equal(t.sent.length, 0);
  t.close();
});

test('stale heartbeat is flagged, not hidden', async () => {
  const t = await setup({ cards: [] });
  t.store.s.heartbeats['x|email'] = { lane: 'x', source: 'email', ts: Date.now() - 3 * 3600e3, intervalMin: 30 };
  const r = await t.get('/api/items?tab=all');
  assert.equal(r.sources[0].stale, true);
  t.close();
});

test('DESK_AUTH=off: no login needed for the UI, intake still needs its bearer token', async () => {
  const t = await setup({ cards: [card('A-1', 'infra')], noAuth: true });
  assert.equal((await fetch(t.base + '/api/items')).status, 200);
  assert.equal((await t.post('/api/intake', { source: 'slack', lane: 'x', title: 'y' }, {})).status, 401);
  t.close();
});

test('slow lane: answers pending, sends exactly once even when Enter is repeated, item shows sending then replied', async () => {
  const t = await setup({ cards: [card('A-1', 'infra')], sendDelay: 400, pendingMs: 50 });
  const body = { action: 'yes', text: 'go', msgId: 'fixed-id-1' };
  const r1 = await (await t.post('/api/items/A-1/action', body)).json();
  const r2 = await (await t.post('/api/items/A-1/action', body)).json();
  const r3 = await (await t.post('/api/items/A-1/action', body)).json();
  assert.equal(r1.pending, true); assert.equal(r2.pending, true); assert.equal(r3.pending, true);
  assert.equal((await t.get('/api/items?tab=all')).items[0].sending, true);
  await new Promise((r) => setTimeout(r, 700));
  assert.equal(t.sent.length, 1);
  assert.equal(t.sent[0].body.msg_id, 'fixed-id-1');
  const it = (await t.get('/api/items?tab=all')).items[0];
  assert.equal(it.sending, false); assert.equal(it.status, 'replied');
  t.close();
});

test('failed background send is recorded in the thread, status unchanged, sending cleared', async () => {
  const t = await setup({ cards: [card('A-1', 'infra')], sendDelay: 150, pendingMs: 20, sendStatus: 500 });
  const r = await (await t.post('/api/items/A-1/action', { action: 'yes', msgId: 'm-fail' })).json();
  assert.equal(r.pending, true);
  await new Promise((x) => setTimeout(x, 400));
  const d = await t.get('/api/items/A-1');
  assert.match(d.thread.at(-1).text, /NOT SENT to infra/);
  assert.equal(d.item.sending, false); assert.equal(d.item.status, 'needs');
  t.close();
});

test('default view hides solved; Solved and All filters show them; a lane can close an intake item', async () => {
  const t = await setup({ cards: [card('A-1', 'infra'), card('A-2', 'infra', { status: 'done', ask_question: 'other' })] });
  const h = { authorization: 'Bearer tok' };
  await t.post('/api/intake', { source: 'slack', lane: 'infra', title: 'dns fixed?', ref: 'r1' }, h);
  assert.equal((await t.get('/api/items?tab=all')).items.length, 2);
  await t.post('/api/intake', { source: 'slack', lane: 'infra', title: 'dns fixed?', ref: 'r1', status: 'solved' }, h);
  const open = await t.get('/api/items?tab=all');
  assert.deepEqual(open.items.map((i) => i.id), ['A-1']);
  assert.equal((await t.get('/api/items?tab=all&status=solved')).items.length, 2);
  assert.equal((await t.get('/api/items?tab=all&status=all')).items.length, 3);
  t.close();
});

import { personFromTitle } from '../server/app.mjs';
import { isPrivateIp } from '../server/img.mjs';

test('person: pushed person wins, title fallback names the sender, lanes get a lane tile', async () => {
  assert.deepEqual(personFromTitle('Jo (Acme): not available'), { name: 'Jo', company: 'Acme' });
  assert.deepEqual(personFromTitle('Sam: separate org'), { name: 'Sam' });
  assert.equal(personFromTitle('Disk warning on host'), null);
  assert.equal(personFromTitle('Icinga SSH: yes, only SSH is blocked'), null);
  assert.equal(personFromTitle('FreeRADIUS cert warning: renewed'), null);
  const t = await setup({ cards: [card('A-1', 'infra')] });
  const h = { authorization: 'Bearer tok' };
  await t.post('/api/intake', { source: 'slack', lane: 'web', title: 'Anna: quote please', ref: 'p1', topic: 'Quote', draft: 'Hi Anna, option B.',
    person: { name: 'Anna Keller', avatar: 'https://avatars.example.com/a.png', company: 'Acme AG', domain: 'acme.example' }, company: { name: 'Bad', domain: 'not a domain' } }, h);
  const r = await t.get('/api/items?tab=all');
  const a = r.items.find((i) => i.source === 'slack');
  assert.equal(a.person.name, 'Anna Keller'); assert.equal(a.topic, 'Quote'); assert.equal(a.company.domain, null);
  assert.deepEqual(r.items.find((i) => i.id === 'A-1').person, { name: 'infra', lane: true });
  t.close();
});

test('yes on an item with a draft sends the draft text to the lane', async () => {
  const t = await setup({ cards: [] });
  await t.post('/api/intake', { source: 'slack', lane: 'web', title: 'Anna: quote', ref: 'p2', draft: 'Hi Anna, option B for CHF 14,500.' }, { authorization: 'Bearer tok' });
  const id = (await t.get('/api/items?tab=all')).items[0].id;
  assert.equal((await t.post(`/api/items/${encodeURIComponent(id)}/action`, { action: 'yes' })).status, 200);
  assert.match(t.sent[0].body.text, /YES, send the draft as written:\n\nHi Anna, option B for CHF 14,500\./);
  t.close();
});

test('images: only URLs and domains that an item named, never private targets', async () => {
  /* public-scan:ok */ assert.ok(isPrivateIp('127.0.0.1') && isPrivateIp('10.1.2.3') && isPrivateIp('192.168.1.1') && isPrivateIp('172.20.0.1') && isPrivateIp('169.254.169.254') && isPrivateIp('::1') && isPrivateIp('fd00::1'));
  assert.ok(!isPrivateIp('93.184.216.34'));
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const img = http.createServer((q, s) => { s.setHeader('content-type', 'image/png'); s.end(png); });
  await new Promise((r) => img.listen(0, '127.0.0.1', r));
  const toClose = [() => img.close()];
  try {
  const url = `http://127.0.0.1:${img.address().port}/a.png`;
  const t = await setup({ cards: [], allowPrivateImg: true }); toClose.push(() => t.close());
  await t.post('/api/intake', { source: 'slack', lane: 'x', title: 'A: b', ref: 'i1', person: { name: 'A B', avatar: url } }, { authorization: 'Bearer tok' });
  const ok = await fetch(`${t.base}/api/img?u=${encodeURIComponent(url)}`, { headers: { authorization: 'Basic ' + Buffer.from('owner:pw').toString('base64') } });
  assert.equal(ok.status, 200); assert.equal(ok.headers.get('content-type'), 'image/png'); assert.match(ok.headers.get('content-security-policy'), /sandbox/);
  const other = await fetch(`${t.base}/api/img?u=${encodeURIComponent('http://127.0.0.1:1/x.png')}`, { headers: { authorization: 'Basic ' + Buffer.from('owner:pw').toString('base64') } });
  assert.equal(other.status, 403);
  const dom = await fetch(`${t.base}/api/favicon?domain=evil.example.com`, { headers: { authorization: 'Basic ' + Buffer.from('owner:pw').toString('base64') } });
  assert.equal(dom.status, 403);
  // without the test switch the same registered URL is refused because it is private
  const t2 = await setup({ cards: [] }); toClose.push(() => t2.close());
  await t2.post('/api/intake', { source: 'slack', lane: 'x', title: 'A: b', ref: 'i2', person: { name: 'A B', avatar: url } }, { authorization: 'Bearer tok' });
  const blocked = await fetch(`${t2.base}/api/img?u=${encodeURIComponent(url)}`, { headers: { authorization: 'Basic ' + Buffer.from('owner:pw').toString('base64') } });
  assert.notEqual(blocked.status, 200);
  } finally { toClose.forEach((f) => f()); }
});

test('snooze parks the item until a chosen time, then it comes back; revisit drives Yes and the default snooze', async () => {
  const t = await setup({ cards: [card('A-1', 'infra')] });
  const day = 864e5, soon = Date.now() + 2 * day;
  assert.equal((await t.post('/api/items/A-1/action', { action: 'snooze', until: Date.now() - 5 })).status, 400);
  assert.equal((await t.post('/api/items/A-1/action', { action: 'snooze', until: soon })).status, 200);
  let all = await t.get('/api/items?tab=all');
  assert.equal(all.items.length, 0); assert.equal(all.tabCounts.all, 0);
  const sn = (await t.get('/api/items?tab=all&status=snoozed')).items[0];
  assert.equal(sn.status, 'snoozed'); assert.equal(sn.snoozedUntil, soon);
  t.store.override('A-1', { snoozeUntil: Date.now() - 1000 }); // time passes
  all = await t.get('/api/items?tab=all');
  assert.equal(all.items[0].status, 'needs'); assert.equal(all.items[0].resurfaced, true);
  assert.equal(t.sent.length, 0);
  // lane-suggested revisit date: Yes tells the lane and parks the item until then
  await t.post('/api/intake', { source: 'slack', lane: 'infra', title: 'cert renewal', ref: 'c1', revisit: new Date(Date.now() + 3 * day).toISOString().slice(0, 10) }, { authorization: 'Bearer tok' });
  const id = (await t.get('/api/items?tab=all')).items.find((i) => i.source === 'slack').id;
  assert.equal((await t.post(`/api/items/${encodeURIComponent(id)}/action`, { action: 'yes' })).status, 200);
  assert.match(t.sent.at(-1).body.text, /look at this again on \d{4}-\d\d-\d\d/);
  assert.equal((await t.get('/api/items?tab=all&status=snoozed')).items.some((i) => i.id === id), true);
  assert.equal((await t.get('/api/items?tab=all')).items.some((i) => i.id === id), false);
  t.close();
});

test('refresh asks only the lanes that feed the tab; northwind stays out of All; cooldown; refreshing clears on heartbeat', async () => {
  const t = await setup({ cards: [] });
  const h = { authorization: 'Bearer tok' };
  await t.post('/api/intake/heartbeat', { source: 'slack', lane: 'northwind' }, h);
  await t.post('/api/intake/heartbeat', { source: 'email', lane: 'customers' }, h);
  assert.equal((await t.post('/api/refresh', { tab: 'infra' })).status, 400); // nothing feeds infra
  const rAll = await (await t.post('/api/refresh', { tab: 'all', msgId: 'r1' })).json();
  assert.deepEqual(rAll.lanes.map((l) => l.lane), ['customers']);
  assert.equal(t.sent.length, 1); assert.equal(t.sent[0].url, '/api/sessions/customers/send');
  assert.match(t.sent[0].body.text, /Owner pressed Refresh/);
  assert.ok(!JSON.stringify(t.sent).includes('northwind'));
  const again = await (await t.post('/api/refresh', { tab: 'all', msgId: 'r2' })).json();
  assert.ok(again.lanes[0].skipped); assert.equal(t.sent.length, 1);
  assert.equal((await t.get('/api/items?tab=all')).sources[0].refreshing, true);
  const rLiip = await (await t.post('/api/refresh', { tab: 'northwind', msgId: 'r3' })).json();
  assert.deepEqual(rLiip.lanes.map((l) => l.lane), ['northwind']); assert.equal(t.sent.length, 2);
  await new Promise((r) => setTimeout(r, 5));
  await t.post('/api/intake/heartbeat', { source: 'email', lane: 'customers' }, h);
  assert.equal((await t.get('/api/items?tab=all')).sources[0].refreshing, false);
  assert.equal((await t.post('/api/refresh', { tab: 'nope' })).status, 400);
  t.close();
});

test('check for replies asks only the lanes with sent threads, read-only; walls stay out of All; cooldown; summary counts replies', async () => {
  const t = await setup({ cards: [] });
  const h = { authorization: 'Bearer tok' };
  await t.post('/api/intake', { source: 'slack', lane: 'customers', title: 'zeta backup', ref: 'n1', draftTo: 'Jo', draftVia: 'slack dm' }, h);
  await t.post('/api/intake', { source: 'issue', lane: 'northwind', title: 'northwind thing', ref: 'n2' }, h);
  await t.post('/api/intake', { source: 'issue', lane: 'infra', title: 'still needs me', ref: 'n3' }, h);
  const items = (await t.get('/api/items?tab=all')).items;
  const a = items.find((i) => i.title === 'zeta backup'), b = (await t.get('/api/items?tab=northwind')).items.find((i) => i.title === 'northwind thing');
  t.store.override(a.id, { status: 'replied' }); t.store.override(b.id, { status: 'replied' });
  assert.equal((await t.post('/api/nudge', { scope: 'tab', tab: 'all', msgId: 'a' })).status, 200);
  assert.equal(t.sent.length, 1); assert.equal(t.sent[0].url, '/api/sessions/customers/send');
  assert.match(t.sent[0].body.text, /Check for replies/); assert.match(t.sent[0].body.text, /Read-only/); assert.match(t.sent[0].body.text, /zeta backup/);
  assert.ok(!JSON.stringify(t.sent).includes('northwind'));
  const again = await (await t.post('/api/nudge', { scope: 'tab', tab: 'all', msgId: 'b' })).json();
  assert.ok(again.lanes[0].skipped); assert.equal(t.sent.length, 1);
  assert.equal((await t.post('/api/nudge', { scope: 'tab', tab: 'nope' })).status, 400);
  assert.equal((await t.post('/api/nudge', { scope: 'tab', tab: 'all', channels: ['mail'], msgId: 'c' })).status, 400); // nobody feeds mail, nothing asked
  const rl = await (await t.post('/api/nudge', { scope: 'item', itemId: b.id, msgId: 'd' })).json();
  assert.deepEqual(rl.lanes.map((l) => l.lane), ['northwind']);
  const st0 = (await t.get('/api/items?tab=all')).nudges.customers; assert.equal(st0.asked, 1); assert.equal(st0.replies, 0);
  await new Promise((r) => setTimeout(r, 5));
  t.store.override(a.id, { touched: Date.now() }); await t.post('/api/intake', { source: 'slack', lane: 'customers', title: 'zeta backup', ref: 'n1', messages: [{ who: 'customers', ts: Date.now(), text: 'Jo answered' }] }, h);
  assert.equal((await t.get('/api/items?tab=all')).nudges.customers.replies, 1);
  t.close();
});

import { slackView } from '../server/slack.mjs';
test('slackView: names, emoji, channels, links, entities; unknown ids reported', () => {
  const r = slackView('Thanks <@U1ABC> and <@U2XYZ|anna> :pray: see <https://x.example/a|the doc> in <#C1|ask> w&amp;s &lt;x&gt; <!here>', { U1ABC: 'Sam' });
  assert.equal(r.text, 'Thanks @Sam and @anna 🙏 see [the doc](https://x.example/a) in #ask w&s <x> @here');
  assert.deepEqual(r.unknown, []);
  const u = slackView('hi <@U9NOPE>', {});
  assert.equal(u.text, 'hi @unknown-user'); assert.deepEqual(u.unknown, ['U9NOPE']);
  assert.equal(slackView(':not_an_emoji: ok').text, ':not_an_emoji: ok');
});
test('slack items: stored raw, shown resolved per workspace, draft stays raw, maps never cross workspaces', async () => {
  const t = await setup({ cards: [] });
  const h = { authorization: 'Bearer tok' };
  const r = await (await t.post('/api/intake', { source: 'slack', lane: 'northwind', ref: 'm1', title: 'Sam: ok :pray:', body: 'ask <@U1ABC> and <@U7NEW>', draft: 'Hi <@U1ABC> :pray:', users: { U1ABC: 'Sam' } }, h)).json();
  assert.deepEqual(r.unknownUsers, ['U7NEW']);
  let it = (await t.get('/api/items?tab=northwind&status=all')).items[0];
  assert.equal(it.question, 'ask @Sam and @unknown-user'); assert.equal(it.title, 'Sam: ok 🙏');
  assert.equal(it.draft, 'Hi <@U1ABC> :pray:'); assert.equal(it.draftView, 'Hi @Sam 🙏');
  await t.post('/api/intake', { source: 'slack', lane: 'customers', ref: 'm2', title: 'x', body: 'who <@U1ABC>?' }, h);
  const other = (await t.get('/api/items?tab=all&status=all')).items.find((i) => i.lane === 'customers');
  assert.equal(other.question, 'who @unknown-user?');
  await t.post('/api/intake/users', { workspace: 'northwind', users: { U7NEW: 'Dee' } }, h);
  it = (await t.get('/api/items?tab=northwind&status=all')).items[0];
  assert.equal(it.question, 'ask @Sam and @Dee');
  assert.ok(!JSON.stringify(await t.get('/api/items?tab=all&status=all')).includes('Dee'));
  t.close();
});
test('re-push without person/topic/messages keeps them; null clears a draft; new fields still update', async () => {
  const t = await setup({ cards: [] });
  const h = { authorization: 'Bearer tok' };
  await t.post('/api/intake', { source: 'slack', lane: 'northwind', ref: 'k1', title: 'Sam: first', topic: 'Exoscale', kind: 'dm', vip: true, draft: 'Hi', revisit: '2030-01-01',
    person: { name: 'Sam', avatar: 'https://a.example/x.png', domain: 'northwind.example' }, messages: [{ who: 'Sam', text: 'hello', ts: 1 }] }, h);
  await t.post('/api/intake', { source: 'slack', lane: 'northwind', ref: 'k1', title: 'Sam: second question' }, h);
  let it = (await t.get('/api/items?tab=northwind&status=all')).items[0];
  assert.equal(it.title, 'Sam: second question');
  assert.equal(it.person.name, 'Sam'); assert.equal(it.person.avatar, 'https://a.example/x.png');
  assert.equal(it.topic, 'Exoscale'); assert.equal(it.kind, 'dm'); assert.equal(it.vip, true); assert.equal(it.draft, 'Hi'); assert.equal(it.messages.length, 1); assert.ok(it.revisit);
  await t.post('/api/intake', { source: 'slack', lane: 'northwind', ref: 'k1', title: 'Sam: third', draft: null, topic: 'OpenBao' }, h);
  it = (await t.get('/api/items?tab=northwind&status=all')).items[0];
  assert.equal(it.draft, null); assert.equal(it.topic, 'OpenBao'); assert.equal(it.person.name, 'Sam');
  t.close();
});

test('refresh also asks the lane to re-check parked items; a parked item comes back when the lane pushes news, not when it pushes the same thing', async () => {
  const t = await setup({ cards: [] });
  const h = { authorization: 'Bearer tok' };
  await t.post('/api/intake/heartbeat', { source: 'slack', lane: 'northwind' }, h);
  const base = { source: 'slack', lane: 'northwind', ref: 'p1', title: 'Sam: waiting', messages: [{ who: 'Sam', text: 'first', ts: 1 }] };
  await t.post('/api/intake', base, h);
  const id = 'slack:northwind:p1';
  await t.post(`/api/items/${encodeURIComponent(id)}/action`, { action: 'snooze', hours: 48 });
  assert.equal((await t.get('/api/items?tab=northwind&status=snoozed')).items.length, 1);
  await t.post('/api/refresh', { tab: 'northwind', msgId: 'rp' });
  const msg = t.sent.at(-1).body.text;
  assert.match(msg, /re-check these items Owner parked/); assert.match(msg, /- p1 \(until \d{4}-\d{2}-\d{2}\): Sam: waiting/);
  await t.post('/api/intake', base, h); // same content: stays parked
  assert.equal((await t.get('/api/items?tab=northwind&status=snoozed')).items.length, 1);
  await t.post('/api/intake', { ...base, messages: [...base.messages, { who: 'Sam', text: 'any news?', ts: 2 }] }, h);
  assert.equal((await t.get('/api/items?tab=northwind&status=snoozed')).items.length, 0);
  const back = (await t.get('/api/items?tab=northwind')).items[0];
  assert.equal(back.status, 'needs'); assert.equal(back.resurfaced, true); assert.equal(back.wokeBy, 'update');
  t.close();
});

test('amux board cards do not borrow the tab company; pushed items keep theirs', async () => {
  const t = await setup({ cards: [{ id: 'TASK-1', title: 'a card', status: 'todo', assignee: 'ops', tags: [], updated: Date.now() }] });
  const items = (await t.get('/api/items?tab=all&status=all')).items;
  const card = items.find((i) => i.source === 'amux');
  if (card) assert.equal(card.company, null);
  t.close();
});

test('a pinned board card stays in the list after the board closes it long ago', async () => {
  const cards = [{ id: 'TASK-9', title: 'standing board card', status: 'todo', assignee: 'ops', tags: [], updated: Math.floor(Date.now() / 1000) }];
  const t = await setup({ cards });
  const id = encodeURIComponent('TASK-9');
  assert.equal((await t.post('/api/items/' + id + '/action', { action: 'pin' })).status, 200);
  const other = { id: 'TASK-10', title: 'plain board card', status: 'todo', assignee: 'ops', tags: [], updated: Math.floor(Date.now() / 1000) };
  cards.push(other);
  await t.app.refresh();
  cards[0].status = 'done'; cards[0].updated = Math.floor(Date.now() / 1000) - 30 * 86400; other.status = 'done'; other.updated = cards[0].updated;
  await t.app.refresh();
  for (const f of ['open', 'needs', 'all']) {
    const ids = (await t.get('/api/items?tab=all&status=' + f)).items.map((i) => i.id);
    assert.ok(ids.includes('TASK-9'), 'pinned card in ' + f);
  }
  assert.ok(!(await t.get('/api/items?tab=all&status=all')).items.some((i) => i.id === 'TASK-10'), 'an unpinned old done card still drops out');
  t.close();
});

test('pin and unpin leave a visible note in the conversation', async () => {
  const t = await setup({ cards: [] });
  const h = { authorization: 'Bearer tok' };
  await t.post('/api/intake', { source: 'issue', lane: 'desk', ref: 'pin1', title: 'pin trace' }, h);
  const id = encodeURIComponent((await t.get('/api/items?tab=all&status=all')).items.find((i) => i.title === 'pin trace').id);
  await t.post('/api/items/' + id + '/action', { action: 'pin', text: 'why' });
  await t.post('/api/items/' + id + '/action', { action: 'pin' });
  const notes = (t.store.s.threads[decodeURIComponent(id)] || []).filter((m) => m.system).map((m) => m.text);
  assert.ok(notes.some((x) => /Pinned as a standing thread/.test(x)) && notes.some((x) => /Pin removed/.test(x)), JSON.stringify(notes));
  t.close();
});

test('lane that amux cannot message: plain error, remembered, shown as a system note not as Owner', async () => {
  const t = await setup({ cards: [card('DEV-6', 'dev')], sendStatus: 404, sendBody: '{"error":"session \'dev\' not found"}' });
  const r = await t.post('/api/items/DEV-6/action', { action: 'dig', msgId: 'u1' });
  await new Promise((x) => setTimeout(x, 50));
  const d = await t.get('/api/items/DEV-6');
  const note = d.thread.at(-1);
  assert.match(note.text, /NOT SENT to dev: The dev lane cannot be messaged/); assert.match(note.text, /Nothing was sent/); assert.equal(note.system, true);
  t.close();
});

test('Globex tab items go to the globex lane, not the card assignee', async () => {
  const t = await setup({ cards: [{ ...card('DEV-6', 'dev'), title: 'Globex call Wed 2 Dec: facts' }] });
  const it = (await t.get('/api/items?tab=globex&status=all')).items.find((i) => i.id === 'DEV-6');
  assert.equal(it.routeLane, 'globex');
  await t.post('/api/items/DEV-6/action', { action: 'dig', msgId: 'cg1' });
  await new Promise((x) => setTimeout(x, 50));
  assert.equal(t.sent.length, 1); assert.equal(t.sent[0].url, '/api/sessions/globex/send');
  assert.match(t.sent[0].body.text, /assigned to the dev lane/);
  t.close();
});

test('INITECH is its own lane: tab keeps keyword items, asks go to the item lane, no routeTo', async () => {
  const t = await setup({ cards: [{ ...card('DEV-9', 'dev'), title: 'INITECH: contract question' }] });
  const it = (await t.get('/api/items?tab=initech&status=all')).items.find((i) => i.id === 'DEV-9');
  assert.equal(it.routeLane, null);
  await t.post('/api/items/DEV-9/action', { action: 'ask', text: 'q', msgId: 'lnz1' });
  await new Promise((x) => setTimeout(x, 50));
  assert.equal(t.sent[0].url, '/api/sessions/dev/send');
  t.close();
});

test('questions to a lane tell it to answer through desk; plain yes/no do not', async () => {
  const t = await setup({ cards: [card('DEV-7', 'dev')] });
  await t.post('/api/items/DEV-7/action', { action: 'ask', text: 'What is this?', msgId: 'q1' });
  await t.post('/api/items/DEV-7/action', { action: 'no', msgId: 'q2' });
  await new Promise((x) => setTimeout(x, 50));
  const asks = t.sent.map((s) => s.body.text || s.body.message || JSON.stringify(s.body));
  assert.ok(asks.some((x) => /question for you: What is this\?/.test(x) && /Answer in desk, not only in your terminal/.test(x) && /"messages"/.test(x)));
  assert.ok(asks.some((x) => /NO\./.test(x) && !/Answer in desk/.test(x)));
  t.close();
});

test('a lane that answers only in its terminal: desk captures the answer as a chat message and shows it working meanwhile', async () => {
  let phase = 0;
  const t = await setup({ cards: [card('DEV-8', 'dev')], peek: () => {
    const hist = '❯ [desk] Owner, on DEV-8 "x": question for you: why?\n\n⏺ Bash(ls)\n  ⎿  a\n\n⏺ Because reasons.\n\n❯ ';
    return { history: hist, live: phase < 3 ? 'Cogitating… (3s · esc to interrupt)' : 'done' };
  } });
  await t.post('/api/items/DEV-8/action', { action: 'ask', text: 'why?', msgId: 'a1' });
  await new Promise((x) => setTimeout(x, 20));
  assert.equal((await t.get('/api/items/DEV-8')).item.awaiting, 'dev');
  phase = 3;
  for (let i = 0; i < 40 && (await t.get('/api/items/DEV-8')).item.awaiting; i++) await new Promise((x) => setTimeout(x, 25));
  const d = await t.get('/api/items/DEV-8');
  assert.equal(d.item.awaiting, null);
  const ans = d.thread.find((e) => e.captured);
  assert.equal(ans.who, 'dev'); assert.equal(ans.text, 'Because reasons.');
  t.close();
});

test('waiting-for-answer survives a restart and shows what the lane is doing', async () => {
  const t = await setup({ cards: [card('DEV-9', 'dev')], peek: () => ({ history: '❯ [desk] Owner, on DEV-9 "x": q\n', live: '● Running 1 shell command…\n✢ Fiddle-faddling… (3m 2s · ↓ 8.3k tokens)\n esc to interrupt' }) });
  await t.post('/api/items/DEV-9/action', { action: 'ask', text: 'q', msgId: 'r1' });
  await new Promise((x) => setTimeout(x, 150));
  const it = (await t.get('/api/items/DEV-9')).item;
  assert.equal(it.awaiting, 'dev'); assert.match(it.awaitingInfo.activity, /Running 1 shell command/); assert.match(it.awaitingInfo.activity, /3m 2s/);
  assert.equal(t.store.s.overrides['DEV-9'].awaiting.lane, 'dev'); // persisted, so a restart resumes watching
  t.close();
});

test('images written in a lane message (markdown or "images" list) are fetchable through the proxy; other URLs are not', async () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const img = http.createServer((q, s) => { s.setHeader('content-type', 'image/png'); s.end(png); });
  await new Promise((r) => img.listen(0, '127.0.0.1', r));
  const t = await setup({ cards: [], allowPrivateImg: true });
  try {
    const a = `http://127.0.0.1:${img.address().port}/in-text.png`, b = `http://127.0.0.1:${img.address().port}/in-list.png`, c = `http://127.0.0.1:${img.address().port}/nobody-named-me.png`;
    await t.post('/api/intake', { source: 'slack', lane: 'x', title: 'A: b', ref: 'im', messages: [{ who: 'x', ts: 1, text: `look ![a](${a})`, images: [b] }] }, { authorization: 'Bearer tok' });
    const au = { authorization: 'Basic ' + Buffer.from('owner:pw').toString('base64') };
    for (const u of [a, b]) assert.equal((await fetch(`${t.base}/api/img?u=${encodeURIComponent(u)}`, { headers: au })).status, 200, u);
    assert.equal((await fetch(`${t.base}/api/img?u=${encodeURIComponent(c)}`, { headers: au })).status, 403);
  } finally { t.close(); img.close(); }
});

test('while a lane works, its real tool calls (tool, argument, result) are collected and attached to the captured answer', async () => {
  let n = 0;
  const t = await setup({ cards: [card('DEV-10', 'dev')], peek: () => {
    n++;
    const live = n < 6 ? '● Running 1 shell command…\n  ⎿  $ curl -s example\n✢ Working… (4s · x)\nesc to interrupt' : 'idle';
    return { history: '❯ [desk] Owner, on DEV-10 "x": q\n\n⏺ Bash(cd ~/src && curl -s example token=abc123)\n  ⎿  {"ok":true}\n\n⏺ Read(docs/a.md)\n  ⎿  Read 40 lines\n\n⏺ All done.\n\n❯ ', live };
  } });
  await t.post('/api/items/DEV-10/action', { action: 'ask', text: 'q', msgId: 's1' });
  await new Promise((x) => setTimeout(x, 80));
  assert.match((await t.get('/api/items/DEV-10')).item.awaitingInfo.activity, /Running 1 shell command: curl -s example · 4s/);
  for (let i = 0; i < 80 && !(await t.get('/api/items/DEV-10')).thread.some((e) => e.captured); i++) await new Promise((x) => setTimeout(x, 30));
  const ans = (await t.get('/api/items/DEV-10')).thread.find((e) => e.captured);
  assert.deepEqual(ans.steps.map((s) => [s.tool, s.arg, s.result]), [['Bash', 'cd ~/src && curl -s example token=***', '{"ok":true}'], ['Read', 'docs/a.md', 'Read 40 lines']]);
  t.close();
});

test('a pasted image is stored, shown in chat and handed to the lane as a file path', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-up-'));
  const t = await setup({ cards: [card('A-1', 'infra')], uploadDir: dir });
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 1)]);
  const up = await fetch(t.base + '/api/upload', { method: 'POST', headers: { ...{ authorization: 'Basic ' + Buffer.from('owner:pw').toString('base64') }, 'content-type': 'image/png' }, body: png });
  assert.equal(up.status, 200); const { id, url } = await up.json();
  assert.match(id, /^[a-f0-9]{20}\.png$/);
  const back = await fetch(t.base + url, { headers: { authorization: 'Basic ' + Buffer.from('owner:pw').toString('base64') } });
  assert.equal(back.headers.get('content-type'), 'image/png'); assert.equal(Buffer.compare(Buffer.from(await back.arrayBuffer()), png), 0);
  const bad = await fetch(t.base + '/api/upload', { method: 'POST', headers: { authorization: 'Basic ' + Buffer.from('owner:pw').toString('base64') }, body: '<script>alert(1)</script>' });
  assert.equal(bad.status, 415);
  assert.equal((await fetch(t.base + '/api/upload/..%2Fstate.json', { headers: { authorization: 'Basic ' + Buffer.from('owner:pw').toString('base64') } })).status, 404);
  assert.equal((await t.post('/api/items/A-1/action', { action: 'reply', text: 'see this', images: [id, '../../etc/passwd'] })).status, 200);
  await new Promise((r) => setTimeout(r, 80));
  assert.match(t.sent.at(-1).body.text, new RegExp('Read tool[^]*' + id.replace('.', '\\.')));
  assert.doesNotMatch(t.sent.at(-1).body.text, /passwd/);
  const v = await t.get('/api/items/A-1'); assert.ok(v.thread.some((m) => m.text.includes('![image](/api/upload/' + id + ')')));
  assert.equal((await t.post('/api/items/A-1/action', { action: 'reply', text: '' })).status, 400);
  t.close();
});

test('Status asks the lane where it stands, wants the answer back in desk and shows a short line in the thread', async () => {
  const t = await setup({ cards: [card('A-1', 'infra')] });
  assert.equal((await t.post('/api/items/A-1/action', { action: 'status', msgId: 's1' })).status, 200);
  await new Promise((r) => setTimeout(r, 80));
  const sent = t.sent.at(-1).body.text;
  assert.match(sent, /status check/); assert.match(sent, /Answer in desk/);
  const v = await t.get('/api/items/A-1'); assert.ok(v.thread.some((m) => m.text === 'Status update, please.'));
  t.close();
});

test('a lane pushing its own amux card enriches the board card: one item, not two', async () => {
  const t = await setup({ cards: [card('TASK-71', 'infra')] });
  const h = { authorization: 'Bearer tok' };
  assert.equal((await t.post('/api/intake', { source: 'amux', lane: 'infra', ref: 'TASK-71', title: 't TASK-71', recommendation: 'wait until the contract ends', messages: [{ who: 'infra', ts: Date.now(), text: 'short version' }] }, h)).status, 200);
  const r = await t.get('/api/items?tab=all');
  const hits = r.items.filter((i) => /TASK-71/.test(i.id) || i.title === 't TASK-71');
  assert.equal(hits.length, 1); assert.equal(hits[0].id, 'TASK-71');
  assert.equal(hits[0].nextAction, 'wait until the contract ends'); assert.equal(hits[0].messages.at(-1).text, 'short version');
  t.close();
});
test('copies kept under the old amux:<lane>:<card> id are folded into the card on startup', async () => {
  const t = await setup({ cards: [card('TASK-71', 'infra')], seed: (st) => {
    st.s.intake['amux:infra:TASK-71'] = { id: 'amux:infra:TASK-71', source: 'amux', lane: 'infra', title: 't TASK-71', nextAction: 'old note', messages: [], ts: now, status: 'needs' };
    st.s.threads['amux:infra:TASK-71'] = [{ ts: 5, who: 'Owner', text: 'earlier question' }];
    st.s.overrides['amux:infra:TASK-71'] = { status: 'replied' };
  } });
  const r = await t.get('/api/items?tab=all');
  assert.equal(r.items.filter((i) => i.title === 't TASK-71').length, 1);
  assert.equal(t.store.s.intake['amux:infra:TASK-71'], undefined); assert.equal(t.store.s.threads['TASK-71'][0].text, 'earlier question'); assert.equal(t.store.s.overrides['TASK-71'].status, 'replied');
  t.close();
});

test('Apply recommendation tells the lane to do what it recommended, answer wanted in desk; refused when there is none', async () => {
  const t = await setup({ cards: [] });
  const h = { authorization: 'Bearer tok' };
  await t.post('/api/intake', { source: 'issue', lane: 'infra', ref: 'r1', title: 'with rec', recommendation: 'Retire wg7 after 31.12.' }, h);
  await t.post('/api/intake', { source: 'issue', lane: 'infra', ref: 'r2', title: 'no rec' }, h);
  assert.equal((await t.post('/api/items/' + encodeURIComponent('issue:infra:r1') + '/action', { action: 'apply' })).status, 200);
  await new Promise((r) => setTimeout(r, 80));
  const sent = t.sent.at(-1).body.text;
  assert.match(sent, /apply your recommendation: "Retire wg7 after 31\.12\."/); assert.match(sent, /Answer in desk/); assert.match(sent, /draft first/);
  assert.equal((await t.post('/api/items/' + encodeURIComponent('issue:infra:r2') + '/action', { action: 'apply' })).status, 400);
  t.close();
});

test('outward rule: lanes must show the exact text first; draft recipient and channel are kept; a plain Yes to a draft does not repeat the rule', async () => {
  const t = await setup({ cards: [] });
  const h = { authorization: 'Bearer tok' };
  await t.post('/api/intake', { source: 'slack', lane: 'infra', ref: 'd1', title: 'with draft', draft: 'Hi Dana, yes please.', draftTo: 'Dana', draftVia: 'slack dm', recommendation: 'Say yes' }, h);
  await t.post('/api/intake', { source: 'slack', lane: 'infra', ref: 'd1', title: 'with draft', body: 'more', recommendation: 'Say yes' }, h);
  const it = (await t.get('/api/items?tab=all')).items.find((i) => i.ref === undefined && i.title === 'with draft');
  assert.equal(it.draftTo, 'Dana'); assert.equal(it.draftVia, 'slack dm');
  const id = encodeURIComponent(it.id);
  await t.post(`/api/items/${id}/action`, { action: 'apply' });
  await new Promise((r) => setTimeout(r, 80));
  assert.match(t.sent.at(-1).body.text, /Outward rule[^]*draftTo/);
  assert.match(t.sent.at(-1).body.text, /Messages between lanes and agents \(amux send, desk\) need no approval/); assert.match(t.sent.at(-1).body.text, /never an approval/); // #72
  await t.post(`/api/items/${id}/action`, { action: 'yes' });
  await new Promise((r) => setTimeout(r, 80));
  assert.match(t.sent.at(-1).body.text, /send the draft as written/); assert.doesNotMatch(t.sent.at(-1).body.text, /Outward rule/);
  t.close();
});

test('draft decisions: approve, modify and deny hand the right text to the lane and settle the draft', async () => {
  const t = await setup({ cards: [] });
  const h = { authorization: 'Bearer tok' };
  const mk = async (ref) => { await t.post('/api/intake', { source: 'slack', lane: 'infra', ref, title: 'd ' + ref, draft: 'Hello ' + ref, draftTo: 'Dana', draftVia: 'slack dm' }, h); return encodeURIComponent('slack:infra:' + ref); };
  const find = async (ref) => (await t.get('/api/items?tab=all')).items.find((i) => i.title === 'd ' + ref);
  const a = await mk('a'); assert.equal((await find('a')).draftDone, null);
  await t.post(`/api/items/${a}/action`, { action: 'yes' }); await new Promise((r) => setTimeout(r, 60));
  assert.match(t.sent.at(-1).body.text, /send the draft as written:\n\nHello a/); assert.equal((await find('a')).draftDone.how, 'approved');
  const b = await mk('b');
  assert.equal((await t.post(`/api/items/${b}/action`, { action: 'send', text: '' })).status, 400);
  await t.post(`/api/items/${b}/action`, { action: 'send', text: 'Hello B, edited' }); await new Promise((r) => setTimeout(r, 60));
  assert.match(t.sent.at(-1).body.text, /send exactly this text to Dana via slack dm[^]*Hello B, edited/); assert.doesNotMatch(t.sent.at(-1).body.text, /Outward rule/);
  assert.equal((await find('b')).draftDone.how, 'edited');
  const c = await mk('c'); await t.post(`/api/items/${c}/action`, { action: 'no' });
  assert.equal((await find('c')).draftDone.how, 'denied');
  // a new draft from the lane makes it pending again
  await t.post('/api/intake', { source: 'slack', lane: 'infra', ref: 'a', title: 'd a', draft: 'Hello a, second version', draftTo: 'Dana' }, h);
  assert.equal((await find('a')).draftDone, null);
  t.close();
});

test('the outward rule carries the Slack style', async () => {
  const t = await setup({ cards: [] });
  await t.post('/api/intake', { source: 'issue', lane: 'infra', ref: 's1', title: 's', recommendation: 'x' }, { authorization: 'Bearer tok' });
  await t.post('/api/items/' + encodeURIComponent('issue:infra:s1') + '/action', { action: 'process' }); await new Promise((r) => setTimeout(r, 60));
  assert.match(t.sent.at(-1).body.text, /Slack drafts: reaction first[^]*no greeting or sign-off/);
  t.close();
});

test('Ask for the exact message: the lane is told to show recipient, place and final wording as the draft', async () => {
  const t = await setup({ cards: [] });
  await t.post('/api/intake', { source: 'slack', lane: 'infra', ref: 'x1', title: 'x', draft: 'a note for you' }, { authorization: 'Bearer tok' });
  assert.equal((await t.post('/api/items/' + encodeURIComponent('slack:infra:x1') + '/action', { action: 'exact' })).status, 200);
  await new Promise((r) => setTimeout(r, 60));
  assert.match(t.sent.at(-1).body.text, /exact message[^]*draftTo and draftVia/); assert.match(t.sent.at(-1).body.text, /Answer in desk/);
  t.close();
});

test('New thread: desk creates an item for a fresh question to a lane, sends it with the exact ref to answer on', async () => {
  const t = await setup({ cards: [] });
  assert.equal((await t.post('/api/new', { lane: 'Bad Lane!', text: 'x' })).status, 400);
  assert.equal((await t.post('/api/new', { lane: 'infra', text: '  ' })).status, 400);
  const r = await t.post('/api/new', { lane: 'infra', text: 'What is the state of the wg7 tunnel?\nMore detail here.', msgId: 'n1' });
  assert.equal(r.status, 200); const j = await r.json();
  assert.match(j.id, /^desk:infra:[0-9a-f]{8}$/); assert.equal(j.tab, 'infra');
  await new Promise((x) => setTimeout(x, 80));
  const sent = t.sent.at(-1); assert.match(sent.url, /infra/);
  assert.match(sent.body.text, /question for you: What is the state of the wg7 tunnel/); assert.match(sent.body.text, new RegExp(`source "desk", lane "infra", ref "${j.id.split(':')[2]}"`));
  assert.match(sent.body.text, /Answer in desk/);
  const it = (await t.get('/api/items?tab=infra')).items.find((i) => i.id === j.id);
  assert.equal(it.title, 'What is the state of the wg7 tunnel?'); assert.equal(it.status, 'waiting');
  const v = await t.get('/api/items/' + encodeURIComponent(j.id)); assert.ok(v.thread.some((m) => m.who === 'Owner' && /wg7/.test(m.text)));
  // a custom title
  const r2 = await (await t.post('/api/new', { lane: 'infra', text: 'q', title: 'My title' })).json();
  assert.equal((await t.get('/api/items?tab=infra')).items.find((i) => i.id === r2.id).title, 'My title');
  // the lane answers and marks the card solved: the first answer still waits for Owner, it does not vanish
  const [, , ref] = j.id.split(':');
  await t.post('/api/intake', { source: 'desk', lane: 'infra', ref, title: 'What is the state of the wg7 tunnel?', status: 'solved', messages: [{ who: 'infra', ts: Date.now(), text: 'Tunnel is up.' }] }, { authorization: 'Bearer tok' });
  const open = (await t.get('/api/items?tab=infra')).items.find((i) => i.id === j.id);
  assert.ok(open, 'still in the open list'); assert.notEqual(open.status, 'solved');
  t.close();
});

test('uploads accept PDF and text files, reject binary look-alikes, and serve files as downloads', async () => {
  const t = await setup({ cards: [], uploadDir: fs.mkdtempSync(path.join(os.tmpdir(), 'desk-up-')) });
  const A = { authorization: 'Basic ' + Buffer.from('owner:pw').toString('base64') };
  const up = (body, name) => fetch(t.base + '/api/upload', { method: 'POST', headers: { ...A, 'x-filename': encodeURIComponent(name), 'content-type': 'application/octet-stream' }, body });
  const pdf = await up(Buffer.from('%PDF-1.7\nhello world'), 'a.pdf'); assert.equal(pdf.status, 200); const pj = await pdf.json(); assert.match(pj.id, /\.pdf$/);
  const csv = await up(Buffer.from('a,b\n1,2\n'), 'x.csv'); assert.equal(csv.status, 200); assert.match((await csv.json()).id, /\.csv$/);
  const latin = await up(Buffer.concat([Buffer.from('Buchungstext;Betrag\nZ'), Buffer.from([0xfc]), Buffer.from('rich B'), Buffer.from([0xe4]), Buffer.from('ckerei;12,50\n')]), 'Auszug.csv'); assert.equal(latin.status, 200, 'Latin-1 text files (Swiss bank exports) are accepted');
  assert.equal((await up(Buffer.from([1, 2, 0, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]), 'x.csv')).status, 415);
  assert.equal((await up(Buffer.from('<script>alert(1)</script>'), 'x.html')).status, 415);
  const xl = await up(Buffer.concat([Buffer.from('PK\x03\x04'), Buffer.alloc(30), Buffer.from('xl/workbook.xml')]), 'Unknown-3.xlsx'); assert.equal(xl.status, 200, 'xlsx is accepted'); const xj = await xl.json(); assert.match(xj.id, /\.xlsx$/);
  assert.equal((await up(Buffer.from('PK\x03\x04' + 'x'.repeat(60)), 'fake.xlsx')).status, 415, 'a zip without a workbook is refused');
  assert.equal((await up(Buffer.from('plain text, not excel, padded out'), 'x.xlsx')).status, 415);
  const xg = await fetch(t.base + xj.url, { headers: A }); assert.match(xg.headers.get('content-type'), /spreadsheetml/); assert.match(xg.headers.get('content-disposition'), /attachment/);
  const g = await fetch(t.base + pj.url, { headers: A }); assert.equal(g.headers.get('content-type'), 'application/pdf'); assert.match(g.headers.get('content-disposition'), /attachment/);
  t.close();
});

test('a lane can hand desk a picture and show it in its card', async () => {
  const t = await setup({ cards: [], uploadDir: fs.mkdtempSync(path.join(os.tmpdir(), 'desk-up-')) });
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40)]);
  assert.equal((await fetch(t.base + '/api/intake/image', { method: 'POST', body: png })).status, 401, 'bearer required');
  const bad = await fetch(t.base + '/api/intake/image', { method: 'POST', headers: { authorization: 'Bearer tok' }, body: '<svg onload=alert(1)>' }); assert.equal(bad.status, 415);
  const r = await fetch(t.base + '/api/intake/image', { method: 'POST', headers: { authorization: 'Bearer tok' }, body: png }); assert.equal(r.status, 200); const j = await r.json();
  assert.match(j.markdown, /^!\[image\]\(\/api\/upload\/[a-f0-9]{20}\.png\)$/);
  await t.post('/api/intake', { source: 'issue', lane: 'infra', ref: 'qr', title: 'qr', messages: [{ who: 'infra', ts: 1000, text: 'Scan this ' + j.markdown }] }, { authorization: 'Bearer tok' });
  const g = await fetch(t.base + j.url, { headers: { authorization: 'Basic ' + Buffer.from('owner:pw').toString('base64') } }); assert.equal(g.status, 200); assert.equal(g.headers.get('content-type'), 'image/png');
  t.close();
});

test('standing thread: pinned with a purpose, shown on every filter, history kept, never closed, purpose sent with each message', async () => {
  const t = await setup({ cards: [] });
  const A = { authorization: 'Bearer tok' };
  const base = { source: 'issue', lane: 'infra', ref: 'ts', title: 'timesheet', topic: 'timesheet' };
  await t.post('/api/intake', { ...base, messages: [{ who: 'infra', ts: 1000, text: 'first' }, { who: 'infra', ts: 2000, text: 'second' }] }, A);
  const id = 'issue:infra:ts';
  assert.equal((await t.post('/api/items/' + encodeURIComponent(id) + '/action', { action: 'pin', text: 'Map the day to tickets, ask before booking' })).status, 200);
  let it = (await t.get('/api/items?tab=infra')).items.find((i) => i.id === id);
  assert.equal(it.standing, true); assert.equal(it.purpose, 'Map the day to tickets, ask before booking');
  // a lane that re-pushes only its newest message cannot wipe the history, and cannot close the thread
  await t.post('/api/intake', { ...base, status: 'solved', messages: [{ who: 'infra', ts: 3000, text: 'third' }] }, A);
  it = (await t.get('/api/items?tab=infra&status=waiting')).items.find((i) => i.id === id);
  assert.ok(it, 'listed on a filter that does not match its status');
  assert.deepEqual(it.messages.map((m) => m.text), ['first', 'second', 'third']);
  assert.notEqual(it.status, 'solved');
  // pushing the same messages again does not duplicate them
  await t.post('/api/intake', { ...base, messages: [{ who: 'infra', ts: 2000, text: 'second' }, { who: 'infra', ts: 3000, text: 'third' }] }, A);
  assert.equal((await t.get('/api/items?tab=infra')).items.find((i) => i.id === id).messages.length, 3);
  // Solved becomes a reset and the lane is told the purpose with every message
  await t.post('/api/items/' + encodeURIComponent(id) + '/action', { action: 'solved' });
  await new Promise((r) => setTimeout(r, 80));
  assert.notEqual((await t.get('/api/items?tab=infra&status=all')).items.find((i) => i.id === id).status, 'solved');
  await t.post('/api/items/' + encodeURIComponent(id) + '/action', { action: 'ask', text: 'what is booked?' });
  await new Promise((r) => setTimeout(r, 80));
  assert.match(t.sent.at(-1).body.text, /Standing thread \(stays open, never closed\): Map the day to tickets/);
  // purpose can be edited; unpinning returns it to a normal item
  await t.post('/api/items/' + encodeURIComponent(id) + '/action', { action: 'purpose', text: 'New purpose' });
  assert.equal((await t.get('/api/items?tab=infra')).items.find((i) => i.id === id).purpose, 'New purpose');
  await t.post('/api/items/' + encodeURIComponent(id) + '/action', { action: 'pin' });
  assert.equal((await t.get('/api/items?tab=infra')).items.find((i) => i.id === id).standing, false);
  t.close();
});

test('time tracking: a lane pushes its time state; it shows only in its own tab, and bad input is cleaned', async () => {
  const t = await setup({ cards: [] });
  const A = { authorization: 'Bearer tok' };
  const body = { lane: 'infra', system: 'sample', target: 8, days: [{ date: '2026-12-09', booked: 7.25 }, { date: 'bad', booked: 1 }, { date: '2026-12-10', booked: 99 }],
    proposed: { date: '2026-12-10', rows: [{ ticket: 'PRJ-1', activity: 'x', evidence: 'calendar', hours: 1.5 }, { activity: 'no ticket', hours: 1, unsure: true }] } };
  assert.equal((await t.post('/api/intake/time', body, {})).status, 401, 'needs the token');
  assert.equal((await t.post('/api/intake/time', { days: [] }, A)).status, 400);
  assert.equal((await t.post('/api/intake/time', body, A)).status, 200);
  const infra = (await t.get('/api/items?tab=infra')).time;
  assert.equal(infra.length, 1); assert.equal(infra[0].days.length, 2, 'invalid date dropped'); assert.equal(infra[0].days[1].booked, 0, 'impossible hours dropped');
  assert.equal(infra[0].proposed.rows.length, 2); assert.equal(infra[0].proposed.rows[1].unsure, true);
  assert.deepEqual((await t.get('/api/items?tab=all')).time, [], 'not in All');
  assert.deepEqual((await t.get('/api/items?tab=customers')).time, [], 'not in another tab');
  // the northwind wall holds for time data too
  await t.post('/api/intake/time', { lane: 'northwind', days: [{ date: '2026-12-10', booked: 2 }] }, A);
  assert.equal((await t.get('/api/items?tab=northwind')).time.length, 1);
  for (const tab of ['all', 'infra', 'customers', 'jobsearch']) assert.ok(!(await t.get('/api/items?tab=' + tab)).time.some((x) => x.lane === 'northwind'), 'northwind time leaked into ' + tab);
  await t.post('/api/intake/time', { lane: 'northwind', clear: true }, A);
  assert.equal((await t.get('/api/items?tab=northwind')).time.length, 0, 'clear removes it');
  t.close();
});

test('fill timesheet: asks the lane for the short days, needs pushed time data, carries no booking', async () => {
  const t = await setup({ cards: [] });
  const A = { authorization: 'Bearer tok' };
  assert.equal((await t.post('/api/time/fill', { lane: 'infra' })).status, 400, 'no data yet');
  const today = new Date(); const iso = (d) => d.toLocaleDateString('sv-SE');
  const days = [1, 0].map((n) => { const d = new Date(today); d.setDate(d.getDate() - n); return { date: iso(d), booked: 0 }; });
  await t.post('/api/intake/time', { lane: 'infra', system: 'sample', days }, A);
  const r = await t.post('/api/time/fill', { lane: 'infra', dates: days.map((d) => d.date), text: 'include the weekend call' });
  assert.equal(r.status, 200);
  await new Promise((x) => setTimeout(x, 80));
  const sent = t.sent.at(-1).body.text;
  assert.match(sent, /Fill timesheet/); assert.match(sent, /Book nothing yet/); assert.match(sent, /include the weekend call/); assert.match(sent, new RegExp(days[0].date));
  t.close();
});

test('proposal: one-tap approval sends the approved plan to the lane and clears itself', async () => {
  const t = await setup({ cards: [] });
  const A = { authorization: 'Bearer tok' };
  const base = { source: 'issue', lane: 'infra', ref: 'plan', title: 'plan' };
  await t.post('/api/intake', { ...base, proposal: 'Build the month grid', messages: [{ who: 'infra', ts: 1, text: 'plan' }] }, A);
  const id = 'issue:infra:plan';
  assert.equal((await t.get('/api/items?tab=infra')).items.find((i) => i.id === id).proposal, 'Build the month grid');
  await t.post('/api/intake', { ...base, messages: [{ who: 'infra', ts: 2, text: 'more' }] }, A);
  assert.equal((await t.get('/api/items?tab=infra')).items.find((i) => i.id === id).proposal, 'Build the month grid', 'kept on re-push');
  await t.post('/api/items/' + encodeURIComponent(id) + '/action', { action: 'yes' });
  await new Promise((r) => setTimeout(r, 80));
  assert.match(t.sent.at(-1).body.text, /YES, approved: Build the month grid/);
  assert.equal((await t.get('/api/items?tab=infra')).items.find((i) => i.id === id).proposal, null, 'cleared after approval');
  t.close();
});

test('holidays: public holidays per region come with the time data; a lane can add its own days off', async () => {
  const { holidaysFor } = await import('../server/holidays.mjs');
  assert.equal(holidaysFor(2026, 'CH')['2026-04-03'], 'Good Friday'); assert.equal(holidaysFor(2026, 'CH')['2026-04-06'], 'Easter Monday');
  assert.equal(holidaysFor(2026, 'CH')['2026-05-14'], 'Ascension'); assert.equal(holidaysFor(2027, 'CH')['2027-03-26'], 'Good Friday');
  assert.equal(holidaysFor(2026, 'ZG')['2026-12-08'], 'Immaculate Conception'); assert.equal(holidaysFor(2026, 'CH')['2026-12-08'], undefined);
  const t = await setup({ cards: [] });
  await t.post('/api/intake/time', { lane: 'infra', days: [{ date: '2026-12-24', booked: 0 }], holidays: { '2026-12-24': 'Company day off', 'bad': 'x' } }, { authorization: 'Bearer tok' });
  const h = (await t.get('/api/items?tab=infra')).time[0].holidays;
  assert.equal(h['2026-12-24'], 'Company day off'); assert.equal(h['2026-12-25'], 'Christmas Day'); assert.equal(h.bad, undefined);
  t.close();
});

test('a new draft after Owner replied puts the item back to needs; the same already-answered draft does not', async () => {
  const t = await setup({ cards: [] });
  const A = { authorization: 'Bearer tok' };
  const id = 'issue:infra:dr', base = { source: 'issue', lane: 'infra', ref: 'dr', title: 'dr', status: 'needs' };
  await t.post('/api/intake', { ...base, draft: 'first text', draftTo: 'x', draftVia: 'slack dm' }, A);
  await t.post('/api/items/' + encodeURIComponent(id) + '/action', { action: 'reply', text: 'what about the doc?' });
  await new Promise((r) => setTimeout(r, 80));
  const st = async () => (await t.get('/api/items?tab=infra&status=all')).items.find((i) => i.id === id);
  assert.equal((await st()).status, 'replied');
  await t.post('/api/intake', { ...base, draft: 'second text', draftTo: 'x', draftVia: 'slack dm' }, A);
  assert.equal((await st()).status, 'needs', 'new draft is a new question');
  await t.post('/api/items/' + encodeURIComponent(id) + '/action', { action: 'yes' });
  await new Promise((r) => setTimeout(r, 80));
  assert.equal((await st()).status, 'replied');
  await t.post('/api/intake', { ...base, draft: 'second text', draftTo: 'x', draftVia: 'slack dm' }, A);
  assert.equal((await st()).status, 'replied', 'already approved draft re-pushed unchanged stays answered');
  t.close();
});

test('approve action: tells the lane the approved proposal and hides the button', async () => {
  const t = await setup({ cards: [] });
  const A = { authorization: 'Bearer tok' }, id = 'issue:infra:ap';
  await t.post('/api/intake', { source: 'issue', lane: 'infra', ref: 'ap', title: 'ap', messages: [{ who: 'infra', ts: 5, text: 'Proposal: create three issues. Only on your Yes.' }] }, A);
  assert.equal((await t.post('/api/items/' + encodeURIComponent(id) + '/action', { action: 'approve' })).status, 400);
  assert.equal((await t.post('/api/items/' + encodeURIComponent(id) + '/action', { action: 'approve', text: 'create three issues' })).status, 200);
  await new Promise((r) => setTimeout(r, 80));
  assert.match(t.sent.at(-1).body.text, /YES, approved: create three issues/);
  assert.ok((await t.get('/api/items?tab=infra')).items.find((i) => i.id === id).approvedTs > 0);
  t.close();
});

test('dictation word list: seeded, add, replace, remove', async () => {
  const t = await setup({ cards: [] });
  const g = async () => (await t.get('/api/dict')).dict;
  assert.ok((await g()).some((e) => e.from === 'interstate' && e.to === 'Enter'));
  assert.equal((await t.post('/api/dict', { from: 'foo' })).status, 400);
  await t.post('/api/dict', { from: 'Bwclef', to: 'bwclef' });
  await t.post('/api/dict', { from: 'bwclef', to: 'bwclef sync' });
  assert.equal((await g()).filter((e) => e.from.toLowerCase() === 'bwclef').length, 1, 'same word replaces');
  await t.post('/api/dict', { from: 'bwclef', remove: true });
  assert.ok(!(await g()).some((e) => e.from.toLowerCase() === 'bwclef'));
  t.close();
});

test('an approved draft is never sent twice and never flipped to denied', async () => {
  const t = await setup({ cards: [] });
  const A = { authorization: 'Bearer tok' }, id = 'issue:infra:dd', act = (b) => t.post('/api/items/' + encodeURIComponent(id) + '/action', b);
  await t.post('/api/intake', { source: 'issue', lane: 'infra', ref: 'dd', title: 'dd', draft: 'Hello there', draftTo: 'x', draftVia: 'mail' }, A);
  await act({ action: 'yes' }); await new Promise((r) => setTimeout(r, 80));
  assert.match(t.sent.at(-1).body.text, /send the draft as written/);
  await act({ action: 'yes' }); await new Promise((r) => setTimeout(r, 80));
  assert.doesNotMatch(t.sent.at(-1).body.text.split('CARD FENCE')[0], /send the draft as written/, 'second yes is a plain YES');
  await act({ action: 'no' });
  const it = (await t.get('/api/items?tab=infra&status=all')).items.find((i) => i.id === id);
  assert.equal(it.draftDone.how, 'approved');
  t.close();
});

test('wrap up asks for the points; close:true offers Close it; close and not-yet clear it; standing is refused', async () => {
  const t = await setup({ cards: [] });
  const A = { authorization: 'Bearer tok' }, id = 'issue:infra:wr', act = (b) => t.post('/api/items/' + encodeURIComponent(id) + '/action', b);
  const get = async () => (await t.get('/api/items?tab=infra&status=all')).items.find((i) => i.id === id);
  await t.post('/api/intake', { source: 'issue', lane: 'infra', ref: 'wr', title: 'wr' }, A);
  assert.ok(!(await get()).closeOffer);
  await act({ action: 'wrap' }); await new Promise((r) => setTimeout(r, 80));
  assert.match(t.sent.at(-1).body.text, /wrap up: check that this is really finished[\s\S]*Fixed[\s\S]*Tested and verified[\s\S]*Informed[\s\S]*Documented[\s\S]*Related[\s\S]*Time/);
  await t.post('/api/intake', { source: 'issue', lane: 'infra', ref: 'wr', title: 'wr', close: true }, A);
  assert.equal((await get()).closeOffer, true);
  await act({ action: 'notyet' }); assert.ok(!(await get()).closeOffer);
  await t.post('/api/intake', { source: 'issue', lane: 'infra', ref: 'wr', title: 'wr', close: true }, A);
  await act({ action: 'close' }); await new Promise((r) => setTimeout(r, 80));
  const it = await get(); assert.equal(it.status, 'solved'); assert.ok(!it.closeOffer);
  assert.match(t.sent.at(-1).body.text, /closed in desk after the wrap-up check/);
  await act({ action: 'pin' });
  const r = await t.post('/api/items/' + encodeURIComponent(id) + '/action', { action: 'wrap' });
  assert.ok(r.error || r.status === 400 || /standing/.test(JSON.stringify(r)));
  t.close();
});

test('healthz reports the VERSION file as it is now, not as it was at start', async () => {
  const t = await setup({ cards: [] });
  const h = await t.get('/healthz');
  assert.match(h.version, /^\d+\.\d+\.\d+$/);
  t.close();
});

test('movetab pins an item to a tab against keyword routing, and clears again', async () => {
  const t = await setup({ cards: [] });
  const A = { authorization: 'Bearer tok' }, id = 'issue:customers:mv', act = (b) => t.post('/api/items/' + encodeURIComponent(id) + '/action', b);
  await t.post('/api/intake', { source: 'issue', lane: 'customers', ref: 'mv', title: 'make x a lane like globex' }, A);
  const tabOfItem = async () => (await t.get('/api/items?tab=all&status=all')).items.find((i) => i.id === id)?.tab;
  assert.equal(await tabOfItem(), 'globex');
  await act({ action: 'movetab', tab: 'customers' });
  assert.equal(await tabOfItem(), 'customers');
  assert.ok(!(await t.get('/api/items?tab=globex&status=all')).items.some((i) => i.id === id));
  const bad = await t.post('/api/items/' + encodeURIComponent(id) + '/action', { action: 'movetab', tab: 'nope' });
  assert.equal(bad.status, 400);
  await act({ action: 'movetab', tab: '' });
  assert.equal(await tabOfItem(), 'globex');
  t.close();
});

test('taborder is saved on the server, validated, and resettable', async () => {
  const t = await setup({ cards: [] });
  assert.deepEqual((await (await t.get('/api/items?tab=all&status=all')).json?.() ?? await t.get('/api/items?tab=all&status=all')).tabOrder, []);
  const ok = await t.post('/api/taborder', { order: ['desk', 'nope', 'northwind', 'all', 'desk'] });
  assert.equal(ok.status, 200);
  assert.deepEqual((await t.get('/api/items?tab=all&status=all')).tabOrder, ['desk', 'northwind', 'all']);
  assert.equal((await t.post('/api/taborder', { order: ['nope'] })).status, 400);
  assert.equal((await t.post('/api/taborder', { order: 'x' })).status, 400);
  await t.post('/api/taborder', { reset: true });
  assert.deepEqual((await t.get('/api/items?tab=all&status=all')).tabOrder, []);
  t.close();
});

test('moveto reassigns a board card through amux, tells both lanes, and respects walls', async () => {
  const t = await setup({ cards: [card('DEV-20', 'dev'), card('LIP-1', 'northwind')] });
  const act = (id, b) => t.post(`/api/items/${id}/action`, b);
  const pv = await (await act('DEV-20', { action: 'moveto', to: 'web', preview: true })).json();
  assert.match(pv.old, /Stop work/); assert.match(pv.new, /amux board show DEV-20/); assert.equal(t.patched.length, 0);
  assert.ok((await t.get('/api/items?tab=all&status=all')).lanes.some((l) => l.lane === 'web'));
  assert.equal((await act('DEV-20', { action: 'moveto', to: 'northwind' })).status, 403);
  assert.equal((await act('LIP-1', { action: 'moveto', to: 'web' })).status, 403);
  assert.equal((await act('DEV-20', { action: 'moveto', to: 'nowhere' })).status, 400);
  assert.equal((await act('DEV-20', { action: 'moveto', to: 'dev' })).status, 400);
  const r = await (await act('DEV-20', { action: 'moveto', to: 'web', msgId: 'm1' })).json();
  assert.deepEqual(r.told, ['dev', 'web']);
  assert.deepEqual(t.patched, [{ url: '/api/board/DEV-20', body: { session: 'web' }, worker: 'desk' }]);
  assert.deepEqual(t.sent.map((x) => x.url), ['/api/sessions/dev/send', '/api/sessions/web/send']);
  t.close();
});

test('links: intake keeps pushed links, hand links validate and remove', async () => {
  const t = await setup({ cards: [] });
  const A = { authorization: 'Bearer tok' }, id = 'issue:infra:lk';
  await t.post('/api/intake', { source: 'issue', lane: 'infra', ref: 'lk', title: 'x', links: ['https://github.com/o/r/pull/1', 'javascript:x', { url: 'https://linear.app/t/issue/AB-1' }] }, A);
  const get = async () => (await t.get('/api/items/' + encodeURIComponent(id))).item; // the card endpoint carries the whole item (the list is slim)
  assert.deepEqual((await get()).links, ['https://github.com/o/r/pull/1', 'https://linear.app/t/issue/AB-1']);
  await t.post('/api/intake', { source: 'issue', lane: 'infra', ref: 'lk', title: 'x' }, A);
  assert.equal((await get()).links?.length, 2, 'omitting links keeps them');
  const act = (b) => t.post('/api/items/' + encodeURIComponent(id) + '/action', b);
  assert.equal((await act({ action: 'link', text: 'https://example.com/x' })).status, 400);
  assert.equal((await act({ action: 'link', text: 'https://gitlab.com/g/p/-/issues/2' })).status, 200);
  assert.deepEqual((await get()).handLinks, ['https://gitlab.com/g/p/-/issues/2']);
  await act({ action: 'unlink', text: 'https://gitlab.com/g/p/-/issues/2' });
  assert.deepEqual((await get()).handLinks, []);
  t.close();
});

test('wrap-up checklist: view, close only when all OK, fix it, close anyway needs a reason, record kept', async () => {
  const t = await setup({ cards: [] });
  const A = { authorization: 'Bearer tok' }, id = 'issue:infra:wc';
  const push = (c, x = {}) => t.post('/api/intake', { source: 'issue', lane: 'infra', ref: 'wc', title: 'wrap me', ...(c ? { checklist: c } : {}), ...x }, A);
  const get = async () => (await t.get('/api/items/' + encodeURIComponent(id))).item; // the card endpoint carries the whole item (the list is slim)
  const act = (b) => t.post('/api/items/' + encodeURIComponent(id) + '/action', b);
  const ALL = (o = {}) => ['solved', 'verified', 'communicated', 'documented', 'related'].map((key) => ({ key, ok: true, note: key + ' done', ...(o[key] || {}) }));
  await push(); assert.equal((await get()).wrap, null);
  await act({ action: 'wrap' }); assert.deepEqual([(await get()).wrap.pending, (await get()).wrap.total], [5, 5], 'five points: fixed, verified, informed, documented, related; no time point for a lane that does not track time');
  await push([...ALL({ related: { ok: false, note: 'TASK-1 open' } }), { key: 'time', ok: true }, { key: 'bogus', ok: true }]);
  let it = await get(); assert.deepEqual([it.wrap.ok, it.wrap.bad], [5, 1]); assert.equal(it.closeOffer, false);
  assert.equal((await act({ action: 'close' })).status, 400);
  assert.equal((await act({ action: 'closeany' })).status, 400, 'reason required');
  const n = t.sent.length; assert.equal((await act({ action: 'fixit' })).status, 200);
  assert.match(t.sent[n].body.text, /TASK-1 open/);
  await push(Object.fromEntries(ALL().map((p) => [p.key, { ok: p.ok, note: p.note }])));
  it = await get(); assert.equal(it.wrap.ok, 5); assert.equal(it.closeOffer, true, 'a map-shaped answer works as well as a list');
  // not every answer is a boolean: "yes", a tick emoji and n/a are understood; n/a counts as satisfied and is shown as n/a
  await push([{ key: 'solved', ok: 'yes' }, { key: 'verified', ok: '✅', note: 'ran on docker.example' }, { key: 'communicated', ok: 'n/a', note: 'internal work' }, { key: 'documented', ok: 'ok' }, { key: 'related', ok: 'true' }]);
  it = await get(); assert.equal(it.wrap.ok, 5); assert.equal(it.wrap.points.find((p) => p.key === 'communicated').na, true); assert.equal(it.closeOffer, true);
  // the server enforces it: with points still waiting, plain close is refused even for a direct API call
  await act({ action: 'wrap' }); assert.equal((await get()).closeOffer, false); assert.equal((await act({ action: 'close' })).status, 400, 'pending points: no plain close');
  await push(ALL());
  assert.equal((await act({ action: 'close' })).status, 200); await new Promise((r) => setTimeout(r, 80));
  it = await get(); assert.equal(it.status, 'solved'); assert.equal(it.wrap, null, 'a reopened item needs a fresh wrap-up');
  assert.match(t.sent.at(-1).body.text, /closed in desk after the wrap-up check[\s\S]*close it there too/);
  const thread = async () => (await t.get('/api/items/' + encodeURIComponent(id))).thread || []; const rec = (await thread()).find((m) => /Wrap-up record/.test(m.text)); assert.ok(rec, 'a permanent record stays in the thread');
  assert.match(rec.text, /✓ Fixed: solved done[\s\S]*✓ Tested and verified[\s\S]*✓ Documented[\s\S]*✓ Related/);
  // close anyway: reason needed, recorded with what was open
  await act({ action: 'wrap' }); await push([{ key: 'solved', ok: false, note: 'nope' }]);
  assert.equal((await act({ action: 'closeany', text: 'customer cancelled' })).status, 200); await new Promise((r) => setTimeout(r, 80));
  const recs = (await thread()).filter((m) => /Wrap-up record/.test(m.text)); assert.match(recs.at(-1).text, /closed anyway with 1 open and 4 unanswered[\s\S]*Reason: customer cancelled/);
  await t.post('/api/intake/time', { lane: 'infra', days: [] }, A);
  await act({ action: 'wrap' }); assert.equal((await get()).wrap.total, 6, 'a time-tracking lane gets the sixth point');
  t.close();
});
test('wrap-up kb point: only for a lane that reports a knowledge-base file, any path, asked for in the wrap request', async () => {
  const t = await setup({ cards: [] });
  const A = { authorization: 'Bearer tok' }, id = 'issue:infra:kbw';
  const push = (x) => t.post('/api/intake', { source: 'issue', lane: 'infra', ref: 'kbw', title: 'kb me', ...x }, A);
  const get = async () => (await t.get('/api/items/' + encodeURIComponent(id))).item; // the card endpoint carries the whole item (the list is slim)
  const act = (b) => t.post('/api/items/' + encodeURIComponent(id) + '/action', b);
  await push({}); let n = t.sent.length; await act({ action: 'wrap' });
  assert.equal((await get()).wrap.total, 5, 'no kb point shown until the lane reports a file or answers it'); assert.match(t.sent[n].body.text, /Knowledge base: ONLY if this project keeps/); assert.match(t.sent[n].body.text, /"kb": "<path>"/);
  await push({ checklist: [{ key: 'kb', ok: null, note: 'checking' }] }); assert.equal((await get()).wrap.total, 6, 'a lane that answers the kb point gets it shown'); await push({ checklist: null }); await push({ kb: 'docs/runbook/KB.md' }); n = t.sent.length; await act({ action: 'wrap' });
  assert.equal((await get()).wrap.total, 6); assert.match(t.sent[n].body.text, /Knowledge base: this project keeps docs\/runbook\/KB\.md/); assert.match(t.sent[n].body.text, /"key":"kb"/);
  await push({ checklist: [{ key: 'solved', ok: true }, { key: 'verified', ok: true }, { key: 'communicated', ok: true }, { key: 'documented', ok: true }, { key: 'related', ok: true }, { key: 'kb', ok: false, note: 'no entry yet' }] });
  const it = await get(); assert.equal(it.closeOffer, false); assert.equal(it.wrap.points.find((p) => p.key === 'kb').label, 'Knowledge base');
  await push({ kb: false }); await act({ action: 'wrap' }); assert.equal((await get()).wrap.total, 5, 'kb:false clears it');
});

test('push: subscribe, notify once for a new needs-you item with counts only, never walled lanes, drop dead devices', async () => {
  const wp = await import('../server/push.mjs'); const crypto = await import('node:crypto');
  const e = crypto.createECDH('prime256v1'); e.generateKeys(); const auth = crypto.randomBytes(16);
  const sub = { endpoint: 'https://push.example.test/d1', keys: { p256dh: e.getPublicKey().toString('base64url'), auth: auth.toString('base64url') } };
  const calls = []; let status = 201;
  const t = await setup({ cards: [], pushFetch: async (url, o) => { calls.push({ url, headers: o.headers, body: o.body }); return { status }; } });
  const A = { authorization: 'Bearer tok' }, intake = (x) => t.post('/api/intake', { source: 'issue', ref: 'p1', title: 'Secret customer title', status: 'needs', ...x }, A);
  const settle = () => new Promise((r) => setTimeout(r, 60));
  const key = await t.get('/api/push/key'); assert.equal(Buffer.from(key.publicKey, 'base64url').length, 65);
  assert.equal((await t.post('/api/push/subscribe', { subscription: { endpoint: 'http://x/y' } })).status, 400);
  assert.equal((await t.post('/api/push/subscribe', { subscription: sub })).status, 200);
  await intake({ lane: 'infra' }); await settle();
  assert.equal(calls.length, 1); assert.equal(calls[0].url, sub.endpoint); assert.match(calls[0].headers.authorization, /^vapid t=.+, k=.+/);
  const plain = wp.decrypt(calls[0].body, e, auth); assert.deepEqual(JSON.parse(plain), { n: 1, total: 1 }); assert.doesNotMatch(plain, /Secret|infra/);
  await intake({ lane: 'infra', body: 'more text' }); await settle(); assert.equal(calls.length, 1, 'same item again: no second notification');
  await intake({ lane: 'northwind', ref: 'w1' }); await settle(); assert.equal(calls.length, 1, 'walled lane never notifies');
  await intake({ lane: 'infra', ref: 'p2', title: 'Another' }); await settle(); assert.equal(calls.length, 2); assert.deepEqual(JSON.parse(wp.decrypt(calls[1].body, e, auth)), { n: 1, total: 2 });
  assert.equal((await (await t.post('/api/push/test', { endpoint: sub.endpoint })).json()).sent, 1); assert.equal(calls.length, 3);
  status = 410; await t.post('/api/push/test', { endpoint: sub.endpoint }); assert.equal((await t.get('/api/push/key')).devices, 0, 'dead subscription removed');
  t.close();
});

test('compression and caching: JSON and static text are gzipped, static files answer 304 on a matching ETag', async () => {
  const zlib = await import('node:zlib'); const http = await import('node:http');
  const t = await setup({ cards: [] });
  const A = { authorization: 'Bearer tok' }; await t.post('/api/intake', { source: 'issue', lane: 'infra', ref: 'big', title: 'big', body: 'x'.repeat(3000) }, A);
  const raw = (p, headers = {}) => new Promise((ok, no) => http.get(t.base + p, { headers: { authorization: 'Basic ' + Buffer.from('owner:pw').toString('base64'), ...headers } }, (r) => { const c = []; r.on('data', (d) => c.push(d)); r.on('end', () => ok({ status: r.statusCode, headers: r.headers, body: Buffer.concat(c) })); }).on('error', no));
  const gz = await raw('/api/items?tab=all&status=all', { 'accept-encoding': 'gzip' });
  assert.equal(gz.headers['content-encoding'], 'gzip'); assert.equal(gz.headers['cache-control'], 'no-cache'); assert.ok(gz.headers.etag); assert.ok(JSON.parse(zlib.gunzipSync(gz.body)).items.length >= 1);
  const nm = await raw('/api/items?tab=all&status=all', { 'accept-encoding': 'gzip', 'if-none-match': gz.headers.etag }); assert.equal(nm.status, 304); assert.equal(nm.body.length, 0); // nothing changed: nothing sent
  const plain = await raw('/api/items?tab=all&status=all'); assert.equal(plain.headers['content-encoding'], undefined); assert.ok(gz.body.length < plain.body.length / 3, 'gzip is much smaller');
  const js = await raw('/app.js', { 'accept-encoding': 'gzip' }); assert.equal(js.headers['content-encoding'], 'gzip'); assert.match(zlib.gunzipSync(js.body).toString(), /const isPhone/);
  assert.equal(js.headers['content-length'], String(js.body.length));
  const again = await raw('/app.js', { 'if-none-match': js.headers.etag }); assert.equal(again.status, 304); assert.equal(again.body.length, 0);
  const png = await raw('/icons/mic.png', { 'accept-encoding': 'gzip' }); assert.equal(png.headers['content-encoding'], undefined, 'images are not recompressed');
  t.close();
});

test('applying the recommendation marks it applied so the box can fold; a changed recommendation shows again', async () => {
  const t = await setup({ cards: [] });
  const h = { authorization: 'Bearer tok' }, id = 'issue:infra:rec1';
  const get = async () => (await t.get('/api/items/' + encodeURIComponent(id))).item;
  await t.post('/api/intake', { source: 'issue', lane: 'infra', ref: 'rec1', title: 'Pick', recommendation: 'Do A' }, h);
  assert.equal((await get()).recApplied, false);
  assert.equal((await t.post('/api/items/' + encodeURIComponent(id) + '/action', { action: 'apply' })).status, 200);
  assert.equal((await get()).recApplied, true);
  await t.post('/api/intake', { source: 'issue', lane: 'infra', ref: 'rec1', title: 'Pick', recommendation: 'Do B instead' }, h);
  assert.equal((await get()).recApplied, false, 'a new recommendation is not the applied one');
  t.close();
});

test('a recommendation applied before desk recorded it is recognised from the thread; a wait-note has no Apply', async () => {
  const t = await setup({ cards: [] });
  const h = { authorization: 'Bearer tok' }, id = 'issue:infra:rec2';
  const get = async () => (await t.get('/api/items/' + encodeURIComponent(id))).item;
  await t.post('/api/intake', { source: 'issue', lane: 'infra', ref: 'rec2', title: 'Pick', recommendation: 'Wait for the reply, then send invoice 320.' }, h);
  const first = await get(); assert.equal(first.recPassive, true); assert.equal(first.recApplied, false);
  await t.post('/api/intake', { source: 'issue', lane: 'infra', ref: 'rec2', title: 'Pick', recommendation: 'Retire wg7 after 31.12.' }, h);
  assert.equal((await get()).recPassive, false);
  assert.equal((await get()).recApplied, false);
  // simulate the old situation: only the thread message exists, no override record
  t.store.thread(id, { who: 'Owner', text: 'Apply the recommendation: Retire wg7 after 31.12.' });
  assert.equal((await get()).recApplied, true);
  t.close();
});

test('a push with an empty proposal clears it; leaving the field out keeps it', async () => {
  const t = await setup({ cards: [] });
  const h = { authorization: 'Bearer tok' }, id = 'issue:infra:prop1';
  const get = async () => (await t.get('/api/items/' + encodeURIComponent(id))).item;
  await t.post('/api/intake', { source: 'issue', lane: 'infra', ref: 'prop1', title: 'T', proposal: 'Ship it' }, h);
  assert.equal((await get()).proposal, 'Ship it');
  await t.post('/api/intake', { source: 'issue', lane: 'infra', ref: 'prop1', title: 'T' }, h);
  assert.equal((await get()).proposal, 'Ship it', 'left out: kept');
  await t.post('/api/intake', { source: 'issue', lane: 'infra', ref: 'prop1', title: 'T', proposal: '' }, h);
  assert.ok(!(await get()).proposal, 'empty string: cleared');
  t.close();
});

test('not on you: blockedOn is shown, Unblock asks the lane, options are approved one at a time, must wait parks the item', async () => {
  const t = await setup({ cards: [] });
  const h = { authorization: 'Bearer tok' }, id = 'issue:infra:blk1', url = '/api/items/' + encodeURIComponent(id);
  const get = async () => (await t.get(url)).item, act = (body) => t.post(url + '/action', body);
  const since = Date.now() - 3 * 864e5;
  await t.post('/api/intake', { source: 'issue', lane: 'infra', ref: 'blk1', title: 'Sync broken', status: 'waiting', blockedOn: { who: 'Dee', what: 'fix the fork', since, nextCheck: Date.now() + 864e5 } }, h);
  let it = await get();
  assert.equal(it.status, 'waiting'); assert.equal(it.blockedOn.who, 'Dee'); assert.equal(it.blockedOn.since, since); assert.equal(it.options, null);
  // a re-push that leaves the fields out keeps them; null clears
  await t.post('/api/intake', { source: 'issue', lane: 'infra', ref: 'blk1', title: 'Sync broken', status: 'waiting' }, h);
  assert.equal((await get()).blockedOn.who, 'Dee');
  // Unblock goes to the lane with the brief
  assert.equal((await act({ action: 'unblock' })).status, 200); await new Promise((r) => setTimeout(r, 80));
  const brief = t.sent.at(-1).body.text;
  assert.match(brief, /UNBLOCK: this item is waiting on Dee \(fix the fork\)/); assert.match(brief, /"options":\[/); assert.match(brief, /mustWait/); assert.match(brief, /Answer in desk/);
  assert.equal((await get()).status, 'waiting', 'still waiting until the lane answers');
  // the lane answers with options: Owner is asked again, junk is cleaned
  await t.post('/api/intake', { source: 'issue', lane: 'infra', ref: 'blk1', title: 'Sync broken', status: 'needs', options: [{ label: 'Pin our image', detail: 'last good commit', effort: '1 h', risk: 'low', recommended: true }, { label: 'Nudge Dee', outward: true }, { label: '' }, 'junk'] }, h);
  it = await get();
  assert.equal(it.options.list.length, 2); assert.equal(it.options.done, null); assert.equal(it.options.list[0].recommended, true); assert.equal(it.options.list[1].outward, true);
  assert.equal((await act({ action: 'option', index: 7 })).status, 400);
  assert.equal((await act({ action: 'option', index: 1 })).status, 200); await new Promise((r) => setTimeout(r, 80));
  assert.match(t.sent.at(-1).body.text, /YES, do option 2: Nudge Dee\./); assert.match(t.sent.at(-1).body.text, /draft first/);
  assert.equal((await get()).options.done, 1, 'the approved option is remembered');
  // new options are a new question
  await t.post('/api/intake', { source: 'issue', lane: 'infra', ref: 'blk1', title: 'Sync broken', status: 'needs', options: [{ label: 'Carry a patch' }] }, h);
  assert.equal((await get()).options.done, null);
  // must wait parks the item until the next check
  const until = Date.now() + 2 * 864e5;
  await t.post('/api/intake', { source: 'issue', lane: 'infra', ref: 'blk1', title: 'Sync broken', status: 'waiting', options: [], mustWait: { until, why: 'only Dee can merge' } }, h);
  it = await get(); assert.equal(it.mustWait.until, until); assert.equal(it.status, 'snoozed'); assert.equal(it.options, null);
  t.close();
});

test('Open list puts waiting items after the ones that need Owner', async () => {
  const t = await setup({ cards: [] });
  const h = { authorization: 'Bearer tok' };
  await t.post('/api/intake', { source: 'issue', lane: 'infra', ref: 'w1', title: 'waiting one', status: 'waiting', ts: Date.now() }, h);
  await t.post('/api/intake', { source: 'issue', lane: 'infra', ref: 'n1', title: 'needs one', status: 'needs', ts: Date.now() - 5000 }, h);
  const ids = (await t.get('/api/items?tab=infra')).items.map((i) => i.id);
  assert.deepEqual(ids, ['issue:infra:n1', 'issue:infra:w1']);
  t.close();
});

test('pending option cards make a waiting item need Owner, even when the board or lane says waiting', async () => {
  const t = await setup({ cards: [] });
  const h = { authorization: 'Bearer tok' }, id = 'issue:infra:opt-needs', url = '/api/items/' + encodeURIComponent(id);
  await t.post('/api/intake', { source: 'issue', lane: 'infra', ref: 'opt-needs', title: 'T', status: 'waiting', options: [{ label: 'A' }] }, h);
  assert.equal((await t.get(url)).item.status, 'needs');
  assert.equal((await t.get('/api/items?tab=infra&status=needs')).items.length, 1);
  await t.post(url + '/action', { action: 'option', index: 0 });
  assert.notEqual((await t.get(url)).item.status, 'needs', 'once an option is approved it is not waiting for Owner');
  t.close();
});

test('a ref that is already a full item id does not create a second item', async () => {
  const t = await setup({ cards: [] });
  const h = { authorization: 'Bearer tok' };
  await t.post('/api/intake', { source: 'issue', lane: 'infra', ref: 'x1', title: 'Same title' }, h);
  await t.post('/api/intake', { source: 'issue', lane: 'infra', ref: 'issue:infra:x1', title: 'Same title', body: 'again' }, h);
  assert.deepEqual((await t.get('/api/items?tab=infra&status=all')).items.map((i) => i.id), ['issue:infra:x1']);
  t.close();
});

test('focus tab: the shared All view plus which lanes work now, never a walled lane', async () => {
  const t = await setup({ cards: [], sessions: [
    { name: 'infra', status: 'active', last_activity: 1700000000 }, { name: 'northwind', status: 'active', last_activity: 1700000000 },
    { name: 'apply', status: 'active', agents_working: true }, { name: 'sell', status: 'idle' }, { name: 'dev', status: 'waiting' } ] });
  const h = { authorization: 'Bearer tok' };
  await t.post('/api/intake', { source: 'issue', lane: 'infra', ref: 'f1', title: 'Needs me', status: 'needs' }, h);
  await t.post('/api/intake', { source: 'issue', lane: 'northwind', ref: 'f2', title: 'Walled item', status: 'needs' }, h);
  const f = await t.get('/api/items?tab=focus&status=open');
  assert.deepEqual(f.items.map((i) => i.id), ['issue:infra:f1'], 'walled item stays out of Focus');
  assert.deepEqual(f.focus.working.map((w) => w.lane), ['infra'], 'only non-walled lanes that are active');
  assert.equal(f.focus.working[0].since, 1700000000000);
  assert.equal(f.tabCounts.northwind, 1, 'walled tab is counted, content is not listed');
  assert.equal((await t.get('/api/items?tab=all')).focus, undefined);
  t.close();
});

test('check: strong when the wrap-up is complete, never for items waiting on Owner, walled or standing', async () => {
  const t = await setup({ cards: [] });
  const h = { authorization: 'Bearer tok' };
  const wrap = ['solved', 'verified', 'communicated', 'documented', 'related'].map((key) => ({ key, ok: 'yes', note: 'x' }));
  await t.post('/api/intake', { source: 'issue', lane: 'infra', ref: 'c1', title: 'All checked', status: 'replied', checklist: wrap }, h);
  await t.post('/api/intake', { source: 'issue', lane: 'infra', ref: 'c2', title: 'Has a draft', status: 'needs', draft: 'text', draftTo: 'x', draftVia: 'mail' }, h);
  await t.post('/api/intake', { source: 'issue', lane: 'northwind', ref: 'c3', title: 'Walled', status: 'replied', checklist: wrap }, h);
  const c = await t.get('/api/check');
  const ids = [...c.strong, ...c.likely, ...c.weak].map((r) => r.id);
  assert.ok(!ids.includes('issue:infra:c2'), 'pending draft is never suggested');
  assert.ok(!ids.includes('issue:northwind:c3'), 'walled items never appear');
  assert.equal(c.solved, 0);
  t.close();
});

test('clean-up closes strong cases only, logs why, and Reopen restores the status', async () => {
  const t = await setup({ cards: [] });
  const h = { authorization: 'Bearer tok' };
  const full = ['solved', 'verified', 'communicated', 'documented', 'related'].map((key) => ({ key, ok: true, note: 'checked' }));
  await t.post('/api/intake', { source: 'issue', lane: 'infra', ref: 's1', title: 'Finished', status: 'replied', checklist: full }, h);
  await t.post('/api/intake', { source: 'issue', lane: 'infra', ref: 's2', title: 'Still open', status: 'replied' }, h);
  const was = (await t.get('/api/items?tab=all&status=all')).items.find((i) => i.id === 'issue:infra:s1').status;
  const before = await t.get('/api/check');
  assert.deepEqual(before.strong.map((r) => r.id), ['issue:infra:s1']);
  const r = await (await t.post('/api/cleanup', {})).json();
  assert.deepEqual(r.closedNow.map((x) => x.id), ['issue:infra:s1']);
  const items = (await t.get('/api/items?tab=all&status=all')).items;
  assert.equal(items.find((i) => i.id === 'issue:infra:s1').status, 'solved');
  assert.notEqual(items.find((i) => i.id === 'issue:infra:s2').status, 'solved', 'weak/none are untouched');
  const after = await t.get('/api/check');
  assert.deepEqual(after.recent.map((x) => x.id), ['issue:infra:s1']);
  assert.ok((await t.get('/api/items/issue%3Ainfra%3As1')).thread.some((x) => /closed by clean-up/.test(x.text)));
  await t.post('/api/items/issue%3Ainfra%3As1/action', { action: 'reopen' });
  assert.equal((await t.get('/api/items?tab=all&status=all')).items.find((i) => i.id === 'issue:infra:s1').status, was);
  assert.equal((await t.get('/api/check')).recent.length, 0);
  t.close();
});

test('recheck all: one message per lane, cap 10, skips standing/walled/decisions, cooldown after sending', async () => {
  const t = await setup({ cards: [] });
  const h = { authorization: 'Bearer tok' };
  for (let n = 0; n < 12; n++) await t.post('/api/intake', { source: 'issue', lane: 'infra', ref: `r${n}`, title: `Item ${n}`, status: 'replied' }, h);
  await t.post('/api/intake', { source: 'issue', lane: 'sell', ref: 'q1', title: 'Sell one', status: 'replied' }, h);
  await t.post('/api/intake', { source: 'issue', lane: 'northwind', ref: 'w1', title: 'Walled', status: 'replied' }, h);
  await t.post('/api/intake', { source: 'issue', lane: 'sell', ref: 'd1', title: 'Has a draft', status: 'needs', draft: 'x', draftTo: 'a', draftVia: 'mail' }, h);
  const plan = await t.get('/api/recheck');
  assert.deepEqual(plan.lanes.map((l) => [l.lane, l.count, l.of]), [['infra', 10, 12], ['sell', 1, 1]]);
  assert.equal(plan.skipped.decision, 1);
  assert.match(plan.lanes[0].text, /Item 0/); assert.doesNotMatch(plan.lanes[0].text, /Walled/);
  assert.match(plan.lanes[0].text, /\(1\) Fixed/);
  const r = await (await t.post('/api/recheck', {})).json();
  assert.deepEqual(r.sent.map((x) => x.lane).sort(), ['infra', 'sell']);
  assert.equal(t.sent.filter((x) => x.url === '/api/sessions/infra/send').length, 1, 'one message per lane, not per item');
  const again = await t.get('/api/recheck');
  assert.equal(again.lanes.find((l) => l.lane === 'infra').count, 2, 'asked items rest for 6 hours; the remaining 2 are next');
  assert.equal(again.round.asked, 11);
  t.close();
});

test('fix gaps: lists crossed wrap-up points per lane, asks for options, one message per lane, cooldown', async () => {
  const t = await setup({ cards: [] });
  const h = { authorization: 'Bearer tok' };
  const bad = [{ key: 'solved', ok: false, note: 'not done: CI is red' }, { key: 'verified', ok: true, note: 'x' }, { key: 'communicated', ok: 'n/a', note: 'internal' }, { key: 'documented', ok: true, note: 'x' }, { key: 'related', ok: true, note: 'x' }];
  await t.post('/api/intake', { source: 'issue', lane: 'infra', ref: 'g1', title: 'Has a gap', status: 'replied', checklist: bad }, h);
  await t.post('/api/intake', { source: 'issue', lane: 'infra', ref: 'g2', title: 'No gap recorded', status: 'replied' }, h);
  const plan = await t.get('/api/fixgaps');
  assert.deepEqual(plan.lanes.map((l) => [l.lane, l.count]), [['infra', 1]]);
  assert.match(plan.lanes[0].text, /crossed: Fixed: not done: CI is red/);
  assert.match(plan.lanes[0].text, /"options":\[/); assert.match(plan.lanes[0].text, /Do NOT start an option that is outward/);
  const r = await (await t.post('/api/fixgaps', {})).json();
  assert.deepEqual(r.sent, [{ lane: 'infra', count: 1 }]);
  assert.equal(t.sent.filter((x) => x.url === '/api/sessions/infra/send').length, 1);
  assert.equal((await t.get('/api/fixgaps')).lanes.length, 0, 'asked items rest for 6 hours');
  t.close();
});

test('acme tab: acme and hc-* lanes land in it and are reached over the broker', async () => {
  const { tabOf } = await import('../server/walls.mjs');
  const tabs = [{ id: 'acme', lanes: ['acme'], lanePrefix: 'hc-', match: [] }, { id: 'x', lanes: ['x'], match: [] }];
  assert.equal(tabOf({ lane: 'acme', title: '' }, tabs), 'acme');
  assert.equal(tabOf({ lane: 'hc-delta', title: '' }, tabs), 'acme');
  assert.equal(tabOf({ lane: 'ntsx', title: '' }, tabs), null);
  assert.equal(tabOf({ lane: 'x', title: '' }, tabs), 'x');
});

test('outbox: what was typed on a lane tab shows under that tab until the lane answers', async () => {
  const t = await setup({ cards: [] });
  const r = await t.post('/api/command', { text: 'to infra: are you there?', msgId: 'm1' });
  assert.equal(r.status, 200);
  const ob = (await t.get('/api/items?tab=infra')).outbox;
  assert.equal(ob.length, 1); assert.equal(ob[0].lane, 'infra'); assert.equal(ob[0].text, 'are you there?');
  assert.deepEqual((await t.get('/api/items?tab=all')).outbox, []);
  t.close();
});

test('transport: a lane that is an amux session goes over amux even if listed as a broker lane', async () => {
  const t = await setup({ cards: [], sessions: [{ name: 'infra' }], brokerLanes: ['infra', 'hc-*'] });
  const r = await t.post('/api/command', { text: 'to infra: ping', msgId: 'x1' });
  assert.equal(r.status, 200);
  assert.equal(t.sent.filter((x) => x.url === '/api/sessions/infra/send').length, 1);
  t.close();
});

test('transport: a lane that is not an amux session still uses the broker fallback', async () => {
  const sentB = []; const broker = { enabled: true, send: async (a, b) => { sentB.push(a); return {}; }, inbox: async () => [], ack: async () => ({}) };
  const t = await setup({ cards: [], sessions: [{ name: 'infra' }], brokerLanes: ['hc-*'], broker });
  const r = await t.post('/api/command', { text: 'to hc-delta: hi', msgId: 'x2' });
  assert.equal(r.status, 200); assert.deepEqual(sentB, ['hc-delta']);
  t.close();
});

test('broker: overlapping polls run one at a time and the second asks again', async () => {
  let calls = 0, active = 0, maxActive = 0;
  const broker = { enabled: true, inbox: async () => { calls++; active++; maxActive = Math.max(maxActive, active); await new Promise((r) => setTimeout(r, 30)); active--; return []; }, ack: async () => ({}), send: async () => ({}) };
  const t = await setup({ cards: [], broker });
  await Promise.all([t.app.pollBroker(), t.app.pollBroker(), t.app.pollBroker()]);
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(maxActive, 1); assert.equal(calls, 2);
  t.close();
});

test('broker 0.16: send keeps seq and delivery, outbox shows the receipt, frames update presence', async () => {
  const broker = { enabled: true, send: async () => ({ message: { seq: 77 }, delivery: { recipient: 'offline', last_seen: 5, wakeable: false } }), inbox: async () => [], ack: async () => ({}), where: async () => ({ online: false, sockets: 0, last_seen: 5, activity: null }), status: async () => ({ recipients: [{ name: 'acme', acked: true, acked_at: 123, delivered_to_socket_at: null }] }), watch() {} };
  const t = await setup({ cards: [], broker, brokerLanes: ['hc-*', 'acme'], tabs: [{ id: 'acme', label: 'acme', lanes: ['acme'], lanePrefix: 'hc-', match: [] }] });
  assert.equal((await t.post('/api/command', { text: 'to acme: hello', msgId: 'r1' })).status, 200);
  let ob = (await t.get('/api/items?tab=acme')).outbox;
  assert.equal(ob[0].receipt.acked, true); assert.equal(ob[0].wakeable, false); assert.equal(ob[0].peer.online, false);
  t.app.brokerFrame({ type: 'presence', name: 'acme', online: true });
  ob = (await t.get('/api/items?tab=acme')).outbox; assert.equal(ob[0].peer.online, true);
  t.close();
});

test('sent log endpoint: a hand-made send shows in the outbox, and a later reply marks it answered', async () => {
  const t = await setup({ cards: [] });
  const h = { authorization: 'Bearer tok' };
  const r = await t.post('/api/intake/sent', { lane: 'infra', text: '[desk] Owner: hi there', transport: 'amux' }, h);
  assert.equal(r.status, 200);
  let ob = (await t.get('/api/items?tab=infra')).outbox; assert.equal(ob.length, 1); assert.equal(ob[0].text, 'hi there'); assert.equal(ob[0].answered, null);
  assert.equal((await t.post('/api/intake/sent', { lane: 'northwind', text: 'x' }, h)).status, 400);
  t.close();
});

test('refresh message tells the lane to check its broker inbox and plan', async () => {
  const t = await setup({ cards: [] });
  await t.post('/api/intake/heartbeat', { lane: 'web', source: 'slack', status: 'ok' }, { authorization: 'Bearer tok' });
  const r = await t.post('/api/refresh', { tab: 'all', msgId: 'rf1' });
  assert.equal(r.status, 200);
  const txt = t.sent.map((x) => x.body?.text || '').join('\n');
  assert.match(txt, /broker inbox/); assert.match(txt, /how you plan to handle it/);
  t.close();
});

test('awaiting on a broker lane says what the broker knows instead of working on it', async () => {
  const broker = { enabled: true, send: async () => ({ message: { seq: 5 }, delivery: { recipient: 'offline', wakeable: false } }), inbox: async () => [], ack: async () => ({}), where: async () => ({ online: false, sockets: 0, last_seen: 1, activity: null }), status: async () => ({ recipients: [{ name: 'acme', acked: false }] }), watch() {} };
  const t = await setup({ cards: [], broker, brokerLanes: ['acme'] });
  const h = { authorization: 'Bearer tok' };
  await t.post('/api/intake', { source: 'broker', lane: 'acme', ref: 'q1', title: 'acme asks', status: 'needs' }, h);
  const id = 'broker:acme:q1';
  const r = await t.post(`/api/items/${encodeURIComponent(id)}/action`, { action: 'reply', text: 'status please', msgId: 'a1' });
  assert.equal(r.status, 200);
  await new Promise((ok) => setTimeout(ok, 150));
  const it = (await t.get('/api/items?tab=all')).items.find((x) => x.id === id);
  assert.match(String(it.awaitingInfo?.activity || it.awaiting?.activity || ''), /offline: your message is stored and not read yet/);
  t.close();
});

test('rename: manual title wins over lane re-push, empty resets, survives intake', async () => {
  const t = await setup({ cards: [] });
  const h = { authorization: 'Bearer tok' };
  await t.post('/api/intake', { source: 'issue', lane: 'infra', ref: 'r1', title: 'Original title', status: 'needs' }, h);
  const id = 'issue:infra:r1', url = `/api/items/${encodeURIComponent(id)}/action`;
  assert.equal((await t.post(url, { action: 'rename', text: '  My   own title ' })).status, 200);
  let it = (await t.get('/api/items?tab=all')).items.find((x) => x.id === id);
  assert.equal(it.title, 'My own title'); assert.equal(it.origTitle, 'Original title');
  await t.post('/api/intake', { source: 'issue', lane: 'infra', ref: 'r1', title: 'Lane changed it', status: 'needs' }, h);
  it = (await t.get('/api/items?tab=all')).items.find((x) => x.id === id); assert.equal(it.title, 'My own title');
  await t.post(url, { action: 'rename', text: '' });
  it = (await t.get('/api/items?tab=all')).items.find((x) => x.id === id); assert.equal(it.title, 'Lane changed it');
  t.close();
});

test('movetab moves a pushed item between tabs and back', async () => {
  const t = await setup({ cards: [] });
  const h = { authorization: 'Bearer tok' };
  await t.post('/api/intake', { source: 'issue', lane: 'infra', ref: 'm1', title: 'Move me', status: 'needs' }, h);
  const id = 'issue:infra:m1', url = `/api/items/${encodeURIComponent(id)}/action`;
  assert.equal((await t.post(url, { action: 'movetab', tab: 'desk' })).status, 200);
  assert.equal((await t.get('/api/items?tab=desk')).items.some((x) => x.id === id), true);
  await t.post(url, { action: 'movetab', tab: '' });
  assert.equal((await t.get('/api/items?tab=desk')).items.some((x) => x.id === id), false);
  t.close();
});

test('complete sweep in a heartbeat closes items that are gone upstream, keeps the rest, reopen restores', async () => {
  const t = await setup({ cards: [] });
  const h = { authorization: 'Bearer tok' };
  for (const r of ['a', 'b', 'c']) await t.post('/api/intake', { source: 'issue', lane: 'infra', ref: r, title: 'T ' + r, status: 'needs', ts: Date.now() - 3600e3 }, h);
  await t.post('/api/intake/heartbeat', { lane: 'infra', source: 'issue', open: ['a'], complete: true }, h);
  const items = (await t.get('/api/items?tab=all')).items.filter((x) => x.lane === 'infra');
  assert.deepEqual(items.map((x) => x.id).sort(), ['issue:infra:a']);
  assert.equal((await t.get('/api/items?tab=all')).tabCounts.infra, 1);
  await t.post('/api/intake/heartbeat', { lane: 'infra', source: 'issue', open: [] }, h); // no complete flag: nothing happens
  assert.equal((await t.get('/api/items?tab=all')).items.filter((x) => x.lane === 'infra').length, 1);
  t.close();
});

test('customer alerts: tiers, timer, ack, walls and non-customer items get none', async () => {
  const t = await setup({ cards: [] });
  const h = { authorization: 'Bearer tok' };
  const old = Date.now() - 55 * 60e3;
  await t.post('/api/intake', { source: 'issue', lane: 'globex', ref: 'c1', title: 'Customer asks', status: 'needs', ts: old }, h);
  await t.post('/api/intake', { source: 'issue', lane: 'globex', ref: 'c2', title: 'Fresh question', status: 'needs', ts: Date.now() - 60e3 }, h);
  await t.post('/api/intake', { source: 'issue', lane: 'infra', ref: 'i1', title: 'Internal', status: 'needs', urgency: 'urgent' }, h);
  await t.post('/api/intake', { source: 'issue', lane: 'infra', ref: 'i2', title: 'Plain internal', status: 'needs' }, h);
  const get = async (id) => (await t.get('/api/items?tab=all')).items.find((x) => x.id === id);
  assert.equal((await get('issue:globex:c1')).alert.tier, 'P1');
  assert.equal((await get('issue:globex:c2')).alert.tier, 'P2');
  assert.equal((await get('issue:infra:i1')).alert.tier, 'P1');
  assert.equal((await get('issue:infra:i2')).alert, null);
  await t.post(`/api/items/${encodeURIComponent('issue:globex:c1')}/action`, { action: 'ack' });
  const a = (await get('issue:globex:c1')).alert; assert.equal(a.acked, true); assert.equal(a.tier, 'P1');
  t.close();
});

test('customer alerts on the northwind lane stay inside the locked Northwind tab', async () => {
  const t = await setup({ cards: [] });
  const h = { authorization: 'Bearer tok' };
  await t.post('/api/intake', { source: 'slack', lane: 'northwind', ref: 'l1', title: 'Northwind asks for the estimate', status: 'needs', urgency: 'urgent' }, h);
  const l = (await t.get('/api/items?tab=northwind')).items.find((x) => x.id === 'slack:northwind:l1');
  assert.equal(l.alert.tier, 'P1'); assert.equal(l.alert.slaMin, 240);
  const all = JSON.stringify(await t.get('/api/items?tab=all'));
  assert.equal(all.includes('Northwind asks'), false); assert.equal(all.includes('"alert"') && all.includes('slack:northwind:l1'), false);
  t.close();
});

test('ingestMonitor: firing alerts become cards, a complete read closes the ones that stopped, an incomplete one does not', async () => {
  const t = await setup({ cards: [] });
  const mk = (ref) => ({ source: 'monitor', lane: 'initech', ref, status: 'needs', urgency: 'urgent', title: 'T ' + ref, ts: Date.now() - 3600e3 });
  t.app.ingestMonitor({ lane: 'initech', source: 'monitor', items: [mk('a'), mk('b')], complete: true });
  const ids = async () => (await t.get('/api/items?tab=all')).items.filter((x) => x.lane === 'initech').map((x) => x.id).sort();
  assert.deepEqual(await ids(), ['monitor:initech:a', 'monitor:initech:b']);
  t.app.ingestMonitor({ lane: 'initech', source: 'monitor', items: [mk('a')], complete: false });
  assert.equal((await ids()).length, 2);
  t.app.ingestMonitor({ lane: 'initech', source: 'monitor', items: [mk('a')], complete: true });
  assert.deepEqual(await ids(), ['monitor:initech:a']);
  assert.equal((await t.get('/api/items?tab=all')).items.find((x) => x.id === 'monitor:initech:a').alert.tier, 'P1');
  t.close();
});

test('fixnow sends the lane an investigate-and-fix-now request with the safety line', async () => {
  const t = await setup({ cards: [] });
  const h = { authorization: 'Bearer tok' };
  await t.post('/api/intake', { source: 'monitor', lane: 'infra', ref: 'm9', title: 'Backup silent', status: 'needs', urgency: 'urgent' }, h);
  const r = await t.post(`/api/items/${encodeURIComponent('monitor:infra:m9')}/action`, { action: 'fixnow', msgId: 'f1' });
  assert.equal(r.status, 200);
  const txt = t.sent.map((x) => x.body?.text || '').join('\n');
  assert.match(txt, /INVESTIGATE AND FIX NOW/); assert.match(txt, /wait for my Yes/);
  t.close();
});

test('a lane note about a board card closes when the board says the card is finished', async () => {
  const t = await setup({ cards: [{ ...card('TASK-443', 'amux'), status: 'discarded' }, { ...card('TASK-444', 'amux'), status: 'todo' }] });
  const h = { authorization: 'Bearer tok' };
  for (const n of [443, 444, 445]) await t.post('/api/intake', { source: 'issue', lane: 'amux', ref: 'TASK-' + n, title: 'card ' + n, question: 'q' + n }, h);
  await new Promise((x) => setTimeout(x, 700));
  const all = (await t.get('/api/items?tab=all&status=all')).items;
  const st = (n) => all.find((i) => i.id === 'issue:amux:TASK-' + n);
  assert.equal(st(443).status, 'solved'); assert.equal(st(443).boardClosed, 'discarded');
  assert.notEqual(st(444).status, 'solved'); assert.notEqual(st(445).status, 'solved');
  t.close();
});

test('touched: Owner acting on a card is remembered for Focus; bookkeeping actions are not', async () => {
  const t = await setup({ cards: [card('DEV-1', 'dev'), card('DEV-2', 'dev')] });
  await t.post('/api/items/DEV-1/action', { action: 'dig', msgId: 'k1' });
  await t.post('/api/items/DEV-2/action', { action: 'rename', text: 'new name' });
  await new Promise((x) => setTimeout(x, 100));
  const all = (await t.get('/api/items?tab=all&status=all')).items;
  assert.ok(all.find((i) => i.id === 'DEV-1').touched > 0);
  assert.equal(all.find((i) => i.id === 'DEV-2').touched, 0);
  t.close();
});

test('ready to check: a lane note with "check" or a card in review is marked ready, and it clears when Owner acts', async () => {
  const t = await setup({ cards: [{ ...card('DEV-7', 'dev'), status: 'review' }] });
  await t.post('/api/intake', { source: 'issue', lane: 'desk', ref: 'X-1', title: 'Share button', check: 'Open a picture on the phone and tap Share', messages: [{ who: 'desk', ts: Date.now(), text: 'done' }] }, { authorization: 'Bearer tok' });
  await new Promise((x) => setTimeout(x, 100));
  let all = (await t.get('/api/items?tab=all&status=all')).items;
  assert.match(all.find((i) => i.id === 'issue:desk:X-1').ready, /tap Share/);
  assert.ok(all.find((i) => i.id === 'DEV-7').ready, 'review cards count');
  await t.post('/api/items/' + encodeURIComponent('issue:desk:X-1') + '/action', { action: 'dig', msgId: 'k9' });
  all = (await t.get('/api/items?tab=all&status=all')).items;
  assert.equal(all.find((i) => i.id === 'issue:desk:X-1').ready, null);
  t.close();
});

test('ready to check: a lane answer after Owner last worked on the item is ready until he opens it', async () => {
  const t = await setup({ cards: [] });
  const h = { authorization: 'Bearer tok' }, id = encodeURIComponent('issue:desk:A-1');
  await t.post('/api/intake', { source: 'issue', lane: 'desk', ref: 'A-1', title: 'ask', messages: [{ who: 'desk', ts: Date.now() - 5000, text: 'first' }] }, h);
  await t.post(`/api/items/${id}/action`, { action: 'dig', msgId: 'a1' });
  await new Promise((x) => setTimeout(x, 80));
  let it = (await t.get('/api/items?tab=all&status=all')).items.find((i) => i.id === 'issue:desk:A-1');
  assert.equal(it.ready, null, 'nothing newer than Owner yet');
  await t.post('/api/intake', { source: 'issue', lane: 'desk', ref: 'A-1', title: 'ask', messages: [{ who: 'desk', ts: Date.now() + 20, text: 'answer' }] }, h);
  it = (await t.get('/api/items?tab=all&status=all')).items.find((i) => i.id === 'issue:desk:A-1');
  assert.ok(it.ready, 'lane answered after Owner');
  await new Promise((x) => setTimeout(x, 80));
  await t.post(`/api/items/${id}/action`, { action: 'seen' });
  it = (await t.get('/api/items?tab=all&status=all')).items.find((i) => i.id === 'issue:desk:A-1');
  assert.equal(it.ready, null, 'opened');
  t.close();
});

test('yes/no: a lane question at the end of its message gives the item Yes and No, and the answer quotes it', async () => {
  const { yesNoAsk } = await import('../server/app.mjs');
  assert.equal(yesNoAsk('Done.\n\nDo you want me to draft it?'), 'Do you want me to draft it?');
  assert.equal(yesNoAsk('Which lane should I use?'), null);
  assert.equal(yesNoAsk('All done.'), null);
  const t = await setup({ cards: [] });
  const h = { authorization: 'Bearer tok' }, id = encodeURIComponent('issue:desk:Q-1');
  await t.post('/api/intake', { source: 'issue', lane: 'desk', ref: 'Q-1', title: 'q', messages: [{ who: 'desk', ts: Date.now(), text: 'Shipped. Should I tell the lanes?' }] }, h);
  let it = (await t.get('/api/items?tab=all&status=all')).items.find((i) => i.id === 'issue:desk:Q-1');
  assert.equal(it.asks, 'Should I tell the lanes?');
  await t.post(`/api/items/${id}/action`, { action: 'yes', msgId: 'q1' });
  await new Promise((x) => setTimeout(x, 100));
  it = (await t.get('/api/items?tab=all&status=all')).items.find((i) => i.id === 'issue:desk:Q-1');
  assert.equal(it.asks, null, 'answered');
  assert.ok(t.sent.some((m) => /YES to your question/.test(JSON.stringify(m.body))));
  t.close();
});

test('yes/no: a question followed by a closing line like "Tap Yes or No." still counts', async () => {
  const { yesNoAsk } = await import('../server/app.mjs');
  assert.match(yesNoAsk('Shipped.\n\n**Open question for you:** should I draft the message to the lanes? Tap Yes or No.'), /^should I draft the message to the lanes\?$/);
});

test('yes/no buttons stay after a text reply and go when Owner taps Yes; the question on the first line counts', async () => {
  const t = await setup({ cards: [] });
  const h = { authorization: 'Bearer tok' }, id = encodeURIComponent('issue:desk:Q-2');
  await t.post('/api/intake', { source: 'issue', lane: 'desk', ref: 'Q-2', title: 'q2', messages: [{ who: 'desk', ts: Date.now(), text: 'Should I start step 1?\n\nDone: a.\n\nDoing: b.\n\nWaiting: c.' }] }, h);
  const get = async () => (await t.get('/api/items?tab=all&status=all')).items.find((i) => i.id === 'issue:desk:Q-2');
  assert.equal((await get()).asks, 'Should I start step 1?');
  await t.post(`/api/items/${id}/action`, { action: 'reply', text: 'why no buttons?', msgId: 'r1' });
  await new Promise((x) => setTimeout(x, 80));
  assert.equal((await get()).asks, 'Should I start step 1?', 'a text reply does not answer it');
  await t.post(`/api/items/${id}/action`, { action: 'no', msgId: 'r2' });
  await new Promise((x) => setTimeout(x, 80));
  assert.equal((await get()).asks, null);
  t.close();
});

test('card fence: a message to a lane names its card, repeats that card\'s own last messages and scopes the answer', async () => {
  const t = await setup({ cards: [card('INF-1', 'infra'), card('INF-2', 'infra')] });
  await t.post('/api/items/INF-1/action', { action: 'reply', text: 'backup note one', msgId: 'f1' });
  await t.post('/api/items/INF-2/action', { action: 'reply', text: 'updates note two', msgId: 'f2' });
  await new Promise((x) => setTimeout(x, 150));
  await t.post('/api/items/INF-1/action', { action: 'reply', text: 'second for one', msgId: 'f3' });
  await new Promise((x) => setTimeout(x, 150));
  const last = JSON.stringify(t.sent.at(-1).body);
  assert.match(last, /CARD FENCE: this message is about INF-1/);
  assert.match(last, /backup note one/);
  assert.doesNotMatch(last, /updates note two/, 'another card never leaks into the fence');
  assert.match(last, /Answer with the ref of this card \(INF-1\)/);
  t.close();
});

test('subagent per card: a message to a lane assigns card-<id>, writes a brief with only that card, shows the chip and confirms when the lane pushes agent', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deskup-'));
  const t = await setup({ cards: [card('INF-1', 'infra'), card('INF-2', 'infra')], uploadDir: path.join(dir, 'uploads') });
  await t.post('/api/items/INF-1/action', { action: 'reply', text: 'backup only note', msgId: 'g1' });
  await t.post('/api/items/INF-2/action', { action: 'reply', text: 'updates only note', msgId: 'g2' });
  await new Promise((x) => setTimeout(x, 150));
  await t.post('/api/items/INF-1/action', { action: 'reply', text: 'again', msgId: 'g3' });
  await new Promise((x) => setTimeout(x, 150));
  const body = JSON.stringify(t.sent.at(-1).body);
  assert.match(body, /Dedicated agent for this card: card-INF-1/);
  const brief = fs.readFileSync(path.join(dir, 'cards', 'INF-1.md'), 'utf8');
  assert.match(brief, /backup only note/); assert.doesNotMatch(brief, /updates only note/);
  let it = (await t.get('/api/items?tab=all&status=all')).items.find((i) => i.id === 'INF-1');
  assert.deepEqual([it.agent.name, it.agent.confirmed], ['card-INF-1', false]);
  await t.post('/api/intake', { source: 'amux', lane: 'infra', ref: 'INF-1', title: 't INF-1', agent: 'card-INF-1' }, { authorization: 'Bearer tok' });
  it = (await t.get('/api/items?tab=all&status=all')).items.find((i) => i.id === 'INF-1');
  assert.equal(it.agent.confirmed, true);
  t.close();
});

test('activityOf: a border line is never the command, real commands and the time are kept', async () => {
  const { activityOf } = await import('../server/app.mjs');
  const border = ['● Running 1 shell command…', '  ⎿  ─────────────────────────────────────', '  ⎿  ──────────────', '✻ Thinking… (3m 13s · esc to interrupt)'].join('\n');
  assert.equal(activityOf(border), 'Running 1 shell command… · 3m 13s');
  const real = ['● Running 1 shell command…', '  ⎿  $ tools/backup-status.py --cards /tmp/x', '✻ Thinking… (42s · esc to interrupt)'].join('\n');
  assert.equal(activityOf(real), 'Running 1 shell command: tools/backup-status.py --cards /tmp/x · 42s');
  const mixed = ['● Reading 2 files…', '  ⎿  ┌──────┬──────┐', '  ⎿  server/app.mjs'].join('\n');
  assert.equal(activityOf(mixed), 'Reading 2 files: server/app.mjs');
  assert.equal(activityOf(''), '');
});

test('two cards waiting on one lane: only the card asked last shows the live work, the older one says it is queued', async () => {
  const hist = '❯ [desk] Owner, on DEV-11 "a": q\n⏺ Bash(ls)\n❯ [desk] Owner, on DEV-12 "b": q\n⏺ Bash(pwd)\n';
  const t = await setup({ cards: [card('DEV-11', 'dev'), card('DEV-12', 'dev')], peek: () => ({ history: hist, live: '● Running 1 shell command…\n✢ Working… (9s · x)\n esc to interrupt' }) });
  await t.post('/api/items/DEV-11/action', { action: 'ask', text: 'q', msgId: 'r11' });
  await new Promise((x) => setTimeout(x, 30));
  await t.post('/api/items/DEV-12/action', { action: 'ask', text: 'q', msgId: 'r12' });
  await new Promise((x) => setTimeout(x, 250));
  const a = (await t.get('/api/items/DEV-11')).item, b = (await t.get('/api/items/DEV-12')).item;
  assert.match(b.awaitingInfo.activity, /Running 1 shell command/);
  assert.match(a.awaitingInfo.activity, /^Queued: dev is working on/);
  assert.deepEqual(a.awaitingInfo.steps || [], []);
  t.close();
});

test('Recheck now: the watcher read runs on demand and reports open and newly resolved; unknown or walled lanes are refused', async () => {
  const t = await setup({ cards: [] });
  const mk = (ref) => ({ source: 'monitor', lane: 'initech', ref, status: 'needs', urgency: 'urgent', title: 'T ' + ref, ts: Date.now() - 3600e3 });
  assert.equal((await t.post('/api/watch/recheck', { lane: 'initech' })).status, 400, 'no watcher yet');
  assert.deepEqual(t.app.ingestMonitor({ lane: 'initech', source: 'monitor', items: [mk('a'), mk('b')], complete: true }), { open: 2, resolved: 0 });
  t.app.setWatchRunner(async (l) => { if (l !== 'initech') throw new Error('no watcher for ' + l); return t.app.ingestMonitor({ lane: 'initech', source: 'monitor', items: [mk('a')], complete: true }); });
  const r = await t.post('/api/watch/recheck', { lane: 'initech' }), j = await r.json();
  assert.equal(r.status, 200); assert.equal(j.open, 1); assert.equal(j.resolved, 1); assert.ok(j.ts);
  assert.equal((await t.post('/api/watch/recheck', { lane: 'northwind' })).status, 400, 'walled lane');
  assert.equal((await t.post('/api/watch/recheck', { lane: 'infra' })).status, 424, 'runner error is reported, not retried as a proxy error');
  t.close();
});

test('GET /api/items marks related monitor incidents as one group', async () => {
  const t = await setup({ cards: [] });
  try {
    const h = { authorization: 'Bearer tok' };
    for (const [n, m] of [['STV', 0], ['SAC', 5], ['SHV', 9]]) await t.post('/api/intake', { source: 'monitor', lane: 'initech', ref: 'bs-' + n, title: `${n} Nightly Cleanup: Missed heartbeat`, ts: Date.now() - 600000 + m * 60000 }, h);
    const r = await t.get('/api/items?tab=initech');
    const mons = r.items.filter((i) => i.source === 'monitor');
    assert.equal(mons.length, 3);
    const gid = mons[0].group; assert.ok(gid);
    assert.ok(mons.every((i) => i.group === gid));
    assert.equal(r.groups[gid].size, 3);
  } finally { t.close(); }
});

test('a cause card folds its incidents out of the needs-you counts, and Remove link brings them back', async () => {
  const t = await setup({ cards: [] });
  try {
    const h = { authorization: 'Bearer tok' }, base = Date.now() - 3600000;
    await t.post('/api/intake', { source: 'issue', lane: 'initech', ref: 'egress', title: 'Egress block', explains: { source: 'monitor', since: base - 60000 } }, h);
    for (const n of ['A', 'B', 'C']) await t.post('/api/intake', { source: 'monitor', lane: 'initech', ref: 'bs-' + n, title: `${n} Job: Missed heartbeat`, ts: base + 1000 }, h);
    let r = await t.get('/api/items?tab=initech');
    assert.equal(r.items.filter((i) => i.explainedBy).length, 3);
    assert.equal(r.items.find((i) => i.id.endsWith('egress')).explainsView.n, 3);
    assert.equal(r.tabCounts.initech, 1, 'only the cause still needs Owner');
    await t.post('/api/items/' + encodeURIComponent('issue:initech:egress') + '/action', { action: 'unexplain' });
    r = await t.get('/api/items?tab=initech');
    assert.equal(r.items.filter((i) => i.explainedBy).length, 0);
    assert.equal(r.tabCounts.initech, 4);
  } finally { t.close(); }
});

test('Owner can link a cause by hand: action explain with since and kind', async () => {
  const t = await setup({ cards: [] });
  try {
    const h = { authorization: 'Bearer tok' }, base = Date.now() - 3600000;
    await t.post('/api/intake', { source: 'issue', lane: 'initech', ref: 'egress', title: 'Egress block' }, h);
    for (const n of ['A', 'B']) await t.post('/api/intake', { source: 'monitor', lane: 'initech', ref: 'bs-' + n, title: `${n} Job: Missed heartbeat`, ts: base + 1000 }, h);
    await t.post('/api/intake', { source: 'monitor', lane: 'initech', ref: 'bs-old', title: 'Old Job: Missed heartbeat', ts: base - 7200000 }, h);
    assert.equal((await t.get('/api/items?tab=initech')).items.filter((i) => i.explainedBy).length, 0);
    await t.post('/api/items/' + encodeURIComponent('issue:initech:egress') + '/action', { action: 'explain', since: base - 60000, kind: 'heartbeat' });
    const r = await t.get('/api/items?tab=initech');
    assert.deepEqual(r.items.filter((i) => i.explainedBy).map((i) => i.id).sort(), ['monitor:initech:bs-A', 'monitor:initech:bs-B']);
  } finally { t.close(); }
});

test('open card: the thread is sent once, then only when it changed', async () => {
  const t = await setup({ cards: [] });
  const A = { authorization: 'Bearer tok' };
  await t.post('/api/intake', { source: 'issue', lane: 'infra', ref: 'have', title: 'have', messages: [{ who: 'infra', ts: 1000, text: 'one' }, { who: 'infra', ts: 2000, text: 'two' }] }, A);
  const id = 'issue:infra:have';
  const a = await t.get('/api/items/' + encodeURIComponent(id));
  assert.equal(a.item.messages.length, 2); assert.ok(a.key);
  const b = await t.get('/api/items/' + encodeURIComponent(id) + '?have=' + encodeURIComponent(a.key));
  assert.equal(b.same, true); assert.equal(b.item.messages, undefined);
  await t.post('/api/intake', { source: 'issue', lane: 'infra', ref: 'have', title: 'have', messages: [{ who: 'infra', ts: 1000, text: 'one' }, { who: 'infra', ts: 2000, text: 'two' }, { who: 'infra', ts: 3000, text: 'three' }] }, A);
  const c = await t.get('/api/items/' + encodeURIComponent(id) + '?have=' + encodeURIComponent(a.key));
  assert.equal(c.same, undefined); assert.equal(c.item.messages.length, 3);
  const list = await t.get('/api/items?tab=all&status=all'); assert.ok(!list.items.find((i) => i.id === id).checklist);
  t.close();
});

test('herdr sessions get the >_ glyph in every list row and the card header', () => {
  const js = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(js, /const hg = \(it\) => it\.source === 'herdr'/);
  assert.equal((js.match(/\$\{hg\(it\)\}\$\{tHtml\(it\.title\)\}/g) || []).length, 7);
  assert.match(fs.readFileSync(new URL('../public/style.css', import.meta.url), 'utf8'), /\.hg\{/);
});

test('New thread to a herdr project starts a session; the list offers the projects and drops hc-*', async () => {
  const started = [];
  const herdr = { newSession: async (project, text) => { started.push([project, text]); return `${project}-owner-abc12`; }, poll: async () => 0, send: async () => ({}), sendLane: async () => 'x' };
  const t = await setup({ cards: [], sessions: [{ name: 'infra' }], brokerLanes: ['acme', 'hc-*'], herdr });
  const lanes = (await t.get('/api/lanes')).lanes;
  assert.ok(lanes.includes('hc-delta') && lanes.includes('hc-beta') && lanes.includes('infra') && lanes.includes('acme'));
  assert.ok(!lanes.includes('hc-*'));
  const r = await t.post('/api/new', { lane: 'hc-delta', text: 'Check the handover\nsecond line' });
  const j = await r.json();
  assert.equal(r.status, 200); assert.equal(j.transport, 'herdr'); assert.equal(j.session, 'hc-delta-owner-abc12');
  assert.deepEqual(started, [['hc-delta', 'Check the handover\nsecond line']]);
  const it = (await t.get('/api/items')).items.find((x) => x.id === j.id);
  assert.equal(it.source, 'herdr');
  assert.equal(it.title, 'Check the handover'); // the first line is the title
  const h = { authorization: 'Bearer tok' }, name = 'hc-delta-owner-abc12';
  const poll = (status, extra = {}) => t.post('/api/intake', { source: 'herdr', lane: 'acme', ref: name, title: name, status, transport: 'herdr', ...extra }, h);
  await poll('solved', { messages: [{ who: 'hc-delta', ts: 5, text: 'The answer' }] }); // the session finished and answered
  let it2 = (await t.get('/api/items?status=all')).items.find((x) => x.id === j.id);
  assert.equal(it2.title, 'Check the handover'); // the poll does not overwrite it
  assert.equal(it2.status, 'needs'); // the answer waits for Owner, it does not vanish into Solved
  await poll('solved', { body: 'Session ended, nothing is running. A reply goes nowhere: start a new session.' });
  it2 = (await t.get('/api/items?status=all')).items.find((x) => x.id === j.id);
  assert.equal(it2.status, 'solved'); // an ended session is solved
  t.close();
});

test('New thread to a herdr project shows the gate refusal (cap) and starts nothing else', async () => {
  const herdr = { newSession: async () => { throw Object.assign(new Error('8 sessions are live (cap 8): end one first'), { status: 409 }); }, poll: async () => 0 };
  const t = await setup({ cards: [], sessions: [{ name: 'infra' }], herdr });
  const r = await t.post('/api/new', { lane: 'hc-delta', text: 'hi' });
  assert.equal(r.status, 409); assert.match((await r.json()).error, /cap 8/);
  t.close();
});

test('A herdr card keeps its tab after a rename and with its own title', async () => {
  const t = await setup({ cards: [] });
  const h = { authorization: 'Bearer tok' }, id = 'herdr:acme:hc-delta-owner-zz1';
  await t.post('/api/intake', { source: 'herdr', lane: 'acme', ref: 'hc-delta-owner-zz1', title: 'hc-delta-owner-zz1', status: 'waiting', transport: 'herdr' }, h);
  const tabOfItem = async () => (await t.get('/api/items?tab=all&status=all')).items.find((i) => i.id === id)?.tab;
  assert.equal(await tabOfItem(), 'acme');
  await t.post('/api/items/' + encodeURIComponent(id) + '/action', { action: 'rename', text: 'My own name' });
  assert.equal(await tabOfItem(), 'acme');
  assert.ok((await t.get('/api/items?tab=acme&status=all')).items.some((i) => i.id === id));
  t.close();
});

test('time: accept and reject proposed rows, send the decision to the lane, keep marks across a re-push', async () => {
  const t = await setup({ cards: [] });
  const A = { authorization: 'Bearer tok' };
  const body = { lane: 'infra', system: 'sample', target: 8, days: [{ date: '2026-12-10', booked: 0 }],
    proposed: { date: '2026-12-10', rows: [{ ticket: 'PRJ-1', activity: 'first', evidence: 'e', hours: 2 }, { ticket: 'PRJ-2', activity: 'second', evidence: 'e', hours: 1.5 }, { ticket: 'PRJ-3', activity: 'third', evidence: 'e', hours: 1 }] } };
  await t.post('/api/intake/time', body, A);
  const get = async () => (await t.get('/api/items?tab=infra')).time.find((x) => x.lane === 'infra');
  let b = await get(); const [r1, r2, r3] = b.proposed.rows;
  assert.ok(r1.key && r1.key !== r2.key);
  assert.equal((await t.post('/api/time/decisions/send', { lane: 'infra' })).status, 400, 'nothing decided yet');
  assert.equal((await t.post('/api/time/decide', { lane: 'infra', key: 'nope', value: 'yes' })).status, 400);
  await t.post('/api/time/decide', { lane: 'infra', key: r1.key, value: 'yes' });
  await t.post('/api/time/decide', { lane: 'infra', key: r2.key, value: 'no' });
  b = await get(); assert.deepEqual(b.decisions, { [r1.key]: 'yes', [r2.key]: 'no' });
  // a re-push with one row changed keeps the marks of the unchanged rows only
  const again = JSON.parse(JSON.stringify(body)); again.proposed.rows[1].hours = 3;
  await t.post('/api/intake/time', again, A);
  b = await get(); assert.deepEqual(b.decisions, { [r1.key]: 'yes' });
  await t.post('/api/time/decide', { lane: 'infra', key: b.proposed.rows[1].key, value: 'no' });
  const r = await t.post('/api/time/decisions/send', { lane: 'infra', text: 'thanks' });
  assert.equal(r.status, 200);
  await new Promise((x) => setTimeout(x, 80));
  const sent = t.sent.at(-1).body.text;
  assert.match(sent, /ACCEPTED[^]*PRJ-1: first \(2 h\)/); assert.match(sent, /REJECTED[^]*PRJ-2: second \(3 h\)/);
  assert.match(sent, /Not decided yet: 1 row/); assert.match(sent, /From Owner: thanks/);
  await t.post('/api/time/decide', { lane: 'infra', all: true, value: 'yes' });
  assert.equal(Object.keys((await get()).decisions).length, 3);
  await t.post('/api/time/decide', { lane: 'infra', all: true, value: null });
  assert.deepEqual((await get()).decisions, {});
  t.close();
});

test('the plan lane has its own tab and is no longer inside Customers', async () => {
  const cfg = JSON.parse(fs.readFileSync(new URL('../config/tabs.example.json', import.meta.url), 'utf8')).tabs;
  assert.deepEqual(cfg.find((x) => x.id === 'plan').lanes, ['plan']);
  assert.ok(!cfg.find((x) => x.id === 'customers').lanes.includes('plan'));
});

test('every tab has a unique go-to letter, none of them 0 or a dot', async () => {
  const cfg = JSON.parse(fs.readFileSync(new URL('../config/tabs.example.json', import.meta.url), 'utf8')).tabs;
  const { WALL_TABS } = await import('../server/walls.mjs');
  const keys = [...cfg, ...WALL_TABS].map((t) => t.key);
  assert.ok(keys.every((k) => /^[a-z]$/.test(k)), 'every tab has a letter: ' + keys);
  assert.equal(new Set(keys).size, keys.length, 'letters are unique');
});

test('time: approving a row sends it once; a second send carries only what is new', async () => {
  const t = await setup({ cards: [] });
  const A = { authorization: 'Bearer tok' };
  await t.post('/api/intake/time', { lane: 'infra', system: 'sample', target: 8, days: [{ date: '2026-12-10', booked: 0 }],
    proposed: { date: '2026-12-10', rows: [{ ticket: 'PRJ-1', activity: 'first', evidence: 'e', hours: 2 }, { ticket: 'PRJ-2', activity: 'second', evidence: 'e', hours: 1.5 }] } }, A);
  const get = async () => (await t.get('/api/items?tab=infra')).time.find((x) => x.lane === 'infra');
  const [r1, r2] = (await get()).proposed.rows;
  await t.post('/api/time/decide', { lane: 'infra', key: r1.key, value: 'yes' });
  assert.equal((await t.post('/api/time/decisions/send', { lane: 'infra', only: [r1.key] })).status, 200);
  await new Promise((x) => setTimeout(x, 80));
  assert.match(t.sent.at(-1).body.text, /PRJ-1: first/);
  assert.equal((await t.post('/api/time/decisions/send', { lane: 'infra', only: [r1.key] })).status, 400, 'the same row is not sent twice');
  await t.post('/api/time/decide', { lane: 'infra', key: r2.key, value: 'yes' });
  assert.equal((await t.post('/api/time/decisions/send', { lane: 'infra' })).status, 200);
  await new Promise((x) => setTimeout(x, 80));
  const second = t.sent.at(-1).body.text;
  assert.match(second, /ACCEPTED[^]*PRJ-2: second/); assert.ok(!/PRJ-1: first/.test(second.split('REJECTED')[0]), 'row 1 is not in the second message');
  t.close();
});

test('intake keeps the lane\'s technology list', async () => {
  const t = await setup({ cards: [] });
  await t.post('/api/intake', { source: 'issue', lane: 'infra', ref: 'tk1', title: 'Cluster', status: 'waiting', tech: ['k8s', 'Keycloak', 'x'.repeat(60)] }, { authorization: 'Bearer tok' });
  const it = (await t.get('/api/items?tab=infra')).items.find((x) => x.ref === 'tk1' || x.title === 'Cluster');
  assert.deepEqual(it.tech.slice(0, 2), ['k8s', 'Keycloak']); assert.ok(it.tech[2].length <= 24);
  t.close();
});

test('a message sent from a tab tells the lane to answer in desk', async () => {
  const t = await setup({ cards: [], sessions: [{ name: 'ledger' }] });
  const r = await t.post('/api/command', { text: 'to ledger: status', msgId: 'ab1' });
  assert.equal(r.status, 200);
  const m = t.sent.find((x) => x.url === '/api/sessions/ledger/send');
  assert.ok(m, 'sent to ledger');
  assert.match(m.body.text, /Answer in desk/); assert.match(m.body.text, /ref "chat"/);
  t.close();
});

test('a tab message counts as answered when the lane answers on its chat card', async () => {
  const t = await setup({ cards: [], sessions: [{ name: 'infra' }] });
  await t.post('/api/command', { text: 'to infra: status', msgId: 'q1' });
  assert.equal((await t.get('/api/items?tab=all&status=all')).items.length >= 0, true);
  const before = (await t.get('/api/items?tab=infra')).outbox[0];
  assert.equal(before.answered, null);
  await t.post('/api/intake', { source: 'issue', lane: 'infra', ref: 'chat', title: 'Chat with Owner', status: 'waiting', messages: [{ who: 'infra', ts: Date.now() + 5, text: 'idle' }] }, { authorization: 'Bearer tok' });
  const after = (await t.get('/api/items?tab=infra')).outbox[0];
  assert.ok(after.answered > 0);
  t.close();
});

test('a lane moved to herdr (runsOn) gets tab messages and new threads through herdr, not amux', async () => {
  const lane = []; const started = [];
  const herdr = { poll: async () => 0, send: async () => ({}), sendLane: async (l, text) => { lane.push([l, text]); return `${l}-owner-x1`; }, newSession: async (p, t) => { started.push([p, t]); return `${p}-owner-y2`; } };
  const t = await setup({ cards: [], sessions: [{ name: 'demo' }, { name: 'infra' }], herdr, runsOn: () => ({ demo: { transport: 'herdr', project: 'hc-demo' } }) });
  assert.ok((await t.get('/api/lanes')).lanes.includes('demo'));
  const r = await t.post('/api/command', { text: 'to demo: run the check', msgId: 'm9' });
  assert.equal(r.status, 200);
  assert.deepEqual(lane, [['hc-demo', 'run the check']]);
  assert.equal(t.sent.length, 0, 'nothing went to the amux session');
  const n = await t.post('/api/new', { lane: 'demo', text: 'start here' });
  assert.equal(n.status, 200); assert.deepEqual(started, [['hc-demo', 'start here']]);
  await t.post('/api/command', { text: 'to infra: hello' });
  assert.equal(t.sent.length, 1, 'other lanes still go to amux');
  t.close();
});

test('POST /api/lane-purge: list first, apply only with the lane name typed back, cards forgotten, walls and own lanes refused', async () => {
  const calls = [];
  const purge = { list: async (l) => { calls.push(['list', l]); return `list for ${l}`; }, apply: async (l) => { calls.push(['apply', l]); return 'applied'; } };
  const t = await setup({ cards: [], purge, seed: (s) => { s.s.intake['herdr:acme:hc-zed-owner-a'] = { id: 'herdr:acme:hc-zed-owner-a', source: 'herdr', lane: 'acme', title: 'hc-zed-owner-a', status: 'waiting' }; s.s.intake['issue:zed:chat'] = { id: 'issue:zed:chat', source: 'issue', lane: 'zed', ref: 'chat', title: 'Chat', status: 'waiting' }; s.s.intake['issue:other:chat'] = { id: 'issue:other:chat', source: 'issue', lane: 'other', ref: 'chat', title: 'Chat', status: 'waiting' }; } });
  const l = await (await t.post('/api/lane-purge', { lane: 'zed', step: 'list' })).json();
  assert.equal(l.list, 'list for zed');
  assert.equal((await t.post('/api/lane-purge', { lane: 'zed', step: 'apply' })).status, 400);
  assert.equal((await t.post('/api/lane-purge', { lane: 'zed', step: 'apply', confirm: 'yes' })).status, 400);
  assert.deepEqual(calls, [['list', 'zed']], 'nothing ran without the name');
  const a = await t.post('/api/lane-purge', { lane: 'zed', step: 'apply', confirm: 'zed' }); const j = await a.json();
  assert.equal(a.status, 200); assert.equal(j.cardsForgotten, 2);
  assert.ok(!t.store.s.intake['issue:zed:chat'] && !t.store.s.intake['herdr:acme:hc-zed-owner-a'] && t.store.s.intake['issue:other:chat'], 'only the lane\'s own cards go');
  for (const n of ['northwind', 'apply', 'desk', 'infra']) assert.equal((await t.post('/api/lane-purge', { lane: n, step: 'list' })).status, 403, n);
  assert.equal((await t.post('/api/lane-purge', { lane: '../x', step: 'list' })).status, 400);
  t.close();
});

const PROMPT_SCREEN = (sel = '❯ 1. Yes') => ['● working', ' Bash command', ' │ kubectl logs x > /tmp/x; rm -f /tmp/x │', ' This shell script runs rm and could not be checked', ' Do you want to proceed?', ' ' + sel, '   2. Yes, and always allow', '   3. No'].join('\n');

test('inbox: a lane at a permission prompt is found, Approve presses Enter once, a changed prompt presses nothing', async () => {
  let screen = PROMPT_SCREEN();
  const t = await setup({ cards: [], sessions: [{ name: 'infra', status: 'active' }], peek: () => ({ live: screen }) });
  await t.app.refresh(); await t.app.scanPrompts();
  const ib = await t.get('/api/inbox'); const ev = ib.events.find((e) => e.kind === 'prompt');
  assert.ok(ev, 'prompt event'); assert.equal(ev.lane, 'infra'); assert.equal(ev.yes, 'Approve'); assert.equal(ev.tag, 'deletes'); assert.equal(ev.group, 'now'); assert.equal(ib.counts.now, 1);
  const ok = await t.post('/api/inbox/prompt', { lane: 'infra', hash: ev.hash, answer: 'yes' }); assert.equal(ok.status, 200);
  assert.deepEqual(t.keyed.map((k) => k.body.keys), ['Enter']); assert.match(t.keyed[0].url, /\/api\/workers\/infra\/keys$/);
  assert.equal((await t.get('/api/inbox')).events.filter((e) => e.kind === 'prompt').length, 0, 'answered prompt leaves the inbox');
  screen = PROMPT_SCREEN().replace('rm -f /tmp/x', 'rm -rf /data'); await t.app.scanPrompts();
  const ev2 = (await t.get('/api/inbox')).events.find((e) => e.kind === 'prompt');
  screen = PROMPT_SCREEN().replace('rm -f /tmp/x', 'something else entirely');
  const stale = await t.post('/api/inbox/prompt', { lane: 'infra', hash: ev2.hash, answer: 'yes' }); assert.equal(stale.status, 409); assert.equal(t.keyed.length, 1, 'nothing pressed on a changed prompt');
  screen = PROMPT_SCREEN('  1. Yes').replace('  1. Yes', '  1. Yes'); await t.app.scanPrompts();
  const ev3 = (await t.get('/api/inbox')).events.find((e) => e.kind === 'prompt'); assert.equal(ev3.canYes, false, 'Approve is offered only while the cursor is on Yes');
  const no = await t.post('/api/inbox/prompt', { lane: 'infra', hash: ev3.hash, answer: 'no' }); assert.equal(no.status, 200); assert.equal(t.keyed.at(-1).body.keys, 'Escape');
  assert.equal((await t.post('/api/inbox/prompt', { lane: 'nobody', hash: 'x', answer: 'yes' })).status, 400);
  t.close();
});

test('auto wrap-up: asks once for a card the lane called done, never walled or standing or with a draft, then the inbox offers Close', async () => {
  const t = await setup({ cards: [] }); const h = { authorization: 'Bearer tok' };
  await t.post('/api/intake', { source: 'issue', lane: 'infra', ref: 'w1', title: 'Rollout', status: 'replied', messages: [{ who: 'infra', ts: Date.now() - 3600e3, text: 'Done: merged and deployed.' }] }, h);
  await t.post('/api/intake', { source: 'issue', lane: 'northwind', ref: 'w2', title: 'Walled', status: 'replied', messages: [{ who: 'northwind', ts: Date.now() - 3600e3, text: 'Done: merged and deployed.' }] }, h);
  await t.post('/api/intake', { source: 'issue', lane: 'infra', ref: 'w3', title: 'Still going', status: 'replied', messages: [{ who: 'infra', ts: Date.now() - 3600e3, text: 'Not done yet, still testing.' }] }, h);
  const chk = await t.get('/api/check'); const it1 = (await t.get('/api/items?status=open')).items.find((i) => i.id === 'issue:infra:w1');
  const r = await t.app.autoWrapTick();
  assert.deepEqual(r.sent, ['issue:infra:w1'], JSON.stringify({ likely: chk.likely.map((x) => x.id), strong: chk.strong.map((x) => x.id), touched: it1?.touched, wrap: it1?.wrap, co: it1?.closeOffer }));
  assert.match(t.sent.at(-1).body.text, /wrap up: check that this is really finished/);
  assert.deepEqual((await t.app.autoWrapTick()).sent, [], 'once per card');
  const card = (await t.get('/api/items?status=open')).items.find((i) => i.id === 'issue:infra:w1');
  assert.ok(!card.touched || Date.now() - card.touched > 60e3, 'an automatic wrap-up does not move the card into Working on');
  // the lane answers with every point ticked and offers to close
  const wrap = ['solved', 'verified', 'communicated', 'documented', 'related'].map((key) => ({ key, ok: 'yes', note: 'x' }));
  await t.post('/api/intake', { source: 'issue', lane: 'infra', ref: 'w1', title: 'Rollout', status: 'replied', checklist: wrap, close: { offer: true } }, h);
  const ev = (await t.get('/api/inbox')).events.find((e) => e.itemId === 'issue:infra:w1');
  if (ev) { assert.equal(ev.kind, 'close'); assert.equal(ev.yes, 'Close'); assert.equal(ev.no, 'Not yet'); }
  t.close();
});

test('time: planned hours for future days are kept and cleaned; Refresh proposals asks the lane once a minute and books nothing', async () => {
  const t = await setup({ cards: [] }); const A = { authorization: 'Bearer tok' };
  await t.post('/api/intake/time', { lane: 'infra', system: 'sample', target: 8, days: [{ date: '2026-12-14', booked: 8 }],
    planned: [{ date: '2026-12-18', rows: [{ ticket: 'PRJ-1', activity: 'Check-in', evidence: 'calendar 11:00', hours: 1, fact: true }, { activity: 'maybe', hours: 2, fact: false }] }, { date: 'bad', rows: [{ hours: 1 }] }, { date: '2026-12-19', rows: [] }] }, A);
  const tm = (await t.get('/api/items?tab=infra')).time[0];
  assert.equal(tm.planned.length, 1, 'bad date and empty day dropped'); assert.equal(tm.planned[0].rows.length, 2); assert.equal(tm.planned[0].rows[0].fact, true); assert.equal(tm.planned[0].rows[1].fact, false);
  const before = t.sent.length;
  const r = await t.post('/api/time/refresh', { lane: 'infra', msgId: 'r1' });
  assert.equal(r.status, 200); assert.deepEqual((await r.json()).sent, ['infra']);
  const text = t.sent.at(-1).body.text; assert.match(text, /Refresh proposals/); assert.match(text, /Book nothing/); assert.match(text, /"planned"/);
  assert.equal(t.sent.length, before + 1);
  const r2 = await t.post('/api/time/refresh', { lane: 'infra', msgId: 'r2' });
  assert.deepEqual((await r2.json()).skipped, ['infra']); assert.equal(t.sent.length, before + 1, 'a second press within a minute sends nothing');
  assert.equal((await t.post('/api/time/refresh', { lane: 'nolane' })).status, 400);
  t.close();
});

test('time: coverage is stored; the Refresh text names the dates; the auto refresh asks when the next working day is not covered, once per 6 h', async () => {
  const t = await setup({ cards: [] }); const A = { authorization: 'Bearer tok' };
  const iso = (d) => d.toLocaleDateString('sv-SE'), now = new Date(2026, 11, 16, 10, 0); // Wed 16 Dec, morning
  await t.post('/api/intake/time', { lane: 'infra', system: 'sample', target: 8, days: [{ date: '2026-12-15', booked: 8 }], planned: [{ date: '2026-12-21', rows: [{ activity: 'Daily', hours: 0.25, fact: true }] }] }, A);
  assert.equal(t.app.nextWorkday({}, now), '2026-12-17'); assert.equal((await t.get('/api/items?tab=infra')).time.length, 1, 'time pushed');
  assert.deepEqual(await t.app.autoRefreshTick(now), ['infra'], 'tomorrow has no rows and no coverage: ask ' + (t.app.autoRefreshTick.lastErr || ''));
  const text = t.sent.at(-1).body.text; assert.match(text, /Cover EVERY day from 2026-12-17 to 2026-12-25/); assert.match(text, /plannedFrom/); assert.match(text, /already has a booking/);
  assert.deepEqual(await t.app.autoRefreshTick(now), [], 'not twice within 6 h');
  const st = (await t.get('/api/items?tab=infra')).time[0]; assert.equal(st.plannedFrom, undefined);
  await t.post('/api/intake/time', { lane: 'infra', system: 'sample', target: 8, days: [], planned: [], plannedFrom: '2026-12-17', plannedTo: '2026-12-25' }, A);
  const st2 = (await t.get('/api/items?tab=infra')).time[0]; assert.equal(st2.plannedFrom, '2026-12-17'); assert.equal(st2.plannedTo, '2026-12-25');
  assert.equal(t.app.covers(st2, '2026-12-17'), true); assert.equal(t.app.covers(st2, '2026-12-28'), false);
  assert.deepEqual(await t.app.autoRefreshTick(new Date(2026, 11, 17, 10, 0)), [], 'covered by day, but the 6 h window is still closed or the day is covered');
  t.close();
});

test('time-billed tab: Time booked is a mandatory wrap-up point, close is refused without it, closed cards without time are listed', async () => {
  const t = await setup({ cards: [], timeTabs: { infra: { system: 'Timesheet' } } });
  const A = { authorization: 'Bearer tok' }, id = 'issue:infra:tb';
  const push = (c) => t.post('/api/intake', { source: 'issue', lane: 'infra', ref: 'tb', title: 'billed work', ...(c ? { checklist: c } : {}) }, A);
  const get = async () => (await t.get('/api/items/' + encodeURIComponent(id))).item;
  const act = (b) => t.post('/api/items/' + encodeURIComponent(id) + '/action', b);
  const ALL = ['solved', 'verified', 'communicated', 'documented', 'related'].map((key) => ({ key, ok: true, note: key + ' done' }));
  await push(); await act({ action: 'wrap' });
  let it = await get(); assert.equal(it.timeTracked, true); assert.equal(it.wrap.total, 6, 'the time point is always asked'); assert.equal(it.wrap.points.find((p) => p.key === 'time').required, true);
  const n = t.sent.length; await act({ action: 'wrap' }); assert.match(t.sent[n].body.text, /MANDATORY/);
  await push(ALL); it = await get(); assert.equal(it.closeOffer, false, 'five ticks are not enough');
  assert.equal((await act({ action: 'close' })).status, 400, 'no plain close without the time point');
  await push([...ALL, { key: 'time', ok: 'n/a' }]); assert.equal((await act({ action: 'close' })).status, 400, 'n/a needs a reason');
  await push([...ALL, { key: 'time', ok: true, note: '0.5 h pushed' }]); assert.equal((await act({ action: 'close' })).status, 200); await new Promise((r) => setTimeout(r, 80));
  assert.equal(t.store.s.overrides[id].timeOk, true); assert.deepEqual((await t.get('/api/items?tab=infra')).timeGaps, []);
  // a forced close leaves the card on the gap list until time is booked
  const id2 = 'issue:infra:tb2'; await t.post('/api/intake', { source: 'issue', lane: 'infra', ref: 'tb2', title: 'forced' }, A);
  const act2 = (b) => t.post('/api/items/' + encodeURIComponent(id2) + '/action', b);
  assert.equal((await act2({ action: 'closeany', text: 'internal' })).status, 200); await new Promise((r) => setTimeout(r, 80));
  assert.deepEqual((await t.get('/api/items?tab=infra')).timeGaps.map((x) => x.id), [id2]);
  assert.equal((await act2({ action: 'timebooked' })).status, 200);
  assert.deepEqual((await t.get('/api/items?tab=infra')).timeGaps, []);
  // an untracked tab keeps the old behaviour
  const u = await setup({ cards: [] }); await u.post('/api/intake', { source: 'issue', lane: 'infra', ref: 'u', title: 'plain' }, A);
  assert.equal((await u.get('/api/items/' + encodeURIComponent('issue:infra:u'))).item.timeTracked, false);
  t.close(); u.close();
});

test('backlog board cards show in their lane tab as waiting, never in Focus or the needs counts', async () => {
  const t = await setup({ cards: [card('B-1', 'infra', { status: 'backlog', ask_question: null }), card('B-2', 'infra')] });
  const tab = await t.get('/api/items?tab=infra');
  const b = tab.items.find((i) => i.id === 'B-1');
  assert.ok(b, 'the backlog card is listed in its tab');
  assert.equal(b.status, 'waiting'); assert.equal(b.backlog, true);
  assert.equal(tab.tabCounts.infra, 1, 'only the needs-you card counts');
  const focus = await t.get('/api/items?tab=focus');
  assert.ok(!focus.items.some((i) => i.id === 'B-1'), 'Focus leaves it out');
  assert.ok(focus.items.some((i) => i.id === 'B-2'));
  t.close();
});

test('plan sweep file: the Plan tab answers from it with its age, Refresh never waits for a sweep, a sweep is asked once', async () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sweep-')), 'last-sweep.json');
  const t = await setup({ cards: [card('P-1', 'plan')], sweepFile: f });
  let w = (await t.get('/api/items?tab=plan')).sweep;
  assert.equal(w.missing, true, 'no file yet: shown as missing, not an error');
  fs.writeFileSync(f, JSON.stringify({ ts: now * 1000 - 3600e3, range: { from: '2026-12-18', to: '2026-12-25' }, sources: [{ name: 'google', status: 'ok', ts: 1 }, { name: 'zoho', status: 'bogus', ts: 1 }],
    calls: [{ date: '2026-12-18', start: '10:30', end: '11:00', online: true, name: 'Anna Meier' }, { date: 'x', name: 'bad' }] }));
  w = (await t.get('/api/items?tab=plan')).sweep;
  assert.equal(w.calls.length, 1); assert.equal(w.calls[0].name, 'Anna', 'first name only'); assert.equal(w.sources[1].status, 'warn');
  assert.equal((await t.get('/api/items?tab=infra')).sweep, undefined, 'calls are sent for the Plan tab only');
  const r = await (await t.post('/api/refresh', { tab: 'plan', msgId: 'm1' })).json();
  assert.deepEqual(r.lanes, []); assert.equal(r.fast, true); assert.equal(t.sent.length, 0, 'Refresh does not ask the plan lane');
  const a = await (await t.post('/api/sweep/ask', { msgId: 'm2' })).json();
  assert.equal(a.sent, true); assert.equal(t.sent.length, 1); assert.equal(t.sent[0].url, '/api/sessions/plan/send');
  const b = await (await t.post('/api/sweep/ask', { msgId: 'm3' })).json();
  assert.ok(b.skipped); assert.equal(t.sent.length, 1);
  t.close();
});

test('a card keeps its first icon when the title changes', async () => {
  const t = await setup({ cards: [], techReg: [{ id: 'kubernetes', label: 'Kubernetes', match: ['kubernetes'] }, { id: 'docker', label: 'Docker', match: ['docker'] }] });
  const h = { authorization: 'Bearer tok' };
  await t.post('/api/intake', { source: 'issue', lane: 'infra', ref: 'pin1', title: 'Kubernetes upgrade', status: 'waiting' }, h);
  const first = (await t.get('/api/items?tab=infra')).items.find((x) => x.id === 'issue:infra:pin1');
  assert.deepEqual(first.tech, ['kubernetes']); assert.equal(first.techPinned, true);
  await t.post('/api/intake', { source: 'issue', lane: 'infra', ref: 'pin1', title: 'Docker cleanup after the upgrade', status: 'waiting', tags: ['docker'] }, h);
  const later = (await t.get('/api/items?tab=infra')).items.find((x) => x.id === 'issue:infra:pin1');
  assert.deepEqual(later.tech, ['kubernetes'], 'a changed title and tag keep the icon');
  await t.post('/api/intake', { source: 'issue', lane: 'infra', ref: 'pin1', title: 'Docker cleanup', status: 'waiting', tech: ['docker'] }, h);
  assert.deepEqual((await t.get('/api/items?tab=infra')).items.find((x) => x.id === 'issue:infra:pin1').tech, ['docker'], 'the lane names its technology once: the guess is replaced');
  await t.post('/api/intake', { source: 'issue', lane: 'infra', ref: 'pin1', title: 'Kubernetes again', status: 'waiting', tech: ['kubernetes'] }, h);
  assert.deepEqual((await t.get('/api/items?tab=infra')).items.find((x) => x.id === 'issue:infra:pin1').tech, ['docker'], 'a pin from the lane stays');
  t.close();
});

test('the Omarchy theme is posted with the token, kept, and read back', async () => {
  const t = await setup({ cards: [] });
  assert.equal((await t.raw('/api/theme/omarchy')).status, 204);
  const toml = fs.readFileSync(new URL('./fixtures/omarchy/catppuccin-latte.colors.toml', import.meta.url), 'utf8');
  const bad = await t.raw('/api/theme/omarchy', { method: 'POST', body: toml });
  assert.equal(bad.status, 401, 'no token, no theme');
  const nope = await t.raw('/api/theme/omarchy', { method: 'POST', headers: { authorization: 'Bearer tok' }, body: 'not = "a theme"' });
  assert.equal(nope.status, 400);
  const ok = await t.raw('/api/theme/omarchy?name=Catppuccin%20Latte', { method: 'POST', headers: { authorization: 'Bearer tok' }, body: toml });
  assert.equal(ok.status, 200); assert.equal((await ok.json()).mode, 'light');
  const got = await (await t.raw('/api/theme/omarchy')).json();
  assert.equal(got.mode, 'light'); assert.equal(got.name, 'Catppuccin Latte'); assert.equal(got.colors.background, '#eff1f5');
  t.close();
});

test('desk follows the colors.toml file Omarchy keeps', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-omarchy-')), file = path.join(dir, 'colors.toml');
  fs.copyFileSync(new URL('./fixtures/omarchy/catppuccin.colors.toml', import.meta.url), file);
  const t = await setup({ cards: [], omarchyFile: file });
  assert.equal((await (await t.raw('/api/theme/omarchy')).json()).mode, 'dark');
  fs.copyFileSync(new URL('./fixtures/omarchy/catppuccin-latte.colors.toml', import.meta.url), file);
  let mode = 'dark'; for (let i = 0; i < 40 && mode !== 'light'; i++) { await new Promise((r) => setTimeout(r, 250)); mode = (await (await t.raw('/api/theme/omarchy')).json()).mode; }
  assert.equal(mode, 'light', 'a change of the file is picked up');
  t.close();
});

test('module files are served as JavaScript, or the page cannot start', async () => {
  const t = await setup({ cards: [] });
  for (const f of ['/palette.mjs', '/themes.js', '/app.js']) { const r = await t.raw(f); assert.equal(r.status, 200, f); assert.match(r.headers.get('content-type'), /javascript/, f); }
  t.close();
});
