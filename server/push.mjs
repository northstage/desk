// Web Push without dependencies: VAPID (RFC 8292) and message encryption aes128gcm (RFC 8291), node:crypto only.
import crypto from 'node:crypto';

const b64u = (buf) => Buffer.from(buf).toString('base64url');
const unb64u = (s) => Buffer.from(String(s || ''), 'base64url');
const hkdf = (ikm, salt, info, len) => Buffer.from(crypto.hkdfSync('sha256', ikm, salt, info, len));

// A VAPID key pair: the public key is the raw 65-byte point (base64url), the private key a PKCS8 PEM.
export function newVapid() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const jwk = publicKey.export({ format: 'jwk' });
  return { publicKey: b64u(Buffer.concat([Buffer.from([4]), unb64u(jwk.x), unb64u(jwk.y)])), privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }) };
}

export function vapidHeader(vapid, endpoint, subject, now = Date.now()) {
  const aud = new URL(endpoint).origin;
  const head = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const body = b64u(JSON.stringify({ aud, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject }));
  const sig = crypto.sign('sha256', Buffer.from(`${head}.${body}`), { key: vapid.privateKey, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${head}.${body}.${b64u(sig)}, k=${vapid.publicKey}`;
}

// Encrypt one payload for a browser subscription ({ keys: { p256dh, auth } }). `eph` and `salt` are injectable for tests only.
export function encrypt(payload, sub, { eph, salt } = {}) {
  const ua = unb64u(sub.keys.p256dh), auth = unb64u(sub.keys.auth);
  if (ua.length !== 65 || ua[0] !== 4 || auth.length !== 16) throw new Error('bad subscription keys');
  const ecdh = eph || crypto.createECDH('prime256v1'); if (!eph) ecdh.generateKeys();
  const asPub = ecdh.getPublicKey();
  const secret = ecdh.computeSecret(ua);
  const ikm = hkdf(secret, auth, Buffer.concat([Buffer.from('WebPush: info\0'), ua, asPub]), 32);
  const s = salt || crypto.randomBytes(16);
  const cek = hkdf(ikm, s, Buffer.from('Content-Encoding: aes128gcm\0'), 16), nonce = hkdf(ikm, s, Buffer.from('Content-Encoding: nonce\0'), 12);
  const data = Buffer.concat([Buffer.from(payload), Buffer.from([2])]); // 0x02 = last record delimiter
  if (data.length > 3993) throw new Error('payload too large');
  const c = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const enc = Buffer.concat([c.update(data), c.final(), c.getAuthTag()]);
  const rs = Buffer.alloc(4); rs.writeUInt32BE(4096);
  return Buffer.concat([s, rs, Buffer.from([asPub.length]), asPub, enc]);
}

// What a browser does with it; used by the tests to prove the round trip.
export function decrypt(body, uaEcdh, authSecret) {
  const salt = body.subarray(0, 16), idlen = body[20], asPub = body.subarray(21, 21 + idlen), enc = body.subarray(21 + idlen);
  const secret = uaEcdh.computeSecret(asPub);
  const ikm = hkdf(secret, authSecret, Buffer.concat([Buffer.from('WebPush: info\0'), uaEcdh.getPublicKey(), asPub]), 32);
  const cek = hkdf(ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16), nonce = hkdf(ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12);
  const d = crypto.createDecipheriv('aes-128-gcm', cek, nonce); d.setAuthTag(enc.subarray(enc.length - 16));
  const plain = Buffer.concat([d.update(enc.subarray(0, enc.length - 16)), d.final()]);
  return plain.subarray(0, plain.lastIndexOf(2)).toString();
}

export const validSubscription = (s) => {
  try { const u = new URL(s.endpoint); return u.protocol === 'https:' && s.endpoint.length < 1000 && unb64u(s.keys.p256dh).length === 65 && unb64u(s.keys.auth).length === 16; } catch { return false; }
};

// Is `now` inside the quiet hours of a subscription's prefs ({ quietFrom: '22:00', quietTo: '07:00', tz })?
export function quiet(prefs, now = Date.now()) {
  if (!prefs?.quietFrom || !prefs?.quietTo) return false;
  let hm; try { hm = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: prefs.tz || 'Europe/Zurich' }).format(now); } catch { return false; }
  const [f, t] = [prefs.quietFrom, prefs.quietTo];
  return f <= t ? hm >= f && hm < t : hm >= f || hm < t;
}

// Send one message to one subscription. Resolves { ok, gone } where gone = the subscription is dead and must be removed.
export async function send(sub, payload, { vapid, subject, fetchImpl = fetch, ttl = 3600 }) {
  const res = await fetchImpl(sub.endpoint, {
    method: 'POST',
    headers: { authorization: vapidHeader(vapid, sub.endpoint, subject), 'content-encoding': 'aes128gcm', 'content-type': 'application/octet-stream', ttl: String(ttl), urgency: 'high' },
    body: encrypt(JSON.stringify(payload), sub),
  });
  return { ok: res.status >= 200 && res.status < 300, gone: res.status === 404 || res.status === 410, status: res.status };
}
