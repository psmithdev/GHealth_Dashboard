// Phone notifications (Web Push). The text is encrypted for the one device that
// asked for it (RFC 8291), so Apple's or Google's push service can't read it.
import { seal, open } from './vault.js';
import { getState } from './db.js';

const enc = new TextEncoder();
export const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.byteLength, 0));
  let at = 0;
  for (const p of parts) { out.set(new Uint8Array(p), at); at += p.byteLength; }
  return out;
};

// Only real push services, so a saved address can't point the Worker elsewhere.
const HOSTS = /^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|([a-z0-9-]+\.)+(push\.apple\.com|notify\.windows\.com))$/;
export function validSubscription(s) {
  try {
    const u = new URL(s.endpoint);
    return u.protocol === 'https:' && !u.port && !u.username && HOSTS.test(u.hostname) && s.endpoint.length < 2048
      && unb64u(s.keys.p256dh).length === 65 && unb64u(s.keys.auth).length === 16;
  } catch { return false; }
}

// This site's signing key, made on first use. The private half is encrypted.
export async function pushKeys(env) {
  let saved = await getState(env.DB, 'push_keys');
  if (!saved) {
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const fresh = {
      publicKey: b64u(await crypto.subtle.exportKey('raw', pair.publicKey)),
      key: await seal(env, await crypto.subtle.exportKey('jwk', pair.privateKey)),
    };
    // two first visits at once must end up with the same key
    await env.DB.prepare("INSERT INTO sync_state (key, value) VALUES ('push_keys', ?) ON CONFLICT (key) DO NOTHING")
      .bind(JSON.stringify(fresh)).run();
    saved = await getState(env.DB, 'push_keys');
  }
  return saved;
}

async function authorization(env, endpoint, site) {
  const { publicKey, key } = await pushKeys(env);
  const signer = await crypto.subtle.importKey('jwk', await open(env, key), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const part = (o) => b64u(enc.encode(JSON.stringify(o)));
  const body = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({
    aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: site,
  })}`;
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, signer, enc.encode(body));
  return `vapid t=${body}.${b64u(sig)}, k=${publicKey}`;
}

const ecdh = { name: 'ECDH', namedCurve: 'P-256' };
async function hkdf(secret, salt, info, length) {
  const k = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, k, length * 8));
}
// `fixed` lets the tests use the published example's salt and key pair.
export async function encrypt(text, keys, fixed) {
  const pair = fixed?.pair || await crypto.subtle.generateKey(ecdh, true, ['deriveBits']);
  const salt = fixed?.salt || crypto.getRandomValues(new Uint8Array(16));
  const theirs = unb64u(keys.p256dh);
  const ours = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const shared = await crypto.subtle.deriveBits(
    { name: 'ECDH', public: await crypto.subtle.importKey('raw', theirs, ecdh, false, []) }, pair.privateKey, 256,
  );
  const ikm = await hkdf(shared, unb64u(keys.auth), concat(enc.encode('WebPush: info\0'), theirs, ours), 32);
  const cek = await hkdf(ikm, salt, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(ikm, salt, enc.encode('Content-Encoding: nonce\0'), 12);
  const aes = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aes, concat(enc.encode(text), new Uint8Array([2])));
  return concat(salt, new Uint8Array([0, 0, 16, 0, ours.length]), ours, sealed); // record size 4096
}

// → 'sent', 'gone' (the device unsubscribed) or 'failed'
export async function send(env, sub, site, message) {
  try {
    const r = await fetch(sub.endpoint, {
      method: 'POST',
      headers: {
        Authorization: await authorization(env, sub.endpoint, site),
        'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream',
        TTL: '21600', Urgency: 'high', Topic: 'game-plan', // a newer plan replaces one not delivered yet
      },
      body: await encrypt(JSON.stringify(message), sub.keys),
    });
    if (r.ok) return 'sent';
    console.warn('push refused:', r.status);
    return r.status === 404 || r.status === 410 ? 'gone' : 'failed';
  } catch (e) {
    console.warn('push failed:', e.message);
    return 'failed';
  }
}
