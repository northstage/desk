import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pushRecent, matchItems, paletteRows, flipTarget, MAX_RECENT } from '../public/recent.js';

test('pushRecent: newest first, one per id, capped, walled cards keep their wall', () => {
  let l = [];
  for (let i = 0; i < 15; i++) l = pushRecent(l, { id: 'c' + i, title: 'T' + i });
  assert.equal(l.length, MAX_RECENT); assert.equal(l[0].id, 'c14');
  l = pushRecent(l, { id: 'c10', title: 'again' });
  assert.equal(l[0].id, 'c10'); assert.equal(l.filter((x) => x.id === 'c10').length, 1);
  assert.equal(pushRecent(l, { id: 'northwind:x', wall: 'northwind' })[0].wall, 'northwind');
  assert.deepEqual(pushRecent(null, null), []);
});

test('matchItems: every word must match title, lane or id', () => {
  const items = [{ id: 'a', title: 'Updates', lane: 'infra' }, { id: 'b', title: 'herdr poc', lane: 'desk' }];
  assert.deepEqual(matchItems(items, 'upd inf').map((i) => i.id), ['a']);
  assert.deepEqual(matchItems(items, 'zzz'), []);
  assert.equal(matchItems(items, '  ').length, 2);
});

test('paletteRows: recents with no query (dropping cards that are gone), all cards with a query, recents first', () => {
  const all = [{ id: 'a', title: 'Alpha', ts: 1 }, { id: 'b', title: 'Beta', ts: 3 }, { id: 'c', title: 'Alpine', ts: 2 }];
  const recent = [{ id: 'c' }, { id: 'gone' }, { id: 'a' }];
  assert.deepEqual(paletteRows(recent, all, '').map((i) => i.id), ['c', 'a']);
  assert.deepEqual(paletteRows(recent, all, 'al').map((i) => i.id), ['c', 'a']);
  assert.deepEqual(paletteRows([], all, 'a').map((i) => i.id), ['b', 'c', 'a']);
});

test('flipTarget: the card before the current one', () => {
  const r = [{ id: 'now' }, { id: 'prev' }, { id: 'older' }];
  assert.equal(flipTarget(r, 'now').id, 'prev');
  assert.equal(flipTarget(r, 'other').id, 'now');
  assert.equal(flipTarget([], 'x'), null);
});

test('paletteRows: solved cards are not recent, but a search finds them after the open ones', () => {
  const all = [{ id: 'a', title: 'Alpha', status: 'solved', ts: 9 }, { id: 'b', title: 'Alpine', status: 'replied', ts: 1 }];
  const recent = [{ id: 'a' }, { id: 'b' }];
  assert.deepEqual(paletteRows(recent, all, '').map((i) => i.id), ['b']);
  assert.deepEqual(paletteRows(recent, all, 'al').map((i) => i.id), ['b', 'a']);
});

test('the open card is left out of the empty-box list but still found by typing', () => {
  const all = [{ id: 'a', title: 'Alpha', status: 'waiting' }, { id: 'b', title: 'Beta', status: 'waiting' }];
  const rec = [{ id: 'a' }, { id: 'b' }];
  assert.deepEqual(paletteRows(rec, all, '', 12, 'a').map((i) => i.id), ['b']);
  assert.deepEqual(paletteRows(rec, all, 'alp', 12, 'a').map((i) => i.id), ['a']);
});
