import { describe, expect, it, vi } from 'vitest';
import {
  DEVICE_KEY,
  DEVICE_PIN_KEY,
  checkNewPin,
  createQuickUnlockStore,
  disableQuickUnlock,
  enrollPin,
  unlockWithPin,
  type RequestClient,
} from '../src/auth/quick-unlock';
import type { SecureStoreLike } from '../src/auth/token-storage';

function fakeStore() {
  const data = new Map<string, string>();
  const options: unknown[] = [];
  const store: SecureStoreLike = {
    WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
    isAvailableAsync: async () => true,
    getItemAsync: async (key, o) => (options.push(o), data.get(key) ?? null),
    setItemAsync: async (key, value, o) => void (options.push(o), data.set(key, value)),
    deleteItemAsync: async (key, o) => void (options.push(o), data.delete(key)),
  };
  return { store, data, options };
}

class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly details?: { path: string; message: string }[],
  ) {
    super(code);
  }
}

const DEVICE_ID = 'a'.repeat(24);
const random = (count: number) => new Uint8Array(count).fill(7);
const user = { id: 'u1', displayName: 'Somchai' };

async function enrolled() {
  const fake = fakeStore();
  const store = createQuickUnlockStore(fake.store);
  const api: RequestClient = {
    request: vi.fn(async () => ({ device: { id: DEVICE_ID } })) as RequestClient['request'],
  };
  await enrollPin(
    { api, store, randomBytes: random, user, platform: 'ios', deviceName: 'Somchai’s iPhone' },
    { pin: '482913' },
  );
  return { ...fake, store, api };
}

describe('new PIN rules', () => {
  it('6 digits, not easy to guess, the same twice', () => {
    expect(checkNewPin('48291')).toBe('length');
    expect(checkNewPin('48291a')).toBe('length');
    for (const weak of ['000000', '123456', '654321', '121212', '123123'])
      expect(checkNewPin(weak), weak).toBe('weak');
    expect(checkNewPin('482913')).toBeNull();
    expect(checkNewPin('482913', '482914')).toBe('mismatch');
    expect(checkNewPin('482913', '482913')).toBeNull();
  });
});

describe('setting up a PIN', () => {
  it('registers the phone with a random device key and keeps only the id and key (never the PIN)', async () => {
    const { api, data, options, store } = await enrolled();
    const [method, path, opts] = vi.mocked(api.request).mock.calls[0]!;
    expect([method, path]).toEqual(['POST', '/auth/devices']);
    const body = (opts as { body: Record<string, string> }).body;
    expect(body).toMatchObject({ platform: 'ios', name: 'Somchai’s iPhone', pin: '482913' });
    expect(body['pinSecret']).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(body).not.toHaveProperty('password');

    expect(data.get(DEVICE_PIN_KEY)).toBe(body['pinSecret']);
    expect(JSON.parse(data.get(DEVICE_KEY)!)).toEqual({
      deviceId: DEVICE_ID,
      userId: 'u1',
      displayName: 'Somchai',
    });
    expect([...data.values()].join()).not.toContain('482913');
    // Keychain / Keystore, this device only, never in backups.
    for (const o of options) expect(o).toEqual({ keychainAccessible: 6 });
    expect((await store.load())?.device.deviceId).toBe(DEVICE_ID);
  });

  it('sends the password only when given (sign-in too old)', async () => {
    const store = createQuickUnlockStore(fakeStore().store);
    const api: RequestClient = {
      request: vi.fn(async () => ({ device: { id: DEVICE_ID } })) as RequestClient['request'],
    };
    await enrollPin(
      { api, store, randomBytes: random, user, platform: 'android', deviceName: '' },
      { pin: '482913', password: 'secret pass' },
    );
    const body = (vi.mocked(api.request).mock.calls[0]![2] as { body: Record<string, string> })
      .body;
    expect(body).toMatchObject({ password: 'secret pass', name: 'android' });
  });

  it('keeps nothing when the API refuses', async () => {
    const fake = fakeStore();
    const store = createQuickUnlockStore(fake.store);
    const api: RequestClient = {
      request: vi.fn(async () => {
        throw new ApiError(403, 'RECENT_SIGN_IN_REQUIRED');
      }) as RequestClient['request'],
    };
    await expect(
      enrollPin(
        { api, store, randomBytes: random, user, platform: 'ios', deviceName: 'x' },
        { pin: '482913' },
      ),
    ).rejects.toMatchObject({ code: 'RECENT_SIGN_IN_REQUIRED' });
    expect(fake.data.size).toBe(0);
  });
});

