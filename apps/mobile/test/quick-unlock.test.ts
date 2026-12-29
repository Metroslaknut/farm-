import { describe, expect, it, vi } from 'vitest';
import {
  AUTO_LOCK_KEY,
  biometricKind,
  changePin,
  checkNewPin,
  createQuickUnlockStore,
  DEVICE_BIO_KEY,
  DEVICE_KEY,
  DEVICE_PIN_KEY,
  disableBiometric,
  disableQuickUnlock,
  enableBiometric,
  enrollPin,
  shouldLock,
  unlockWithBiometric,
  unlockWithPin,
  verifyBiometricForLock,
  verifyPinForLock,
  type RequestClient,
} from '../src/auth/quick-unlock';
import { mustSignInAgain } from '../src/auth/mfa';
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
      biometric: false,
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

  it('"no more codes at sign-in" is remembered per account', async () => {
    const store = createQuickUnlockStore(fakeStore().store);
    expect(await store.mfaNoticeSeen('u1')).toBe(false);
    await store.markMfaNoticeSeen('u1');
    expect(await store.mfaNoticeSeen('u1')).toBe(true);
    expect(await store.mfaNoticeSeen('u2')).toBe(false);
  });

  it('without a secure store, quick unlock is simply not available', async () => {
    const store = createQuickUnlockStore(null);
    expect(store.available).toBe(false);
    await store.save(
      { deviceId: DEVICE_ID, userId: 'u1', displayName: '', biometric: false },
      'k'.repeat(43),
    );
    expect(await store.load()).toBeNull();
    expect(await store.offerSeen('u1')).toBe(true);
  });
});

