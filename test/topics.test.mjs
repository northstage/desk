import test from 'node:test';
import assert from 'node:assert/strict';
import { topicIcons, iconRow } from '../public/topics.js';

const ids = (it) => topicIcons(it).map((o) => o.id);

test('technology is read from title, topic and messages', () => {
  const r = ids({ title: 'k8s tasks: take over the cluster', topic: 'k8s', messages: [{ text: 'Kyverno policy and an Icinga check, see Docker docs' }] });
  assert.deepEqual(r.filter((x) => !x.startsWith('ticket')), ['k8s', 'kyverno', 'icinga', 'docker']);
});
test('sources: ticket keys, merge requests, Slack, docs; no false tickets', () => {
  const it = { title: 'Disk warning', source: 'slack', link: 'https://x.slack.com/archives/C1/p1', messages: [{ text: 'See SSH-747 and PRJ-12, MR !163, UTF-8, SHA-256, CVE-2024-1234, https://docs.google.com/document/d/abc/edit' }] };
  const r = ids(it);
  assert.ok(r.includes('slack') && r.includes('ticket-SSH-747') && r.includes('ticket-PRJ-12') && r.includes('mr') && r.includes('gdoc'));
  assert.ok(!r.some((x) => /UTF|SHA|CVE/.test(x)), 'no false ticket keys');
});
test('amux cards show their own key', () => { assert.ok(ids({ id: 'TASK-1', source: 'amux', title: 'x' }).includes('ticket-TASK-1')); });
test('iconRow: max, +N, safe links only, nothing when nothing found', () => {
  assert.equal(iconRow({ title: 'plain words only' }), '');
  const it = { title: 'k8s docker linux python git terraform', messages: [] };
  const h = iconRow(it);
  assert.equal((h.match(/class="ic k-tech o"/g) || []).length, 3); assert.doesNotMatch(h, /\+\d|lbl/, 'card: no names, no +N');
  const l = iconRow({ title: 'x', messages: [{ text: 'https://x.slack.com/archives/C1/p1 and javascript:alert(1)' }] }, { links: true });
  assert.match(l, /href="https:\/\/x\.slack\.com\/archives\/C1\/p1"/); assert.doesNotMatch(l, /javascript:/);
  assert.doesNotMatch(iconRow({ title: 'x', link: 'https://x.slack.com/archives/C1/p1', source: 'slack' }), /href=/, 'cards carry no links');
});

test('shipping gets its own icon, and loose words do not trigger tech icons', () => {
  assert.ok(ids({ title: 'Laptop shipping', topic: 'laptop', messages: [{ text: 'Monitor laptop shipping until we receive it, tracking number follows' }] }).includes('shipping'));
  assert.ok(ids({ title: 'Parcel delivery by courier' }).includes('shipping'));
  assert.deepEqual(ids({ title: 'Plan the worker node route, send cargo, set a secret, use cloud and http' }), [], 'no false positives');
});

test('card shows max 3, ranked by position, origin icon only, no tickets; detail shows all', () => {
  const it = { title: 'Docker build fails', source: 'slack', messages: [{ text: 'kubernetes and python and linux; PRJ-1 !5' }] };
  const card = topicIcons(it, { card: true }).map((o) => o.id);
  assert.equal(card.length, 3); assert.equal(card[0], 'docker', 'title match ranks first');
  assert.ok(!card.some((x) => /ticket|mr/.test(x)));
  assert.ok(topicIcons({ title: 'x', source: 'slack', messages: [{ text: 'PRJ-1' }] }, { card: true }).map((o) => o.id).join() === 'slack');
  assert.ok(topicIcons(it).map((o) => o.id).includes('ticket-PRJ-1'));
});

test('Debian uses the real swirl image, not the cyclone emoji', async () => {
  const { iconRow } = await import('../public/topics.js');
  const html = iconRow({ title: 'sbuild on trixie', tags: [] }, { links: true });
  assert.match(html, /<img src="\/tech\/debian\.svg"/); assert.ok(!html.includes('🌀'));
});
