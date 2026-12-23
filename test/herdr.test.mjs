import test from 'node:test';
import assert from 'node:assert/strict';
import { createHerdr, HERDR_PROJECTS } from '../server/herdr.mjs';

const mk = (terms, screen = '') => { const calls = [], up = [];
  const h = createHerdr({ host: 'h', key: 'k', upsert: (b) => up.push(b), connect: () => ({ call: async (m, p) => { calls.push([m, p]); return m === 'terminal.list' ? { terminals: terms } : { text: screen }; }, close() {} }) });
  return { h, calls, up }; };

test('herdr feed: acme task sessions become items on the acme lane with a status', async () => {
  const { h, up, calls } = mk([
    { name: 'hc-a-b-c', state: 'live', status: { state: 'working' } },
    { name: 'hc-d-e-f', state: 'live', status: { state: 'blocked' } },
    { name: 'hc-g-h-i', state: 'live', status: { state: 'done' } },
    { name: 'h1', state: 'live', status: { state: 'working' } },
    { name: 'northwind-x-y-z', state: 'live', status: { state: 'working' } },
  ], 'Ask · Case / Upper or lower? / 1. Lower / 2. Upper');
  assert.equal(await h.poll(), 3);
  assert.deepEqual(up.map((u) => [u.ref, u.status, u.lane, u.source]), [['hc-a-b-c', 'waiting', 'acme', 'herdr'], ['hc-d-e-f', 'needs', 'acme', 'herdr'], ['hc-g-h-i', 'solved', 'acme', 'herdr']]);
  assert.match(up[1].body, /Upper or lower/);
  assert.equal(calls.filter(([m]) => m === 'terminal.read').length, 1); // only the blocked one is read
});

test('herdr answers: text goes to terminal.send, keys to terminal.keys, other names are refused', async () => {
  const { h, calls } = mk([]);
  await h.send('hc-a-b-c', 'lower case'); assert.deepEqual(calls.at(-1), ['terminal.send', { terminal: 'hc-a-b-c', text: 'lower case' }]);
  await h.send('hc-a-b-c', '', ['down', 'enter']); assert.deepEqual(calls.at(-1), ['terminal.keys', { terminal: 'hc-a-b-c', keys: ['down', 'enter'] }]);
  await assert.rejects(() => h.send('h1', 'x'), /not a task session/);
});

test('herdr feed: a closed terminal with exit 129 is solved, other exit codes need Owner', async () => {
  const { h, up } = mk([{ name: 'hc-a-b-c', state: 'finished', exit_code: 129 }, { name: 'hc-d-e-f', state: 'finished', exit_code: 1 }]);
  await h.poll(); assert.deepEqual(up.map((u) => u.status), ['solved', 'needs']);
});

import { lastAnswer } from '../server/herdr.mjs';

test('lastAnswer: the text after the last ● up to the status line', () => {
  const scr = '❯ hello\n\n● first\n\n❯ again\n\n● pong\n  second line\n\n✻ Cooked for 1s\n\n────\n❯ ';
  assert.equal(lastAnswer(scr), 'pong\n  second line'); assert.equal(lastAnswer('no marker'), '');
  assert.ok(lastAnswer('● ' + 'x'.repeat(3000)).length <= 1500);
});

test('tab message: goes to the newest live session of the project, refuses when none is live', async () => {
  const { h, calls } = mk([{ name: 'hc-delta-a-1', state: 'live' }, { name: 'hc-delta-a-2', state: 'live' }, { name: 'hc-beta-a-1', state: 'live' }]);
  assert.equal(await h.sendLane('hc-delta', 'hi'), 'hc-delta-a-2'); assert.deepEqual(calls.at(-1), ['terminal.send', { terminal: 'hc-delta-a-2', text: 'hi' }]);
  const e = mk([{ name: 'hc-delta-a-1', state: 'finished' }]);
  await assert.rejects(() => e.h.sendLane('hc-delta', 'hi'), /no live herdr session for hc-delta/);
  await assert.rejects(() => h.sendLane('northwind', 'x'), /not a herdr project lane/);
});

test('answer comes back: after a desk message, the next idle poll adds the last answer once', async () => {
  let t = 1000, screen = '● old\n✻ x', st = 'done'; const up = [];
  const h = createHerdr({ host: 'h', key: 'k', now: () => t, upsert: (b) => up.push(b), connect: () => ({ call: async (m) => (m === 'terminal.list' ? { terminals: [{ name: 'hc-delta-a-1', state: 'live', status: { state: st } }] } : { text: screen }), close() {} }) });
  await h.send('hc-delta-a-1', 'ping'); t += 1000;
  await h.poll(); assert.equal(up.at(-1).messages, undefined); // too early
  t += 6000; screen = '❯ ping\n● pong\n✻ done'; st = 'working'; await h.poll(); assert.equal(up.at(-1).messages, undefined); // still working
  st = 'done'; await h.poll(); assert.equal(up.at(-1).messages[0].text, 'pong'); assert.equal(up.at(-1).messages[0].who, 'hc-delta');
  await h.poll(); assert.equal(up.at(-1).messages, undefined); // only once
});

