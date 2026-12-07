import { describe, expect, it, vi } from 'vitest';
import { ApiClientError, createApiClient } from '@farmplus/api-client';

/** A fetch that never answers until its signal aborts (a hung API). */
const hangingFetch = ((_url: string, init?: RequestInit) =>
  new Promise<Response>((_resolve, reject) => {
    if (init?.signal?.aborted) reject(init.signal.reason);
    init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true });
  })) as unknown as typeof fetch;

describe('api-client', () => {
  it('turns a 2xx body that is not JSON into an ApiClientError', async () => {
    const api = createApiClient({
      baseUrl: '',
      fetch: (async () =>
        new Response('<html>proxy page</html>', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        })) as unknown as typeof fetch,
    });
    const error = await api.request('GET', '/anything').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiClientError);
    expect((error as ApiClientError).status).toBe(200);
  });

  it('gives up after the timeout with an ApiClientError and no status', async () => {
    const api = createApiClient({ baseUrl: '', fetch: hangingFetch, timeoutMs: 20 });
    const error = await api.request('GET', '/slow').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiClientError);
    expect((error as ApiClientError).status).toBeUndefined();
    expect((error as ApiClientError).code).toBe('TIMEOUT');
  });

  it("a per-request timeout overrides the client's, and the caller's own abort is passed through", async () => {
    const api = createApiClient({ baseUrl: '', fetch: hangingFetch, timeoutMs: 60_000 });
    const timedOut = await api.request('GET', '/slow', { timeoutMs: 20 }).catch((e: unknown) => e);
    expect((timedOut as ApiClientError).code).toBe('TIMEOUT');

    const controller = new AbortController();
    const pending = api.request('GET', '/slow', { signal: controller.signal });
    controller.abort(new DOMException('stop', 'AbortError'));
    const aborted = await pending.catch((e: unknown) => e);
    expect(aborted).not.toBeInstanceOf(ApiClientError);
    expect((aborted as DOMException).name).toBe('AbortError');
  });

  it('works without AbortSignal.any (fallback timer)', async () => {
    const original = (AbortSignal as { any?: unknown }).any;
    (AbortSignal as { any?: unknown }).any = undefined;
    try {
      const api = createApiClient({ baseUrl: '', fetch: hangingFetch, timeoutMs: 20 });
      const error = await api.request('GET', '/slow').catch((e: unknown) => e);
      expect((error as ApiClientError).code).toBe('TIMEOUT');
    } finally {
      (AbortSignal as { any?: unknown }).any = original;
    }
  });

  it('still refreshes once on 401 and retries', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { code: 'UNAUTHORIZED', message: 'x' } }), {
          status: 401,
        }),
      )
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    const onUnauthorized = vi.fn().mockResolvedValue(true);
    const api = createApiClient({
      baseUrl: '',
      fetch: fetchMock as unknown as typeof fetch,
      getAccessToken: () => 'token',
      onUnauthorized,
    });
    await expect(api.request('GET', '/me')).resolves.toEqual({ ok: true });
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect((fetchMock.mock.calls[0]?.[1] as RequestInit).signal).toBeInstanceOf(AbortSignal);
  });
});
