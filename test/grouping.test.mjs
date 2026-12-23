import test from 'node:test';
import assert from 'node:assert/strict';
import { groupIncidents, splitTitle, splitNames } from '../server/grouping.mjs';

const M = 60000, T0 = Date.UTC(2026, 11, 13, 1, 0);
const inc = (id, title, min, over = {}) => ({ id, source: 'monitor', lane: 'initech', status: 'needs', title, ts: T0 + min * M, ...over });
const hb = (id, name, min, over) => inc(id, `${name}: Missed heartbeat`, min, over);

test('splitTitle separates the monitor name from the cause', () => {
  assert.deepEqual(splitTitle('SWISS VOLLEY Nightly Cleanup: Missed heartbeat'), { name: 'SWISS VOLLEY Nightly Cleanup', kind: 'Missed heartbeat' });
  assert.deepEqual(splitTitle('INITECH monitoring'), { name: 'INITECH monitoring', kind: 'incident' });
});

test('splitNames finds the shared job and leaves the customer', () => {
  const r = splitNames(['SWISS VOLLEY Nightly Cleanup', 'STV Nightly Cleanup', 'SIHF Send Reminders', 'SAC Send Reminders']);
  assert.deepEqual(r.map((x) => x.job), ['Nightly Cleanup', 'Nightly Cleanup', 'Send Reminders', 'Send Reminders']);
  assert.deepEqual(r.map((x) => x.customer), ['SWISS VOLLEY', 'STV', 'SIHF', 'SAC']);
});

test('related incidents that start close together become one group', () => {
  const items = [hb('a', 'STV Nightly Cleanup', 0), hb('b', 'SAC Nightly Cleanup', 10), hb('c', 'SHV Nightly Cleanup', 25), hb('d', 'SIHF Nightly Cleanup', 40)];
  const { items: out, groups } = groupIncidents(items);
  const g = Object.values(groups);
  assert.equal(g.length, 1);
  assert.equal(g[0].size, 4); assert.equal(g[0].kind, 'Missed heartbeat'); assert.deepEqual(g[0].jobs, [{ name: 'Nightly Cleanup', n: 4 }]);
  assert.ok(out.every((x) => x.group === g[0].id));
});

test('a gap wider than the window splits the group, and a lone incident stays alone', () => {
  const items = [hb('a', 'A Job', 0), hb('b', 'B Job', 5), hb('c', 'C Job', 10), hb('d', 'D Job', 200), hb('e', 'E Job', 205)];
  const { items: out, groups } = groupIncidents(items);
  assert.equal(Object.keys(groups).length, 1);
  assert.equal(out.find((x) => x.id === 'd').group, undefined);
});

test('fewer than three, other kinds, other tabs, solved cards and non-monitor cards are not grouped', () => {
  assert.equal(Object.keys(groupIncidents([hb('a', 'A Job', 0), hb('b', 'B Job', 1)]).groups).length, 0);
  const mixed = [hb('a', 'A Job', 0), hb('b', 'B Job', 1), inc('c', 'C Job: Status 408', 2)];
  assert.equal(Object.keys(groupIncidents(mixed).groups).length, 0);
  const tabs = [hb('a', 'A Job', 0), hb('b', 'B Job', 1, { tab: 'globex' }), hb('c', 'C Job', 2)];
  assert.equal(Object.keys(groupIncidents(tabs).groups).length, 0);
  const done = [hb('a', 'A Job', 0), hb('b', 'B Job', 1), hb('c', 'C Job', 2, { status: 'solved' })];
  assert.equal(Object.keys(groupIncidents(done).groups).length, 0);
  const slack = [0, 1, 2].map((n) => ({ id: 's' + n, source: 'slack', lane: 'initech', status: 'needs', title: `x${n}: Missed heartbeat`, ts: T0 + n * M }));
  assert.equal(Object.keys(groupIncidents(slack).groups).length, 0);
});

test('the group id stays the same when a later incident joins', () => {
  const base = [hb('a', 'A Job', 0), hb('b', 'B Job', 5), hb('c', 'C Job', 10)];
  const id1 = Object.keys(groupIncidents(base).groups)[0];
  const id2 = Object.keys(groupIncidents([...base, hb('d', 'D Job', 15)]).groups)[0];
  assert.equal(id1, id2);
});

