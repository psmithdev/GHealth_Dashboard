// Checks the login on every /api call. Cloudflare Access already guards the
// site, but this makes the data stay closed even if Access is ever turned off
// or bypassed: no valid signed token from this Access application, no data.

const KEYS_TTL_MS = 60 * 60 * 1000;
const REFETCH_MS = 60 * 1000;
let cache = { url: null, at: 0, keys: new Map() };

const bytes = (b64url) => {
  const s = b64url.replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
};
const json = (part) => JSON.parse(new TextDecoder().decode(bytes(part)));

async function signingKey(team, kid) {
  const url = `${team}/cdn-cgi/access/certs`;
  const age = Date.now() - cache.at;
  const fresh = cache.url === url && age < KEYS_TTL_MS;
  if (fresh && cache.keys.has(kid)) return cache.keys.get(kid);
  if (fresh && age < REFETCH_MS) return null; // unknown key: don't refetch on every bad token
  const r = await fetch(url);
  if (!r.ok) throw new Error(`Access certs: HTTP ${r.status}`);
  const keys = new Map();
  for (const jwk of (await r.json()).keys || []) {
    keys.set(jwk.kid, await crypto.subtle.importKey(
      'jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify'],
    ));
  }
  cache = { url, at: Date.now(), keys };
  return keys.get(kid) || null;
}

// → 'person' (signed in through Access), 'service' (an Access service token), or null.
export async function whoIs(request, env) {
  const team = String(env.ACCESS_TEAM_DOMAIN || '').replace(/\/+$/, '');
  const aud = env.ACCESS_AUD;
  const token = request.headers.get('Cf-Access-Jwt-Assertion');
  if (!/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(team) || !aud || !token) return null;
  try {
    const [h, p, sig, extra] = token.split('.');
    if (!sig || extra !== undefined) return null;
    const head = json(h);
    if (head.alg !== 'RS256') return null;
    const key = await signingKey(team, head.kid);
    if (!key) return null;
    const signed = new TextEncoder().encode(`${h}.${p}`);
    if (!await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, bytes(sig), signed)) return null;
    const claims = json(p);
    const now = Date.now() / 1000;
    if (claims.iss !== team || ![].concat(claims.aud).includes(aud)) return null;
    if (!(claims.exp > now) || (claims.nbf && claims.nbf > now + 60)) return null;
    if (claims.email) return 'person';
    return claims.common_name ? 'service' : null;
  } catch (e) {
    console.warn('access check failed:', e.message);
    return null;
  }
}
