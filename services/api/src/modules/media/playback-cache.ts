import type { SignedPlayback, VideoProvider } from './provider';

/**
 * Re-uses a signed playback URL for one asset instead of asking the provider for a new token on every request
 * (Cloudflare Stream charges each `POST /{id}/token` against the account's API quota, and a story feed can hold
 * hundreds of video items). Only called AFTER FARM+ has authorised the viewer: the token is per asset, not per
 * viewer, so sharing it between authorised viewers grants nothing new.
 *
 * - A URL is handed out only while at least `MIN_REMAINING_FRACTION` of its lifetime is left, so a cached URL never
 *   outlives its token and every client still gets a usable window (15 minutes of a one-hour token).
 * - Concurrent misses for the same asset share one provider call; a failed call is not cached.
 * - The cache is an LRU capped at `MAX_ENTRIES`, held **in memory per API instance** (each instance asks the provider
 *   for its own tokens; nothing is shared between instances or kept across restarts).
 */
const MIN_REMAINING_FRACTION = 0.25;
const MAX_ENTRIES = 5000;

interface Entry {
  playback: Promise<SignedPlayback>;
  /** Hand the URL out only before this instant (ms). */
  reuseUntil: number;
}

// One cache per provider instance, so a replaced provider (tests, a config reload) never serves another's URLs.
const caches = new WeakMap<VideoProvider, Map<string, Entry>>();

export async function cachedAssetPlayback(
  provider: VideoProvider,
  providerAssetId: string,
  ttlSeconds: number,
): Promise<SignedPlayback> {
  let cache = caches.get(provider);
  if (!cache) {
    cache = new Map();
    caches.set(provider, cache);
  }
  const key = `${ttlSeconds}:${providerAssetId}`;
  const now = Date.now();
  const hit = cache.get(key);
  if (hit && hit.reuseUntil > now) {
    // LRU: move to the newest position.
    cache.delete(key);
    cache.set(key, hit);
    return hit.playback;
  }
  if (hit) cache.delete(key);

  const playback = provider.signedPlayback(
    { kind: 'asset', providerId: providerAssetId },
    ttlSeconds,
  );
  // Until the provider answers, assume the token starts now; corrected below from the real expiry.
  const entry: Entry = {
    playback,
    reuseUntil: now + ttlSeconds * 1000 * (1 - MIN_REMAINING_FRACTION),
  };
  cache.set(key, entry);
  while (cache.size > MAX_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
  try {
    const result = await playback;
    const lifetimeMs = result.expiresAt.getTime() - now;
    entry.reuseUntil = Math.min(
      entry.reuseUntil,
      result.expiresAt.getTime() - lifetimeMs * MIN_REMAINING_FRACTION,
    );
    return result;
  } catch (error) {
    if (cache.get(key) === entry) cache.delete(key);
    throw error;
  }
}
