// A callback code is single use. Observable may replace its auth adapter while
// an earlier mount is exchanging it, so share only that in-flight operation.
// The registry belongs to this small shared module, not to a client instance.
const callbackFlights = new WeakMap();

// identity pins the public provider/client/redirect configuration as a stable
// string. Client object identity changes during hot reload and cannot key this.
export function loadAuthSessionOnce(client, {
  window: browser = globalThis.window,
  storage,
  pkceKey,
  sessionKey,
  identity
} = {}) {
  let href, pendingRaw, sessionRaw, callback = false;
  try {
    href = browser.location.href;
    const url = new URL(href);
    if (url.searchParams.getAll('code').length === 1 && url.searchParams.get('code') &&
        url.searchParams.getAll('state').length === 1 && url.searchParams.get('state') &&
        !url.searchParams.has('error') && typeof identity === 'string' && identity &&
        typeof pkceKey === 'string' && pkceKey && typeof sessionKey === 'string' && sessionKey) {
      storage ??= globalThis.sessionStorage;
      pendingRaw = storage.getItem(pkceKey);
      sessionRaw = storage.getItem(sessionKey);
      callback = typeof pendingRaw === 'string' && Boolean(pendingRaw) &&
        (sessionRaw === null || typeof sessionRaw === 'string');
    }
  } catch {
    // Let the auth client retain its own unavailable-storage/error behavior.
  }
  if (!callback) return client.loadAuthSession();

  let flights = callbackFlights.get(browser);
  if (!flights) { flights = new Set(); callbackFlights.set(browser, flights); }
  for (const flight of flights) {
    if (flight.storage === storage && flight.href === href && flight.pendingRaw === pendingRaw &&
        flight.sessionRaw === sessionRaw && flight.identity === identity &&
        flight.pkceKey === pkceKey && flight.sessionKey === sessionKey) return flight.promise;
  }

  let resolve, reject;
  const completion = new Promise((yes, no) => { resolve = yes; reject = no; });
  const flight = {storage, href, pendingRaw, sessionRaw, identity, pkceKey, sessionKey, promise: null};
  flight.promise = completion.finally(() => {
    flights.delete(flight);
    if (!flights.size) callbackFlights.delete(browser);
  });
  flights.add(flight);
  try { resolve(client.loadAuthSession()); }
  catch (error) { reject(error); }
  return flight.promise;
}
