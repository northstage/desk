import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { ACTION_KEYS, revisitBanner, yesLabel, yesConfirmLabel } from '../public/keys.js';

const soon = Date.now() + 86400e3;
const day = new Date(soon).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });

test('one key per action: no two actions share a key, and no key clashes with a global shortcut', () => {
  const keys = Object.values(ACTION_KEYS);
  assert.equal(new Set(keys).size, keys.length);
  for (const g of ['j', 'k', 'l', 'h', 'g', 'G', 'f', 'R']) assert.ok(!keys.includes(g), `${g} is a global key`);
});

test('every <kbd> in a banner or button maps to the action it describes', () => {
  const it = { revisit: soon, draft: 'Hi' };
  const b = revisitBanner(it);
  const sentenceOf = (k) => b.split('. ').find((x) => x.includes(`<kbd>${k}</kbd>`));
  const kbds = [...b.matchAll(/<kbd>(.)<\/kbd>/g)].map((m) => m[1]);
  assert.deepEqual(kbds.sort(), [ACTION_KEYS.snooze, ACTION_KEYS.yes].sort());
  assert.match(sentenceOf(ACTION_KEYS.snooze), /without sending anything/);
  assert.match(sentenceOf(ACTION_KEYS.yes), /sends your YES/);
  assert.ok(!/without sending/.test(sentenceOf(ACTION_KEYS.yes)));
  assert.ok(b.includes(day));
});

test('Yes button and its confirm step name the same date, with and without a draft', () => {
  assert.equal(yesLabel({ revisit: soon, draft: 'x' }), `Yes, send draft and park to ${day}`);
  assert.equal(yesLabel({ revisit: soon }), `Yes and park to ${day}`);
  assert.equal(yesLabel({ draft: 'x' }), 'Yes, send draft');
  assert.equal(yesLabel({}), 'Yes');
  assert.equal(yesConfirmLabel({ revisit: soon }), `Send YES and check again ${day}`);
  assert.equal(yesConfirmLabel({}), 'Send YES');
});

test('app.js builds its key map from ACTION_KEYS and every action button shows the mapped key', () => {
  const src = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(src, /Object\.entries\(ACTION_KEYS\)/);
  for (const [a, k] of Object.entries(ACTION_KEYS)) {
    const m = src.match(new RegExp(`data-a="${a}"><kbd>(.)</kbd>`));
    assert.ok(m, `no button for ${a}`); assert.equal(m[1], k, `button for ${a} shows ${m[1]}, key is ${k}`);
  }
});

import { slackLint } from '../public/keys.js';
test('slackLint flags email-style Slack drafts and passes a short plain one', () => {
  assert.deepEqual(slackLint('Thanks, yes please go ahead with it.'), []);
  const h = slackLint('Hi Dana,\n\nthanks for the quick answer! Let me know — I am happy to help.\n\nBest,\nAlex');
  for (const w of ['greeting', 'sign-off', 'em dash', 'exclamation', 'stock phrase']) assert.ok(h.some((x) => x.includes(w)), w);
  assert.ok(slackLint('x'.repeat(450)).some((x) => x.includes('400')));
  assert.ok(slackLint('- one\n- two').some((x) => x.includes('bullet')));
});

test('canDecide: only a question that needs Owner or a proposal shows Yes and No', async () => {
  const { canDecide } = await import('../public/keys.js');
  assert.equal(canDecide({ status: 'needs' }), true); assert.equal(canDecide({ status: 'waiting', proposal: 'build it' }), true);
  for (const status of ['replied', 'waiting', 'solved', 'snoozed']) assert.equal(canDecide({ status }), false, status);
  assert.equal(canDecide({ status: 'replied', standing: true }), false);
});

test('canDecide: pending option cards replace the generic Yes and No', async () => {
  const { canDecide } = await import('../public/keys.js');
  assert.equal(canDecide({ status: 'needs', options: { list: [{ label: 'a' }], done: null } }), false);
  assert.equal(canDecide({ status: 'needs', options: { list: [{ label: 'a' }], done: 0 } }), true);
});
