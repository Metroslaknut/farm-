import { DEVICE_UNLOCK, type DeviceDTO, type LoginResponse } from '@farmplus/shared-types';
import { isWeakPin } from '@farmplus/validation';
import { base64url } from './oauth';
import type { SecureStoreLike } from './token-storage';

/**
 * Device quick unlock: after a normal sign-in, the user sets a 6-digit PIN and this phone is registered with the API.
 * Next time, the PIN signs in on this phone only. The PIN is never stored on the phone: only the device id and a random
 * device key (Keychain / Keystore, this device only), which the API needs together with the PIN.
 * Design and threat model: docs/architecture/auth.md, "Device quick unlock".
 *
 * Pure logic with injected bindings (tested in test/quick-unlock.test.ts); the Expo bindings are in quick-unlock-native.ts.
 */

export interface EnrolledDevice {
  deviceId: string;
  userId: string;
  /** Shown on the PIN screen ("Welcome back, …"). */
  displayName: string;
}

export interface QuickUnlockStore {
  /** False where there is no secure store (Expo web): quick unlock is then not offered at all. */
  readonly available: boolean;
  load(): Promise<{ device: EnrolledDevice; pinSecret: string } | null>;
  save(device: EnrolledDevice, pinSecret: string): Promise<void>;
  clear(): Promise<void>;
  /** The "sign in faster next time" offer is shown once per account on this phone. */
  offerSeen(userId: string): Promise<boolean>;
  markOfferSeen(userId: string): Promise<void>;
}

export const DEVICE_KEY = 'farmplus.device';
export const DEVICE_PIN_KEY = 'farmplus.device.pin_key';
const offerKey = (userId: string) => `farmplus.device.offer.${userId.replace(/[^A-Za-z0-9]/g, '')}`;
const SECRET = /^[A-Za-z0-9_-]{43}$/;

