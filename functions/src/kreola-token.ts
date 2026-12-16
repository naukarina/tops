// In-memory cache for the Kreola API bearer token, one per environment.
// It lives as long as the function instance; every instance signs in once and reuses the token.

const EXPIRY_MARGIN_MS = 60_000; // refresh a bit before the token really expires
const DEFAULT_TTL_MS = 5 * 60_000; // for tokens without a readable expiry

/** Expiry of a JWT in epoch milliseconds, or null if the token does not state one. */
function jwtExpiry(token: string): number | null {
  try {
    const { exp } = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
    return typeof exp === 'number' ? exp * 1000 : null;
  } catch {
    return null;
  }
}

export function createTokenCache<K>(signIn: (key: K) => Promise<string>, now: () => number = Date.now) {
  // The promise is cached, so parallel calls share one sign-in
  const entries = new Map<K, { token: Promise<string>; expiresAt: number }>();

  function get(key: K): Promise<string> {
    const cached = entries.get(key);
    if (cached && now() < cached.expiresAt) return cached.token;

    const entry = { token: signIn(key), expiresAt: Infinity };
    entries.set(key, entry);
    entry.token.then(
      (token) => {
        const expiry = jwtExpiry(token);
        entry.expiresAt = expiry ? expiry - EXPIRY_MARGIN_MS : now() + DEFAULT_TTL_MS;
      },
      () => {
        // A failed sign-in is never cached
        if (entries.get(key) === entry) entries.delete(key);
      },
    );
    return entry.token;
  }

  /** Runs an API call with the cached token; signs in again once if the API rejects it (401). */
  async function run<T>(key: K, call: (token: string) => Promise<T>): Promise<T> {
    const token = get(key);
    try {
      return await call(await token);
    } catch (error: any) {
      if (error?.response?.status !== 401) throw error;
      // Another call may already have replaced the rejected token
      if (entries.get(key)?.token === token) entries.delete(key);
      return call(await get(key));
    }
  }

  return { get, run };
}
