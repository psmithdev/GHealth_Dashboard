// Calls to the site's own /api (see worker/). Throws an Error whose message can
// be shown as is; a 404 or 409 is returned for the caller to handle.
export async function call(url, options = {}) {
  let res;
  try {
    // manual: an expired login answers with a redirect to the login page
    res = await fetch(url, { cache: 'no-store', redirect: 'manual', ...options });
  } catch { throw new Error('Couldn’t reach your private storage. Check your connection and reload.'); }
  if (res.type === 'opaqueredirect' || res.status === 401 || res.status === 403) throw new Error('Your sign-in to this site has expired. Reload the page.');
  const body = await res.json().catch(() => null);
  if (!body) throw new Error('This site has no private storage, which this page reads from.');
  if (!res.ok && res.status !== 404 && res.status !== 409) throw new Error('Your private storage answered with an error. Reload to try again.');
  return { status: res.status, body };
}