export function createQuickUnlockStore(store: SecureStoreLike | null): QuickUnlockStore {
  if (!store) {
    return {
      available: false,
      load: async () => null,
      save: async () => undefined,
      clear: async () => undefined,
      offerSeen: async () => true,
      markOfferSeen: async () => undefined,
    };
  }
  const options = { keychainAccessible: store.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
  const read = (key: string) => store.getItemAsync(key, options).catch(() => null);
  const clear = async () => {
    await Promise.all(
      [DEVICE_KEY, DEVICE_PIN_KEY].map((k) =>
        store.deleteItemAsync(k, options).catch(() => undefined),
      ),
    );
  };
  return {
    available: true,
    async load() {
      const [raw, pinSecret] = await Promise.all([read(DEVICE_KEY), read(DEVICE_PIN_KEY)]);
      if (!raw || !pinSecret || !SECRET.test(pinSecret)) return null;
      try {
        const device = JSON.parse(raw) as Partial<EnrolledDevice>;
        if (
          typeof device.deviceId !== 'string' ||
          !/^[0-9a-f]{24}$/.test(device.deviceId) ||
          typeof device.userId !== 'string'
        )
          return null;
        return {
          device: {
            deviceId: device.deviceId,
            userId: device.userId,
            displayName: typeof device.displayName === 'string' ? device.displayName : '',
          },
          pinSecret,
        };
      } catch {
        return null;
      }
    },
    async save(device, pinSecret) {
      await store.setItemAsync(DEVICE_PIN_KEY, pinSecret, options);
      await store.setItemAsync(DEVICE_KEY, JSON.stringify(device), options);
    },
    clear,
    offerSeen: async (userId) => (await read(offerKey(userId))) === '1',
    markOfferSeen: (userId) =>
      store.setItemAsync(offerKey(userId), '1', options).catch(() => undefined),
  };
}

// ---- PIN rules (the API checks them too)

export type PinProblem = 'length' | 'weak' | 'mismatch';

/** A new PIN: 6 digits, not easy to guess, typed the same twice. */
export function checkNewPin(pin: string, confirm?: string): PinProblem | null {
  if (!new RegExp(`^\\d{${DEVICE_UNLOCK.pinLength}}$`).test(pin)) return 'length';
  if (isWeakPin(pin)) return 'weak';
  if (confirm !== undefined && confirm !== pin) return 'mismatch';
  return null;
}

// ---- API calls

/** The part of the shared API client used here (signed-in `api` or `publicApi`). */
export interface RequestClient {
  request<T>(
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    path: string,
    options?: { body?: unknown },
  ): Promise<T>;
}

interface ApiErrorLike {
  status?: number;
  code?: string;
  details?: { path: string; message: string }[];
}
const apiError = (e: unknown): ApiErrorLike =>
  e && typeof e === 'object' ? (e as ApiErrorLike) : {};
const detail = (e: ApiErrorLike, path: string) => e.details?.find((d) => d.path === path)?.message;

/**
 * Register this phone and keep its device key. `password` is needed when the sign-in is more than a few minutes old
 * (the API answers `RECENT_SIGN_IN_REQUIRED`).
 */
export async function enrollPin(
  deps: {
    api: RequestClient;
    store: QuickUnlockStore;
    randomBytes: (count: number) => Uint8Array;
    user: { id: string; displayName: string };
    platform: 'ios' | 'android';
    deviceName: string;
  },
  input: { pin: string; password?: string },
): Promise<DeviceDTO> {
  const pinSecret = base64url(deps.randomBytes(32));
  const res = await deps.api.request<{ device: DeviceDTO }>('POST', '/auth/devices', {
    body: {
      name: deps.deviceName.slice(0, 60) || deps.platform,
      platform: deps.platform,
      pinSecret,
      pin: input.pin,
      ...(input.password ? { password: input.password } : {}),
    },
  });
  await deps.store.save(
    { deviceId: res.device.id, userId: deps.user.id, displayName: deps.user.displayName },
    pinSecret,
  );
  return res.device;
}

export type UnlockResult =
  | { kind: 'signed_in'; response: LoginResponse }
  /** Wrong PIN; `remaining` tries before the device is locked for a while. */
  | { kind: 'wrong'; remaining: number }
  | { kind: 'locked'; until: Date | null }
  /** Quick unlock no longer works here (removed, password changed, too many wrong PINs): local data was cleared. */
  | { kind: 'reset' }
  | { kind: 'not_enrolled' };

export async function unlockWithPin(
  deps: { publicApi: RequestClient; store: QuickUnlockStore },
  pin: string,
): Promise<UnlockResult> {
  const local = await deps.store.load();
  if (!local) return { kind: 'not_enrolled' };
  try {
    const response = await deps.publicApi.request<LoginResponse>('POST', '/auth/device-login', {
      body: { method: 'pin', deviceId: local.device.deviceId, secret: local.pinSecret, pin },
    });
    return { kind: 'signed_in', response };
  } catch (e) {
    const err = apiError(e);
    if (err.code === 'INVALID_PIN') {
      const remaining = Number(detail(err, 'remainingAttempts'));
      return { kind: 'wrong', remaining: Number.isFinite(remaining) ? remaining : 0 };
    }
    if (err.code === 'DEVICE_LOCKED') {
      const until = new Date(detail(err, 'lockedUntil') ?? '');
      return { kind: 'locked', until: Number.isNaN(until.getTime()) ? null : until };
    }
    if (err.code === 'INVALID_CREDENTIALS') {
      await deps.store.clear();
      return { kind: 'reset' };
    }
    throw e; // offline, rate limited, server error: shown as is, nothing cleared
  }
}

/** Turn quick unlock off on this phone: tell the API (best effort) and forget the device key. */
export async function disableQuickUnlock(deps: {
  api: RequestClient;
  store: QuickUnlockStore;
}): Promise<void> {
  const local = await deps.store.load();
  if (local) {
    await deps.api
      .request('DELETE', `/auth/devices/${local.device.deviceId}`)
      .catch(() => undefined); // already removed on the server, or offline: the local key goes anyway
  }
  await deps.store.clear();
}
