import { afterEach, describe, expect, it, vi } from 'vitest';
import { cachedAssetPlayback } from '../src/modules/media/playback-cache';
import { MockVideoProvider, ProviderError } from '../src/modules/media/provider';

const TTL = 3600;

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const provider = () => {
  const p = new MockVideoProvider('playback-cache-test-secret');
  return { p, sign: vi.spyOn(p, 'signedPlayback') };
};

describe('signed playback cache', () => {
  it('asks the provider once per asset, also for concurrent requests', async () => {
    const { p, sign } = provider();
    const urls = await Promise.all(
      Array.from({ length: 20 }, () => cachedAssetPlayback(p, 'asset-1', TTL)),
    );
    expect(new Set(urls.map((u) => u.url)).size).toBe(1);
    await cachedAssetPlayback(p, 'asset-1', TTL);
    expect(sign).toHaveBeenCalledTimes(1);
    await cachedAssetPlayback(p, 'asset-2', TTL);
    expect(sign).toHaveBeenCalledTimes(2);
  });

  it('never hands out a URL in the last quarter of its token lifetime', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-01T00:00:00Z'));
    const { p, sign } = provider();
    const first = await cachedAssetPlayback(p, 'asset-1', TTL);

    vi.setSystemTime(new Date('2026-12-01T00:44:00Z')); // 16 minutes left: still reused
    const reused = await cachedAssetPlayback(p, 'asset-1', TTL);
    expect(reused.url).toBe(first.url);
    expect(reused.expiresAt.getTime() - Date.now()).toBeGreaterThanOrEqual(15 * 60_000);
    expect(sign).toHaveBeenCalledTimes(1);

    vi.setSystemTime(new Date('2026-12-01T00:46:00Z')); // 14 minutes left: a fresh token
    const fresh = await cachedAssetPlayback(p, 'asset-1', TTL);
    expect(fresh.url).not.toBe(first.url);
    expect(fresh.expiresAt.getTime()).toBe(Date.now() + TTL * 1000);
    expect(sign).toHaveBeenCalledTimes(2);
  });

  it('does not cache a provider failure', async () => {
    const { p, sign } = provider();
    sign.mockRejectedValueOnce(new ProviderError('down'));
    await expect(cachedAssetPlayback(p, 'asset-1', TTL)).rejects.toBeInstanceOf(ProviderError);
    await expect(cachedAssetPlayback(p, 'asset-1', TTL)).resolves.toMatchObject({
      url: expect.stringContaining('asset-1'),
    });
    expect(sign).toHaveBeenCalledTimes(2);
  });

  it('keeps one cache per provider instance', async () => {
    const a = provider();
    const b = provider();
    await cachedAssetPlayback(a.p, 'asset-1', TTL);
    await cachedAssetPlayback(b.p, 'asset-1', TTL);
    expect(a.sign).toHaveBeenCalledTimes(1);
    expect(b.sign).toHaveBeenCalledTimes(1);
  });
});
