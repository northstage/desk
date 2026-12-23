import test from 'node:test';
import assert from 'node:assert/strict';
import { applyDict, diffFixes } from '../public/dict.js';

test('applyDict replaces whole words and phrases, any case, longest first', () => {
  const d = [{ from: 'interstate', to: 'Enter' }, { from: 'kyverno', to: 'Kyverno' }, { from: 'on and', to: 'on. And' }];
  assert.equal(applyDict('Hit interstate now, interstates stay. KYVERNO is fine', d), 'Hit Enter now, interstates stay. Kyverno is fine');
  assert.equal(applyDict('so on and so on', d), 'so on. And so on');
  assert.equal(applyDict('anything', []), 'anything');
});
test('diffFixes suggests replaced words, not additions, not sentence-start capitals, not known fixes', () => {
  const heard = 'is there so onAnd hitting interstate does not work here';
  const sent = 'Is there so on. And hitting Enter does not work here, really';
  const f = diffFixes(heard, sent, []);
  assert.deepEqual(f, [{ from: 'onAnd', to: 'on And' }, { from: 'interstate', to: 'Enter' }]);
  assert.deepEqual(diffFixes(heard, sent, [{ from: 'interstate', to: 'Enter' }]).map((x) => x.from), ['onAnd']);
  assert.deepEqual(diffFixes('the kyverno policy', 'the Kyverno policy', []), [{ from: 'kyverno', to: 'Kyverno' }]);
  assert.deepEqual(diffFixes('same text here', 'same text here', []), []);
  assert.deepEqual(diffFixes('one two', 'one two three four five six', []), [], 'additions only');
});