describe('the administrator’s second step', () => {
  it('a wrong code is retried; an expired challenge or a locked account starts again', () => {
    expect(mustSignInAgain(new ApiError(401, 'INVALID_MFA_CODE'))).toBe(false);
    expect(mustSignInAgain(new ApiError(429, 'RATE_LIMITED'))).toBe(false);
    expect(mustSignInAgain(new Error('offline'))).toBe(false);
    for (const code of ['INVALID_TOKEN', 'INVALID_CREDENTIALS', 'ACCOUNT_SUSPENDED'])
      expect(mustSignInAgain(new ApiError(401, code)), code).toBe(true);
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

// ---- PR 3: Face ID / fingerprint, changing the PIN, the app lock

/** A secure store whose biometric-protected reads can be "cancelled" like the OS prompt. */
function bioStore() {
  const fake = fakeStore();
  const calls: { fn: string; key: string; options: unknown }[] = [];
  let cancel = false;
  const base = fake.store;
  fake.store.getItemAsync = async (key, o) => {
    calls.push({ fn: 'get', key, options: o });
    if (cancel && (o as { requireAuthentication?: boolean } | undefined)?.requireAuthentication)
      throw new Error('User canceled the authentication');
    return fake.data.get(key) ?? null;
  };
  const set = base.setItemAsync;
  fake.store.setItemAsync = async (key, value, o) => {
    calls.push({ fn: 'set', key, options: o });
    return set(key, value, o);
  };
  return { ...fake, calls, cancelPrompts: (v: boolean) => void (cancel = v) };
}

const okApi = (): RequestClient => ({
  request: vi.fn(async (_m: string, path: string) =>
    path === '/auth/devices' ? { device: { id: DEVICE_ID } } : undefined,
  ) as RequestClient['request'],
});

async function enrolledWithFace() {
  const fake = bioStore();
  const store = createQuickUnlockStore(fake.store);
  const api = okApi();
  await enrollPin(
    { api, store, randomBytes: random, user, platform: 'ios', deviceName: 'iPhone' },
    { pin: '482913', biometric: { prompt: 'Use Face ID to sign in to FARM+' } },
  );
  return { ...fake, store, api };
}

describe('Face ID / fingerprint', () => {
  it('setting up with it: a second, different key, kept behind the OS biometric check', async () => {
    const { api, data, calls, store } = await enrolledWithFace();
    const body = (vi.mocked(api.request).mock.calls[0]![2] as { body: Record<string, string> })
      .body;
    expect(body['biometricSecret']).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(body['biometricSecret']).toBe(data.get(DEVICE_BIO_KEY));
    const bioSet = calls.find((c) => c.fn === 'set' && c.key === DEVICE_BIO_KEY)!;
    expect(bioSet.options).toEqual({
      keychainAccessible: 6,
      requireAuthentication: true,
      authenticationPrompt: 'Use Face ID to sign in to FARM+',
    });
    // The PIN key is never saved behind the biometric check (the PIN alone must keep working).
    const pinSet = calls.find((c) => c.fn === 'set' && c.key === DEVICE_PIN_KEY)!;
    expect(pinSet.options).toEqual({ keychainAccessible: 6 });
    expect((await store.load())?.device.biometric).toBe(true);
  });

  it('if the phone will not keep the key, it is switched off on the server too and the PIN still works', async () => {
    const fake = bioStore();
    fake.store.setItemAsync = async (key, value, o) => {
      if ((o as { requireAuthentication?: boolean }).requireAuthentication)
        throw new Error('no biometrics');
      fake.data.set(key, value);
    };
    const store = createQuickUnlockStore(fake.store);
    const api = okApi();
    await enrollPin(
      { api, store, randomBytes: random, user, platform: 'android', deviceName: 'Pixel' },
      { pin: '482913', biometric: { prompt: 'p' } },
    );
    expect(vi.mocked(api.request).mock.calls[1]).toEqual([
      'PATCH',
      `/auth/devices/${DEVICE_ID}`,
      { body: { biometricSecret: null } },
    ]);
    expect((await store.load())?.device.biometric).toBe(false);
  });

  it('signing in: reads the key through the OS prompt and sends it as a biometric sign-in', async () => {
    const { store, data, calls } = await enrolledWithFace();
    const login = { status: 'authenticated' };
    const publicApi: RequestClient = {
      request: vi.fn(async () => login) as RequestClient['request'],
    };
    expect(await unlockWithBiometric({ publicApi, store }, 'Use Face ID')).toEqual({
      kind: 'signed_in',
      response: login,
    });
    expect(vi.mocked(publicApi.request).mock.calls[0]).toEqual([
      'POST',
      '/auth/device-login',
      { body: { method: 'biometric', deviceId: DEVICE_ID, secret: data.get(DEVICE_BIO_KEY) } },
    ]);
    const read = calls.find((c) => c.fn === 'get' && c.key === DEVICE_BIO_KEY)!;
    expect(read.options).toMatchObject({
      requireAuthentication: true,
      authenticationPrompt: 'Use Face ID',
    });
  });

  it('cancelled or failed at the OS prompt: back to the PIN, nothing is sent', async () => {
    const { store, cancelPrompts } = await enrolledWithFace();
    cancelPrompts(true);
    const publicApi: RequestClient = { request: vi.fn() as RequestClient['request'] };
    expect(await unlockWithBiometric({ publicApi, store }, 'p')).toEqual({ kind: 'cancelled' });
    expect(await verifyBiometricForLock(store, 'p')).toBe(false);
    expect(publicApi.request).not.toHaveBeenCalled();
  });

  it('not turned on here: never prompts', async () => {
    const { store } = await enrolled();
    const publicApi: RequestClient = { request: vi.fn() as RequestClient['request'] };
    expect(await unlockWithBiometric({ publicApi, store }, 'p')).toEqual({ kind: 'cancelled' });
    expect(await verifyBiometricForLock(store, 'p')).toBe(false);
  });

  it('turning it on later needs the current PIN; a wrong PIN changes nothing', async () => {
    const fake = bioStore();
    const store = createQuickUnlockStore(fake.store);
    await enrollPin(
      { api: okApi(), store, randomBytes: random, user, platform: 'ios', deviceName: 'x' },
      { pin: '482913' },
    );
    const wrong: RequestClient = {
      request: vi.fn(async () => {
        throw new ApiError(401, 'INVALID_PIN', [{ path: 'remainingAttempts', message: '4' }]);
      }) as RequestClient['request'],
    };
    expect(
      await enableBiometric(
        { api: wrong, store, randomBytes: random },
        { currentPin: '000001', prompt: 'p' },
      ),
    ).toEqual({ kind: 'wrong', remaining: 4 });
    expect(fake.data.has(DEVICE_BIO_KEY)).toBe(false);

    const api = okApi();
    expect(
      await enableBiometric(
        { api, store, randomBytes: random },
        { currentPin: '482913', prompt: 'p' },
      ),
    ).toEqual({ kind: 'ok' });
    const body = (vi.mocked(api.request).mock.calls[0]![2] as { body: Record<string, string> })
      .body;
    expect(body).toEqual({ biometricSecret: fake.data.get(DEVICE_BIO_KEY), currentPin: '482913' });
    expect((await store.load())?.device.biometric).toBe(true);
  });

  it('turning it off: server and phone; the PIN key stays', async () => {
    const { store, data } = await enrolledWithFace();
    const api = okApi();
    await disableBiometric({ api, store });
    expect(vi.mocked(api.request).mock.calls[0]).toEqual([
      'PATCH',
      `/auth/devices/${DEVICE_ID}`,
      { body: { biometricSecret: null } },
    ]);
    expect(data.has(DEVICE_BIO_KEY)).toBe(false);
    expect(data.has(DEVICE_PIN_KEY)).toBe(true);
    expect((await store.load())?.device.biometric).toBe(false);
  });

  it('forgetting the device removes the biometric key too', async () => {
    const { store, data } = await enrolledWithFace();
    await store.clear();
    expect(data.has(DEVICE_BIO_KEY)).toBe(false);
  });

  it('names the check the way the phone does', () => {
    expect(biometricKind('ios', [2])).toBe('faceId');
    expect(biometricKind('ios', [1])).toBe('touchId');
    expect(biometricKind('android', [1])).toBe('fingerprint');
    expect(biometricKind('android', [2])).toBe('face');
    expect(biometricKind('android', [1, 2])).toBe('biometric');
    expect(biometricKind('ios', [])).toBe('biometric');
  });
});

describe('changing the PIN and the app lock', () => {
  it('a new PIN is sent with the current one; the device keys stay', async () => {
    const { store, data } = await enrolled();
    const keyBefore = data.get(DEVICE_PIN_KEY);
    const api = okApi();
    expect(await changePin({ api, store }, { currentPin: '482913', newPin: '305718' })).toEqual({
      kind: 'ok',
    });
    expect(vi.mocked(api.request).mock.calls[0]).toEqual([
      'PATCH',
      `/auth/devices/${DEVICE_ID}`,
      { body: { newPin: '305718', currentPin: '482913' } },
    ]);
    expect(data.get(DEVICE_PIN_KEY)).toBe(keyBefore);
  });

  it('the lock checks the PIN with the API (device key + PIN), no sign-in', async () => {
    const { store, data } = await enrolled();
    const api = okApi();
    expect(await verifyPinForLock({ api, store }, '482913')).toEqual({ kind: 'ok' });
    expect(vi.mocked(api.request).mock.calls[0]).toEqual([
      'POST',
      `/auth/devices/${DEVICE_ID}/verify`,
      { body: { secret: data.get(DEVICE_PIN_KEY), pin: '482913' } },
    ]);
    const revoked: RequestClient = {
      request: vi.fn(async () => {
        throw new ApiError(401, 'INVALID_CREDENTIALS');
      }) as RequestClient['request'],
    };
    expect(await verifyPinForLock({ api: revoked, store }, '482913')).toEqual({ kind: 'reset' });
    expect(data.has(DEVICE_PIN_KEY)).toBe(false);
  });

  it('locks after the chosen time in the background; never when set to never', () => {
    const t0 = 1_000_000;
    expect(shouldLock(t0, t0 + 4 * 60_000, 5)).toBe(false);
    expect(shouldLock(t0, t0 + 5 * 60_000, 5)).toBe(true);
    expect(shouldLock(t0, t0, 0)).toBe(true);
    expect(shouldLock(t0, t0 + 999 * 60_000, null)).toBe(false);
    expect(shouldLock(null, t0, 0)).toBe(false);
  });

  it('remembers the lock time; 5 minutes by default; unknown values fall back to it', async () => {
    const fake = fakeStore();
    const store = createQuickUnlockStore(fake.store);
    expect(await store.getAutoLock()).toBe(5);
    await store.setAutoLock(null);
    expect(fake.data.get(AUTO_LOCK_KEY)).toBe('never');
    expect(await store.getAutoLock()).toBeNull();
    await store.setAutoLock(0);
    expect(await store.getAutoLock()).toBe(0);
    fake.data.set(AUTO_LOCK_KEY, '7');
    expect(await store.getAutoLock()).toBe(5);
  });
});
