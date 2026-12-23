import test from 'node:test';
import assert from 'node:assert/strict';
import { pollBetterStack, incidentToItem } from '../server/watchers.mjs';

const page = (data, next = null) => ({ ok: true, json: async () => ({ data, pagination: { next } }) });
const inc = (id, extra = {}) => ({ id, attributes: { name: 'shop', cause: 'Status 502', url: 'https://shop.example', started_at: new Date().toISOString(), resolved_at: null, status: 'Started', ...extra } });

test('betterstack: ongoing incidents become urgent monitor items, resolved ones are left out', async () => {
  const r = await pollBetterStack({ token: 't', fetchFn: async () => page([inc('1'), inc('2', { resolved_at: new Date().toISOString(), status: 'Resolved' })]) });
  assert.equal(r.complete, true); assert.deepEqual(r.open.map((x) => x.ref), ['bs-1']);
  assert.equal(r.open[0].urgency, 'urgent'); assert.equal(r.open[0].source, 'monitor'); assert.match(r.open[0].title, /shop: Status 502/);
});
test('betterstack: a failed read throws, so no card is closed on a bad answer', async () => {
  await assert.rejects(pollBetterStack({ token: 't', fetchFn: async () => ({ ok: false, status: 500 }) }), /betterstack 500/);
});
test('betterstack: stops after maxPages and is then not complete', async () => {
  const r = await pollBetterStack({ token: 't', maxPages: 2, fetchFn: async () => page([inc('9')], 'https://next') });
  assert.equal(r.complete, false);
});
test('incident without a valid url has no link', () => { assert.equal(incidentToItem(inc('3', { url: 'javascript:x' }), 'initech').link, undefined); });
