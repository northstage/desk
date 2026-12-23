import { test } from 'node:test';
import assert from 'node:assert/strict';
import { searchItems } from '../server/search.mjs';

const items = [
  { id: 'a', title: 'Laptop shipping', lane: 'globex', status: 'waiting', ts: 3, messages: [{ text: 'We still need the bank check before Friday.' }] },
  { id: 'b', title: 'Payments', lane: 'ops', status: 'solved', ts: 9, messages: [{ text: 'The bank asked for a second check.' }] },
  { id: 'c', title: 'Bank check run', lane: 'infra', status: 'replied', ts: 1, person: { name: 'Pat' }, messages: [] },
  { id: 'd', title: 'Other', lane: 'northwind', wall: 'northwind', status: 'needs', ts: 5, tags: ['k8s'], siblings: ['issue:desk:TASK-1'], messages: [] },
];
test('a word only inside a message finds the card and returns the matching line', () => {
  const r = searchItems(items, 'bank');
  assert.deepEqual(r.map((x) => x.id), ['c', 'a', 'b']); // title hit first, solved last
  assert.match(r.find((x) => x.id === 'a').snippet.text, /bank check before Friday/);
});
test('every word must match; person, tag and ticket ref are searched; walled cards are found', () => {
  assert.deepEqual(searchItems(items, 'bank friday').map((x) => x.id), ['a']);
  assert.deepEqual(searchItems(items, 'pat').map((x) => x.id), ['c']);
  assert.deepEqual(searchItems(items, 'k8s').map((x) => x.id), ['d']);
  assert.deepEqual(searchItems(items, 'task-1').map((x) => x.id), ['d']);
  assert.equal(searchItems(items, 'northwind')[0].wall, 'northwind');
  assert.deepEqual(searchItems(items, 'nothing here'), []);
});