test('jobs are recognised across all incidents of a kind, so a small group still shows its job', () => {
  const items = [hb('a', 'STV Nightly Cleanup', 0), hb('b', 'SAC Nightly Cleanup', 1), hb('c', 'SHV Nightly Cleanup', 2),
    hb('d', 'SWISS VOLLEY Nightly Cleanup', 300), hb('e', 'SWISS VOLLEY Send Reminders', 301), hb('f', 'SWISS VOLLEY Send Reminders', 302), hb('g', 'SAC Send Reminders', 600)];
  const gs = Object.values(groupIncidents(items).groups);
  const small = gs.find((x) => x.size === 3 && x.from === T0 + 300 * M);
  assert.deepEqual(small.customers.map((c) => c.name), ['SWISS VOLLEY']);
  assert.ok(small.jobs.some((j) => j.name === 'Nightly Cleanup'));
});

import { applyCauses, cleanExplains } from '../server/grouping.mjs';
const cause = (over = {}) => ({ id: 'c1', source: 'initech', lane: 'initech', status: 'needs', title: 'Egress block', ts: T0 + 500 * M, explains: cleanExplains({ source: 'monitor', since: T0 - 60 * M }), ...over });

test('a cause card folds the incidents it explains and leaves the rest alone', () => {
  const items = [cause(), hb('a', 'A Job', 0), hb('b', 'B Job', 5), inc('c', 'cert.example.ch SSL certificate expiration', 6, { ts: T0 - 120 * M }), hb('d', 'D Job', 9)];
  const out = applyCauses(items), by = Object.fromEntries(out.map((x) => [x.id, x]));
  assert.equal(by.a.explainedBy, 'c1'); assert.equal(by.a.status, 'waiting'); assert.equal(by.a.alert, null);
  assert.equal(by.c.explainedBy, undefined, 'started before the cause: not explained');
  assert.equal(by.c1.explainsView.n, 3);
  assert.deepEqual(by.c1.explainsView.kinds, [{ name: 'Missed heartbeat', n: 3 }]);
});

test('a kind filter narrows what a cause explains', () => {
  const items = [cause({ explains: cleanExplains({ source: 'monitor', since: T0 - 60 * M, kind: 'heartbeat' }) }), hb('a', 'A Job', 0), inc('b', 'B Job: Status 408', 1)];
  const out = applyCauses(items);
  assert.equal(out.find((x) => x.id === 'a').explainedBy, 'c1');
  assert.equal(out.find((x) => x.id === 'b').explainedBy, undefined);
});

test('a cause that is solved or unlinked explains nothing, and another tab is never touched', () => {
  const items = [hb('a', 'A Job', 0), hb('b', 'B Job', 1, { lane: 'globex' })];
  assert.equal(applyCauses([cause({ status: 'solved' }), ...items]).some((x) => x.explainedBy), false);
  assert.equal(applyCauses([cause(), ...items], (id) => id === 'c1').some((x) => x.explainedBy), false);
  const out = applyCauses([cause(), ...items]);
  assert.equal(out.find((x) => x.id === 'a').explainedBy, 'c1');
  assert.equal(out.find((x) => x.id === 'b').explainedBy, undefined);
});

test('explained incidents are not grouped again by start time', () => {
  const items = [cause(), hb('a', 'A Job', 0), hb('b', 'B Job', 1), hb('c', 'C Job', 2)];
  assert.equal(Object.keys(groupIncidents(applyCauses(items)).groups).length, 0);
});

test('titles on the exclusion list are never explained by a cause', () => {
  const c = cause({ explains: cleanExplains({ source: 'monitor', since: T0 - 60 * M, not: ['SSL certificate'] }) });
  const items = [c, hb('a', 'A Job', 0), inc('b', 'x.ch SSL certificate expiration: SSL certificate for x.ch will expire soon', 1)];
  const out = applyCauses(items);
  assert.equal(out.find((x) => x.id === 'a').explainedBy, 'c1');
  assert.equal(out.find((x) => x.id === 'b').explainedBy, undefined);
});