test('herdr ended session: the card says it ended, a reply is refused, a live one still works', async () => {
  const { h, up, calls } = mk([{ name: 'hc-a-b-c', state: 'finished', exit_code: 129 }, { name: 'hc-d-e-f', state: 'live', status: { state: 'done' } }]);
  await h.poll();
  assert.match(up.find((u) => u.ref === 'hc-a-b-c').body, /ended, nothing is running/i);
  assert.equal(up.find((u) => u.ref === 'hc-d-e-f').body, null);
  await assert.rejects(() => h.send('hc-a-b-c', 'hello'), (e) => e.status === 409 && /has ended/.test(e.message));
  assert.ok(!calls.some(([m, p]) => m === 'terminal.send' && p.terminal === 'hc-a-b-c'));
  await h.send('hc-d-e-f', 'hello'); assert.deepEqual(calls.at(-1), ['terminal.send', { terminal: 'hc-d-e-f', text: 'hello' }]);
});

test('herdr newSession: calls the gate once, only for herdr projects, returns the session name', async () => {
  const calls = [];
  const h = createHerdr({ host: 'h', key: 'k', upsert: () => {}, connect: () => ({ call: async (m, p) => { calls.push([m, p]); return { name: 'hc-delta-owner-q1' }; } }) });
  assert.equal(await h.newSession('hc-delta', 'do it'), 'hc-delta-owner-q1');
  assert.deepEqual(calls[0], ['desk.newSession', { project: 'hc-delta', text: 'do it' }]);
  await assert.rejects(() => h.newSession('northwind', 'x'), /not a herdr project/);
  assert.equal(calls.length, 1); assert.ok(HERDR_PROJECTS.includes('hc-epsilon') && !HERDR_PROJECTS.includes('acme'));
});

test('herdr newSession: the first answer of the new session comes back once it is idle', async () => {
  let n = 1000; const up = [];
  const calls = [];
  const h = createHerdr({ host: 'h', key: 'k', now: () => n, upsert: (b) => up.push(b), connect: () => ({ call: async (m, p) => { calls.push(m); if (m === 'desk.newSession') return { name: 'hc-delta-owner-q2' }; if (m === 'terminal.list') return { terminals: [{ name: 'hc-delta-owner-q2', state: 'live', status: { state: 'done' } }] }; return { text: '● pong6\n\n✻ Worked\n❯ ' }; } }) });
  await h.newSession('hc-delta', 'say pong6');
  n += 6000; await h.poll();
  const msg = up.find((u) => u.messages)?.messages[0];
  assert.equal(msg.text, 'pong6');
});

test('herdr endLane: /exit first, ctrl-c for a stuck one, an error if it stays live', async () => {
  let live = [{ name: 'hc-zed-owner-a', state: 'live' }, { name: 'hc-zedx-owner-b', state: 'live' }]; const calls = [];
  const h = createHerdr({ host: 'h', key: 'k', upsert: () => {}, connect: () => ({ call: async (m, p) => { calls.push([m, p]); if (m === 'terminal.list') return { terminals: live }; if (m === 'terminal.interrupt') live = live.filter((t) => t.name !== p.terminal); return {}; } }) });
  const r = await h.endLane('zed', { wait: async () => {}, tries: 3 });
  assert.deepEqual(r.ended, ['hc-zed-owner-a']);
  assert.deepEqual(calls.filter(([m]) => m === 'terminal.send').map(([, p]) => p), [{ terminal: 'hc-zed-owner-a', text: '/exit' }]);
  assert.equal(calls.filter(([m]) => m === 'terminal.interrupt').length, 2);
  live = [{ name: 'hc-zed-owner-a', state: 'live' }];
  const stuck = createHerdr({ host: 'h', key: 'k', upsert: () => {}, connect: () => ({ call: async (m) => (m === 'terminal.list' ? { terminals: live } : {}) }) });
  await assert.rejects(() => stuck.endLane('zed', { wait: async () => {}, tries: 2 }), /still live/);
  await assert.rejects(() => stuck.endLane('../x'), /lowercase/);
});

test('herdr endLane: a session blocked at a prompt refuses text and is ended with ctrl-c at once', async () => {
  let live = [{ name: 'hc-zed-owner-a', state: 'live' }]; const calls = [];
  const h = createHerdr({ host: 'h', key: 'k', upsert: () => {}, connect: () => ({ call: async (m, p) => { calls.push(m); if (m === 'terminal.send') throw new Error('t2n is blocked (permission)'); if (m === 'terminal.list') return { terminals: live }; if (m === 'terminal.interrupt') live = []; return {}; } }) });
  assert.deepEqual((await h.endLane('zed', { wait: async () => {}, tries: 2 })).ended, ['hc-zed-owner-a']);
  assert.equal(calls.filter((m) => m === 'terminal.interrupt').length, 2);
});
