/**
 * Whether this page came from a hosted server (`server/accounts/gate.js`),
 * where people sign in and the owner's own doors stay shut: provider keys, and
 * the voice and chat assistant, which spend the owner's money. Controls that
 * could only fail there are taken away.
 *
 * Anything but a clear "yes" is a no: a local server answers with its key
 * list, and a page with no server at all with some other error.
 */
export async function isHostedServer({ fetchImpl = fetch, signal } = {}) {
  try {
    const response = await fetchImpl('/api/setup/status', {
      cache: 'no-store',
      signal,
    });
    return response.status === 404 && (await response.json()).hosted === true;
  } catch {
    return false;
  }
}
