import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildGroups, groupOf, groupCount, groupTarget } from '../public/groups.js';

const tabs = [{ id: 'a', label: 'Alpha' }, { id: 'b', label: 'Beta' }, { id: 'c', label: 'Gamma' }, { id: 'northwind', label: 'Northwind', locked: true }];
const groups = [{ id: 'g1', label: 'First', tabs: ['b', 'a', 'missing'] }, { id: 'g2', label: 'Second', tabs: ['northwind'] }, { id: 'empty', label: 'Empty', tabs: ['nope'] }];
test('groups follow the config order, skip unknown tabs and empty groups, and leftovers go to Other', () => {
  const g = buildGroups(tabs, groups);
  assert.deepEqual(g.map((x) => [x.id, x.tabs.map((t) => t.id)]), [['g1', ['b', 'a']], ['g2', ['northwind']], ['other', ['c']]]);
  assert.equal(groupOf(g, 'northwind').id, 'g2');
  assert.equal(groupOf(g, 'focus'), null);
});
test('a tab in two groups shows once; no groups at all puts everything in Other', () => {
  const g = buildGroups(tabs, [{ id: 'x', label: 'X', tabs: ['a'] }, { id: 'y', label: 'Y', tabs: ['a', 'b'] }]);
  assert.deepEqual(g.map((x) => x.tabs.map((t) => t.id)), [['a'], ['b'], ['c', 'northwind']].slice(0, 2).concat([['c', 'northwind']]));
  assert.deepEqual(buildGroups(tabs, []).map((x) => x.id), ['other']);
});
test('group badge sums its tabs; the target is the last used tab or the first', () => {
  const g = buildGroups(tabs, groups)[0];
  assert.equal(groupCount(g, { a: 2, b: 1, c: 9 }), 3);
  assert.equal(groupTarget(g, 'a').id, 'a');
  assert.equal(groupTarget(g, 'zzz').id, 'b');
});