describe('signing in with the PIN', () => {
  const answering = (impl: () => Promise<unknown>): RequestClient => ({
    request: vi.fn(impl) as RequestClient['request'],
  });

  it('sends the device id, its key and the PIN', async () => {
    const { store, data } = await enrolled();
    const login = { status: 'authenticated', tokens: {}, user };
    const publicApi = answering(async () => login);
    expect(await unlockWithPin({ publicApi, store }, '482913')).toEqual({
      kind: 'signed_in',
      response: login,
    });
    expect(vi.mocked(publicApi.request).mock.calls[0]).toEqual([
      'POST',
      '/auth/device-login',
      {
        body: {
          method: 'pin',
          deviceId: DEVICE_ID,
          secret: data.get(DEVICE_PIN_KEY),
          pin: '482913',
        },
      },
    ]);
  });

  it('wrong PIN: how many tries are left', async () => {
    const { store } = await enrolled();
    const publicApi = answering(async () => {
      throw new ApiError(401, 'INVALID_PIN', [{ path: 'remainingAttempts', message: '3' }]);
    });
    expect(await unlockWithPin({ publicApi, store }, '305718')).toEqual({
      kind: 'wrong',
      remaining: 3,
    });
  });

  it('locked: until when', async () => {
    const { store } = await enrolled();
    const until = '2026-12-01T03:15:00.000Z';
    const publicApi = answering(async () => {
      throw new ApiError(429, 'DEVICE_LOCKED', [{ path: 'lockedUntil', message: until }]);
    });
    expect(await unlockWithPin({ publicApi, store }, '305718')).toEqual({
      kind: 'locked',
      until: new Date(until),
    });
  });

  it('no longer valid on the server: forgets the device key here', async () => {
    const { store, data } = await enrolled();
    const publicApi = answering(async () => {
      throw new ApiError(401, 'INVALID_CREDENTIALS');
    });
    expect(await unlockWithPin({ publicApi, store }, '482913')).toEqual({ kind: 'reset' });
    expect(data.has(DEVICE_KEY) || data.has(DEVICE_PIN_KEY)).toBe(false);
    expect(await unlockWithPin({ publicApi, store }, '482913')).toEqual({ kind: 'not_enrolled' });
  });

  it('offline or rate limited: the error goes up and nothing is forgotten', async () => {
    const { store, data } = await enrolled();
    for (const error of [
      new TypeError('Network request failed'),
      new ApiError(429, 'RATE_LIMITED'),
    ]) {
      const publicApi = answering(async () => {
        throw error;
      });
      await expect(unlockWithPin({ publicApi, store }, '482913')).rejects.toBe(error);
    }
    expect(data.has(DEVICE_PIN_KEY)).toBe(true);
  });
});

describe('the store', () => {
  it('ignores damaged or foreign data', async () => {
    const fake = fakeStore();
    const store = createQuickUnlockStore(fake.store);
    fake.data.set(DEVICE_PIN_KEY, 'x'.repeat(43));
    for (const raw of ['not json', '{}', JSON.stringify({ deviceId: 'nope', userId: 'u1' })]) {
      fake.data.set(DEVICE_KEY, raw);
      expect(await store.load(), raw).toBeNull();
    }
    fake.data.set(DEVICE_KEY, JSON.stringify({ deviceId: DEVICE_ID, userId: 'u1' }));
    fake.data.set(DEVICE_PIN_KEY, 'short');
    expect(await store.load()).toBeNull();
  });

  it('the offer is remembered per account', async () => {
    const store = createQuickUnlockStore(fakeStore().store);
    expect(await store.offerSeen('u1')).toBe(false);
    await store.markOfferSeen('u1');
    expect(await store.offerSeen('u1')).toBe(true);
    expect(await store.offerSeen('u2')).toBe(false);
  });

  it('without a secure store, quick unlock is simply not available', async () => {
    const store = createQuickUnlockStore(null);
    expect(store.available).toBe(false);
    await store.save({ deviceId: DEVICE_ID, userId: 'u1', displayName: '' }, 'k'.repeat(43));
    expect(await store.load()).toBeNull();
    expect(await store.offerSeen('u1')).toBe(true);
  });
});

describe('turning it off', () => {
  it('removes the device on the server and forgets the key; offline still forgets it here', async () => {
    const { store, data } = await enrolled();
    const api: RequestClient = {
      request: vi.fn(async () => undefined) as RequestClient['request'],
    };
    await disableQuickUnlock({ api, store });
    expect(vi.mocked(api.request).mock.calls[0]).toEqual(['DELETE', `/auth/devices/${DEVICE_ID}`]);
    expect(data.has(DEVICE_PIN_KEY)).toBe(false);

    const again = await enrolled();
    const offline: RequestClient = {
      request: vi.fn(async () => {
        throw new TypeError('Network request failed');
      }) as RequestClient['request'],
    };
    await disableQuickUnlock({ api: offline, store: again.store });
    expect(again.data.has(DEVICE_PIN_KEY)).toBe(false);
  });
});
