import test from 'node:test';
import assert from 'node:assert/strict';
import { mapState, question, isTaskName, createRelay } from '../tools/hc-relay.mjs';

const live = (state, extra = {}) => ({ name: 'hc-a-b-c', state: 'live', status: { state }, ...extra });

test('relay: working, done and a real question map to the task-session states', () => {
  assert.deepEqual(mapState(live('working')), { state: 'running' });
  assert.deepEqual(mapState(live('done')), { state: 'done' });
  const m = mapState(live('blocked'), 'Ask · Format\n │ Should it be plain text or JSON?\n 1. Plain text\n 2. JSON\n enter to select · esc to cancel');
  assert.equal(m.state, 'awaiting_human'); assert.match(m.blocker, /plain text or JSON/); assert.doesNotMatch(m.blocker, /enter to select/);
});

test('relay: the folder trust prompt is not a question for Owner', () => {
  const m = mapState(live('blocked'), 'Quick safety check: Is this a project you created or one you trust? ❯ No, exit  Yes, I trust this folder');
  assert.equal(m.trustPrompt, true); assert.equal(m.state, 'running');
});

test('relay: a finished terminal is done on exit 0 and failed otherwise', () => {
  assert.equal(mapState({ state: 'finished', exit_code: 0 }).state, 'done');
  assert.deepEqual(mapState({ state: 'finished', exit_code: 2 }), { state: 'failed', blocker: 'exit 2' });
});

test('relay: done then closed with a hangup stays done; the question starts at the menu title', () => {
  assert.deepEqual(mapState({ state: 'finished', exit_code: 129, status: { state: 'done' } }), { state: 'done' });
  assert.equal(question('long brief text here\nAsk · Case\n Upper or lower?\n 1. upper'), 'Ask · Case / Upper or lower? / 1. upper');
});

test('relay: only <lane>-<ref>-<slug> names of acme or northwind are task sessions', () => {
  assert.ok(isTaskName('hc-delta-task-21-contact-form')); assert.ok(isTaskName('hc-test-task-0-hello'));
  assert.ok(!isTaskName('h1')); assert.ok(!isTaskName('lt1')); assert.ok(!isTaskName('foo-bar-baz'));
});

test('relay: emits only on change, answers the trust prompt only with --trust', async () => {
  const sent = []; let terms = [live('working')]; let screen = '';
  const call = async (m, p) => { sent.push([m, p]); return m === 'terminal.list' ? { terminals: terms } : m === 'terminal.read' ? { text: screen } : {}; };
  const out = []; const seen = new Map();
  const tick = createRelay({ call, emit: (e) => out.push(e), seen });
  await tick(); await tick(); assert.equal(out.length, 1); assert.deepEqual(out[0].patch, { state: 'running' });
  terms = [live('blocked')]; screen = 'Is this a project you created or one you trust?';
  await tick(); assert.match(out.at(-1).note, /waiting/); assert.ok(!sent.some(([m]) => m === 'terminal.keys'));
  const tick2 = createRelay({ call, emit: (e) => out.push(e), trust: true, seen: new Map() });
  await tick2(); assert.ok(sent.some(([m, p]) => m === 'terminal.keys' && p.keys.join() === 'down,enter')); assert.match(out.at(-1).note, /answered/);
  terms = [live('blocked')]; screen = 'Ask\n Which colour?\n 1. red';
  await tick(); assert.equal(out.at(-1).patch.state, 'awaiting_human');
});

test('relay: a session seen done and then closed with exit 129 is not reported failed', async () => {
  let terms = [live('done')]; const out = [];
  const tick = createRelay({ call: async (m) => (m === 'terminal.list' ? { terminals: terms } : { text: '' }), emit: (e) => out.push(e), seen: new Map() });
  await tick(); terms = [{ name: 'hc-a-b-c', state: 'finished', exit_code: 129 }]; await tick();
  assert.equal(out.length, 1); assert.equal(out[0].patch.state, 'done');
});
