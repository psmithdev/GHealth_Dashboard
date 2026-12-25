// Encrypts the Google key before it is stored. The database alone can't use
// it: SYNC_KEY lives only in the Worker's secrets.
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function key(env) {
  const raw = unb64(String(env.SYNC_KEY || '').trim());
  if (raw.length !== 32) throw new Error('SYNC_KEY must be 32 random bytes, base64-encoded');
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}
export async function seal(env, value) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new TextEncoder().encode(JSON.stringify(value));
  return { iv: b64(iv), data: b64(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await key(env), data)) };
}
export async function open(env, box) {
  const buf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(box.iv) }, await key(env), unb64(box.data));
  return JSON.parse(new TextDecoder().decode(buf));
}
