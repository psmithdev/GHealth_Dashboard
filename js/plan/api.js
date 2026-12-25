// Calls this site's own /api. Throws an error worth showing to the person.
export async function call(url, method = 'GET', body) {
  let res;
  try {
    // manual: an expired login answers with a redirect to the login page
    res = await fetch(url, {
      method, cache: 'no-store', redirect: 'manual',
      ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    });
  } catch { throw new Error('Couldn’t reach your private storage. Check your connection and reload.'); }
  if (res.type === 'opaqueredirect' || res.status === 401) throw new Error('Your sign-in to this site has expired. Reload the page.');
  const j = await res.json().catch(() => null);
  if (!j) throw new Error('This site has no private storage, which the game plan reads from.');
  if (!res.ok) throw new Error(j.error ? `That didn’t work: ${j.error}.` : 'That didn’t work. Reload to try again.');
  return j;
}
