import test from 'node:test';
import assert from 'node:assert/strict';
import { buildInbox, promptLabel, riskTag, itemEvent, DAY } from '../server/inbox.mjs';

const now = Date.UTC(2026, 11, 15, 12);
const it = (id, lane, o = {}) => ({ id, lane, title: 'T ' + id, status: 'needs', ts: now - 3600e3, wall: null, ...o });

test('button words: Approve for a permission prompt, Proceed when it asks to continue, Go for a draft or plan', () => {
  assert.equal(promptLabel('Do you want to proceed?'), 'Approve'); assert.equal(promptLabel('Shall I continue with the migration?'), 'Proceed');
  assert.equal(itemEvent(it('a', 'x', { draft: 'hi' })).yes, 'Go'); assert.equal(itemEvent(it('a', 'x', { asks: 'Ship it?' })).yes, 'Proceed'); assert.equal(itemEvent(it('a', 'x', { proposal: 'Build it' })).yes, 'Go');
  assert.equal(itemEvent(it('a', 'x', { status: 'solved', draft: 'hi' })), null); assert.equal(itemEvent(it('a', 'x', { draftDone: { h: 1 }, status: 'waiting' })), null);
});

test('risk tag only for deletes and outward sends', () => {
  assert.equal(riskTag('kubectl logs x > /tmp/x; rm -f /tmp/x'), 'deletes'); assert.equal(riskTag('git push origin main'), 'sends'); assert.equal(riskTag('kubectl get pods'), null);
});

test('ranking: frozen lane first, active lane waiting on Owner next, then old ones as Missed, then the rest', () => {
  const items = [
    it('old', 'a', { ts: now - 3 * DAY, asks: 'Ok?' }), it('fresh', 'b', { asks: 'Fine?' }), it('active', 'c', { draft: 'x' }), it('marked', 'd', { asks: 'Q?' }),
    it('unb', 'e', { asks: 'Q?', unblocks: 'the release' }),
  ];
  const r = buildInbox({ items, prompts: new Map([['z', { ask: 'Do you want to proceed?', cmd: 'rm x', hash: 'h', since: now - 1000, sel1: true }]]), activeLanes: new Set(['c']), overrides: { marked: { blocking: true } }, now });
    assert.equal(r.events[0].id, 'prompt:z'); const g = (id) => r.events.find((e) => e.id === id).group;
  assert.deepEqual([g('item:active'), g('item:marked'), g('item:unb'), g('item:old'), g('item:fresh')], ['now', 'now', 'other', 'missed', 'other'], 'a lane writing "unblocks" alone does not make it urgent: most cards say it');
  assert.equal(r.events.find((e) => e.id === 'item:unb').unblocks, 'the release'); assert.deepEqual(r.events.slice(0, 3).map((e) => e.id), ['prompt:z', 'item:active', 'item:marked']);
  assert.deepEqual(r.counts, { now: 3, missed: 1, total: 6 });
});

test('dismissed rows stay out until the card has news; standing threads never show', () => {
  const items = [it('a', 'x', { asks: 'Q?', ts: now - 1000 }), it('s', 'x', { asks: 'Q?', standing: true })];
  assert.equal(buildInbox({ items, overrides: { a: { dismissed: now } }, now }).events.length, 0);
  assert.equal(buildInbox({ items: [{ ...items[0], ts: now + 5 }], overrides: { a: { dismissed: now } }, now }).events.length, 1);
});

test('walls: the shared view only counts Northwind and Apply events; their own tab shows them in full', () => {
  const items = [it('l', 'northwind', { wall: 'northwind', asks: 'Secret question?' }), it('j', 'apply', { wall: 'jobsearch', draft: 'x' }), it('p', 'infra', { asks: 'Open?' })];
  const prompts = new Map([['northwind', { ask: 'Do you want to proceed?', cmd: 'secret command', hash: 'h', since: now, sel1: true }]]);
  const wl = (l) => ({ northwind: 'northwind', apply: 'jobsearch' })[l] || null;
  const all = buildInbox({ items, prompts, now, wallOfLane: wl });
  assert.deepEqual(all.events.map((e) => e.id), ['item:p']); assert.deepEqual(all.walled, { northwind: 2, jobsearch: 1 });
  assert.ok(!JSON.stringify(all).includes('Secret question') && !JSON.stringify(all).includes('secret command'), 'no walled text in the shared view');
  const northwind = buildInbox({ items, prompts, now, view: 'northwind', wallOfLane: wl }); assert.deepEqual(northwind.events.map((e) => e.id).sort(), ['item:l', 'prompt:northwind']);
});

test('a plain needs-you card of a busy lane is not Unblocks now by itself', () => {
  const items = [it('plain', 'busy', {}), it('ask', 'busy', { asks: 'Q?' }), it('recent', 'idle', { touched: now - 600e3 }), it('urgent', 'idle', { urgency: 'urgent' })];
  const r = buildInbox({ items, activeLanes: new Set(['busy']), now }); const g = (id) => r.events.find((e) => e.id === id).group;
  assert.deepEqual([g('item:plain'), g('item:ask'), g('item:recent'), g('item:urgent')], ['other', 'now', 'now', 'now']);
});

test('inbox: a finished wrap-up becomes a Close question with Close / Not yet', () => {
  const done = it('c', 'x', { status: 'replied', closeOffer: true, wrap: { total: 5, ok: 5, bad: 0 } });
  const e = itemEvent(done); assert.equal(e.kind, 'close'); assert.equal(e.yes, 'Close'); assert.equal(e.no, 'Not yet'); assert.match(e.line, /5 of 5/);
  assert.equal(itemEvent({ ...done, wrap: { total: 5, ok: 4, bad: 1 } }), null);
  assert.equal(itemEvent({ ...done, standing: true }), null);
  assert.equal(itemEvent({ ...done, draft: 'hi' }).kind, 'draft', 'a draft waiting comes first');
});
