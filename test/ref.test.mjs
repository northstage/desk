import test from 'node:test';
import assert from 'node:assert/strict';
import { refText, refLink, parseRef } from '../public/ref.js';

const it = { id: 'tasks:globex:laptop-shipment', title: 'Laptop shipment:  waiting for Globex' };
test('reference text names the id, the box and a link that opens it', () => {
  assert.equal(refText(it, '', 'http://h:8090'), 'desk:tasks:globex:laptop-shipment "Laptop shipment: waiting for Globex"\nhttp://h:8090/#tasks%3Aglobex%3Alaptop-shipment');
  assert.match(refText(it, 'why', 'http://h'), /› Why it needs you "/);
  assert.match(refText(it, 'why', 'http://h'), /\/#tasks%3Aglobex%3Alaptop-shipment\/why$/);
  assert.equal(refLink('http://h', 'a', 'head'), 'http://h/#a');
});
test('parseRef round-trips ids, with and without a box, including ids that contain slashes', () => {
  assert.deepEqual(parseRef(refLink('http://h', it.id, 'rec').replace('http://h/', '')), { id: it.id, sec: 'rec' });
  assert.deepEqual(parseRef('#' + encodeURIComponent(it.id)), { id: it.id, sec: '' });
  const slack = 'slack:northwind:slack:https://northwind.slack.com/archives/D1/p179';
  assert.deepEqual(parseRef(refLink('http://h', slack).replace('http://h/', '')), { id: slack, sec: '' });
  assert.deepEqual(parseRef(refLink('http://h', slack, 'msg-1796').replace('http://h/', '')), { id: slack, sec: 'msg-1796' });
  assert.equal(parseRef(''), null);
});
