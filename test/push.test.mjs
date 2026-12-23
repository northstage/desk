import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import * as wp from '../server/push.mjs';

const device = () => { const e = crypto.createECDH('prime256v1'); e.generateKeys(); const auth = crypto.randomBytes(16); return { e, auth, sub: { endpoint: 'https://push.example.test/send/abc', keys: { p256dh: e.getPublicKey().toString('base64url'), auth: auth.toString('base64url') } } }; };

test('encrypted payload decrypts on the device (aes128gcm, RFC 8291 layout)', () => {
  const d = device(), body = wp.encrypt(JSON.stringify({ n: 2, total: 3 }), d.sub);
  assert.equal(body[20], 65, 'key id length'); assert.equal(body.readUInt32BE(16), 4096);
  assert.equal(wp.decrypt(body, d.e, d.auth), '{"n":2,"total":3}');
  assert.throws(() => wp.encrypt('x', { keys: { p256dh: 'AAAA', auth: 'AAAA' } }), /bad subscription keys/);
  assert.throws(() => wp.encrypt('x'.repeat(4000), d.sub), /too large/);
});

test('a second device cannot read it', () => {
  const a = device(), b = device(); const body = wp.encrypt('secret', a.sub);
  assert.throws(() => wp.decrypt(body, b.e, b.auth));
});

test('VAPID header: ES256 signature verifies with the published public key and names the push service origin', () => {
  const v = wp.newVapid(); assert.equal(Buffer.from(v.publicKey, 'base64url').length, 65);
  const h = wp.vapidHeader(v, 'https://fcm.example.test/wpush/xyz', 'https://desk.example.test', 1_700_000_000_000);
  const [, t, k] = h.match(/^vapid t=([^,]+), k=(.+)$/); assert.equal(k, v.publicKey);
  const [hd, bd, sg] = t.split('.'); const claims = JSON.parse(Buffer.from(bd, 'base64url'));
  assert.deepEqual([claims.aud, claims.sub, claims.exp], ['https://fcm.example.test', 'https://desk.example.test', 1_700_000_000 + 43200]);
  const raw = Buffer.from(v.publicKey, 'base64url'), pub = crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: raw.subarray(1, 33).toString('base64url'), y: raw.subarray(33).toString('base64url') }, format: 'jwk' });
  assert.ok(crypto.verify('sha256', Buffer.from(`${hd}.${bd}`), { key: pub, dsaEncoding: 'ieee-p1363' }, Buffer.from(sg, 'base64url')));
});

test('quiet hours, also across midnight', () => {
  const at = (h, m) => Date.UTC(2026, 11, 10, h - 1, m); // Zurich is UTC+1 in December
  const p = { quietFrom: '22:00', quietTo: '07:00', tz: 'Europe/Zurich' };
  assert.equal(wp.quiet(p, at(23, 0)), true); assert.equal(wp.quiet(p, at(6, 59)), true); assert.equal(wp.quiet(p, at(7, 0)), false); assert.equal(wp.quiet(p, at(12, 0)), false);
  assert.equal(wp.quiet({ quietFrom: '13:00', quietTo: '14:00' }, at(13, 30)), true); assert.equal(wp.quiet({}, at(3, 0)), false);
});

test('validSubscription wants https and real key sizes', () => {
  const d = device(); assert.equal(wp.validSubscription(d.sub), true);
  assert.equal(wp.validSubscription({ ...d.sub, endpoint: 'http://x.test/a' }), false); assert.equal(wp.validSubscription({}), false);
});
