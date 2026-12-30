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
  /** Face ID / fingerprint is on: a second key is kept that the phone releases only after its own check. */
  biometric: boolean;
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
  /** "No more codes at sign-in" is shown once per account on this phone. */
  mfaNoticeSeen(userId: string): Promise<boolean>;
  markMfaNoticeSeen(userId: string): Promise<void>;
  /** Saved with `requireAuthentication`: the OS asks for Face ID / fingerprint before it can be read again. */
  saveBiometricKey(secret: string, prompt: string): Promise<void>;
  /** Shows the OS biometric prompt. Null when cancelled, failed, or the key no longer works (faces changed). */
  readBiometricKey(prompt: string): Promise<string | null>;
  clearBiometricKey(): Promise<void>;
  /** Minutes in the background before the app asks for the PIN / face again (0 = at once, null = never). */
  getAutoLock(): Promise<AutoLock>;
  setAutoLock(value: AutoLock): Promise<void>;
}

export type AutoLock = 0 | 1 | 5 | 15 | null;
export const AUTO_LOCK_OPTIONS: readonly AutoLock[] = [0, 1, 5, 15, null];
export const DEFAULT_AUTO_LOCK: AutoLock = 5;

/** Lock again when the app comes back after at least that many minutes in the background. */
export function shouldLock(
  backgroundSince: number | null,
  now: number,
  autoLock: AutoLock,
): boolean {
  if (autoLock === null || backgroundSince === null) return false;
  return now - backgroundSince >= autoLock * 60_000;
}

/** How the phone's biometric check is called, for labels ("Face ID", "Touch ID", "fingerprint"…). */
export type BiometricKind = 'faceId' | 'touchId' | 'face' | 'fingerprint' | 'biometric';
/** `types`: expo-local-authentication AuthenticationType values (1 fingerprint, 2 face, 3 iris). */
export function biometricKind(
  platform: 'ios' | 'android',
  types: readonly number[],
): BiometricKind {
  const face = types.includes(2);
  const finger = types.includes(1);
  if (platform === 'ios') return face ? 'faceId' : finger ? 'touchId' : 'biometric';
  if (face && !finger) return 'face';
  if (finger && !face) return 'fingerprint';
  return 'biometric';
}

export const DEVICE_KEY = 'farmplus.device';
export const DEVICE_PIN_KEY = 'farmplus.device.pin_key';
export const DEVICE_BIO_KEY = 'farmplus.device.bio_key';
export const AUTO_LOCK_KEY = 'farmplus.device.auto_lock';
const mfaNoticeKey = (userId: string) => `farmplus.mfa_notice.${userId}`;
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
      mfaNoticeSeen: async () => true,
      markMfaNoticeSeen: async () => undefined,
      saveBiometricKey: async () => undefined,
      readBiometricKey: async () => null,
      clearBiometricKey: async () => undefined,
      getAutoLock: async () => null,
      setAutoLock: async () => undefined,
    };
  }
  const options = { keychainAccessible: store.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
  const read = (key: string) => store.getItemAsync(key, options).catch(() => null);
  const clear = async () => {
    await Promise.all(
      [DEVICE_KEY, DEVICE_PIN_KEY, DEVICE_BIO_KEY].map((k) =>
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
            biometric: device.biometric === true,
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
    mfaNoticeSeen: async (userId) => (await read(mfaNoticeKey(userId))) === '1',
    markMfaNoticeSeen: (userId) =>
      store.setItemAsync(mfaNoticeKey(userId), '1', options).catch(() => undefined),
    saveBiometricKey: (secret, prompt) =>
      store.setItemAsync(DEVICE_BIO_KEY, secret, {
        ...options,
        requireAuthentication: true,
        authenticationPrompt: prompt,
      }),
    async readBiometricKey(prompt) {
      const value = await store
        .getItemAsync(DEVICE_BIO_KEY, {
          ...options,
          requireAuthentication: true,
          authenticationPrompt: prompt,
        })
        .catch(() => null);
      return value && SECRET.test(value) ? value : null;
    },
    clearBiometricKey: () => store.deleteItemAsync(DEVICE_BIO_KEY, options).catch(() => undefined),
    async getAutoLock() {
      const raw = await read(AUTO_LOCK_KEY);
      if (raw === 'never') return null;
      const n = Number(raw);
      return raw !== null && (AUTO_LOCK_OPTIONS as readonly unknown[]).includes(n)
        ? (n as AutoLock)
        : DEFAULT_AUTO_LOCK;
    },
    setAutoLock: (value) =>
      store
        .setItemAsync(AUTO_LOCK_KEY, value === null ? 'never' : String(value), options)
        .catch(() => undefined),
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
 * (the API answers `RECENT_SIGN_IN_REQUIRED`). With `biometric`, a second key is created for Face ID / fingerprint.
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
  input: { pin: string; password?: string; biometric?: { prompt: string } },
): Promise<DeviceDTO> {
  const pinSecret = base64url(deps.randomBytes(32));
  const biometricSecret = input.biometric ? base64url(deps.randomBytes(32)) : undefined;
  const res = await deps.api.request<{ device: DeviceDTO }>('POST', '/auth/devices', {
    body: {
      name: deps.deviceName.slice(0, 60) || deps.platform,
      platform: deps.platform,
      pinSecret,
      pin: input.pin,
      ...(biometricSecret ? { biometricSecret } : {}),
      ...(input.password ? { password: input.password } : {}),
    },
  });
  let biometric = false;
  if (biometricSecret && input.biometric) {
    biometric = await deps.store
      .saveBiometricKey(biometricSecret, input.biometric.prompt)
      .then(() => true)
      .catch(() => false);
    // The phone would not keep the key: switch it off on the server too (the PIN still works).
    if (!biometric)
      await deps.api
        .request('PATCH', `/auth/devices/${res.device.id}`, { body: { biometricSecret: null } })
        .catch(() => undefined);
  }
  await deps.store.save(
    {
      deviceId: res.device.id,
      userId: deps.user.id,
      displayName: deps.user.displayName,
      biometric,
    },
    pinSecret,
  );
  return res.device;
}

/** Outcomes the PIN or face screens show; anything else (offline, rate limited) is thrown as is. */
export type DeviceProblem =
  /** Wrong PIN; `remaining` tries before the device is locked for a while. */
  | { kind: 'wrong'; remaining: number }
  | { kind: 'locked'; until: Date | null }
  /** Quick unlock no longer works here (removed, password changed, too many wrong PINs): local data was cleared. */
  | { kind: 'reset' };

async function deviceProblem(e: unknown, store: QuickUnlockStore): Promise<DeviceProblem> {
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
    await store.clear();
    return { kind: 'reset' };
  }
  throw e; // offline, rate limited, server error: shown as is, nothing cleared
}

export type UnlockResult =
  | { kind: 'signed_in'; response: LoginResponse }
  | DeviceProblem
  | { kind: 'not_enrolled' }
  /** Face ID / fingerprint was cancelled, failed, or no longer works on this phone: use the PIN. */
  | { kind: 'cancelled' };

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
    return deviceProblem(e, deps.store);
  }
}

/** Sign in with Face ID / fingerprint: the phone releases the biometric key after its own check (OS prompt). */
export async function unlockWithBiometric(
  deps: { publicApi: RequestClient; store: QuickUnlockStore },
  prompt: string,
): Promise<UnlockResult> {
  const local = await deps.store.load();
  if (!local) return { kind: 'not_enrolled' };
  if (!local.device.biometric) return { kind: 'cancelled' };
  const secret = await deps.store.readBiometricKey(prompt);
  if (!secret) return { kind: 'cancelled' };
  try {
    const response = await deps.publicApi.request<LoginResponse>('POST', '/auth/device-login', {
      body: { method: 'biometric', deviceId: local.device.deviceId, secret },
    });
    return { kind: 'signed_in', response };
  } catch (e) {
    return deviceProblem(e, deps.store);
  }
}

/** Turn Face ID / fingerprint on for this phone; changing how it unlocks needs the current PIN. */
export async function enableBiometric(
  deps: { api: RequestClient; store: QuickUnlockStore; randomBytes: (count: number) => Uint8Array },
  input: { currentPin: string; prompt: string },
): Promise<{ kind: 'ok' } | DeviceProblem | { kind: 'not_enrolled' } | { kind: 'cancelled' }> {
  const local = await deps.store.load();
  if (!local) return { kind: 'not_enrolled' };
  const secret = base64url(deps.randomBytes(32));
  try {
    await deps.api.request('PATCH', `/auth/devices/${local.device.deviceId}`, {
      body: { biometricSecret: secret, currentPin: input.currentPin },
    });
  } catch (e) {
    return deviceProblem(e, deps.store);
  }
  const kept = await deps.store
    .saveBiometricKey(secret, input.prompt)
    .then(() => true)
    .catch(() => false);
  if (!kept) {
    await deps.api
      .request('PATCH', `/auth/devices/${local.device.deviceId}`, {
        body: { biometricSecret: null },
      })
      .catch(() => undefined);
    return { kind: 'cancelled' };
  }
  await deps.store.save({ ...local.device, biometric: true }, local.pinSecret);
  return { kind: 'ok' };
}

/** Turn Face ID / fingerprint off: on the server (best effort) and here. The PIN keeps working. */
export async function disableBiometric(deps: {
  api: RequestClient;
  store: QuickUnlockStore;
}): Promise<void> {
  const local = await deps.store.load();
  if (!local) return;
  await deps.api
    .request('PATCH', `/auth/devices/${local.device.deviceId}`, { body: { biometricSecret: null } })
    .catch(() => undefined);
  await deps.store.clearBiometricKey();
  await deps.store.save({ ...local.device, biometric: false }, local.pinSecret);
}

/** A new PIN for this phone (the device keys stay the same). */
export async function changePin(
  deps: { api: RequestClient; store: QuickUnlockStore },
  input: { currentPin: string; newPin: string },
): Promise<{ kind: 'ok' } | DeviceProblem | { kind: 'not_enrolled' }> {
  const local = await deps.store.load();
  if (!local) return { kind: 'not_enrolled' };
  try {
    await deps.api.request('PATCH', `/auth/devices/${local.device.deviceId}`, {
      body: { newPin: input.newPin, currentPin: input.currentPin },
    });
    return { kind: 'ok' };
  } catch (e) {
    return deviceProblem(e, deps.store);
  }
}

/** The app locked itself after time in the background: check the PIN with the API, without a new session. */
export async function verifyPinForLock(
  deps: { api: RequestClient; store: QuickUnlockStore },
  pin: string,
): Promise<{ kind: 'ok' } | DeviceProblem | { kind: 'not_enrolled' }> {
  const local = await deps.store.load();
  if (!local) return { kind: 'not_enrolled' };
  try {
    await deps.api.request('POST', `/auth/devices/${local.device.deviceId}/verify`, {
      body: { secret: local.pinSecret, pin },
    });
    return { kind: 'ok' };
  } catch (e) {
    return deviceProblem(e, deps.store);
  }
}

/** The app lock with Face ID / fingerprint is checked on the phone alone (works offline). */
export async function verifyBiometricForLock(
  store: QuickUnlockStore,
  prompt: string,
): Promise<boolean> {
  const local = await store.load();
  if (!local?.device.biometric) return false;
  return (await store.readBiometricKey(prompt)) !== null;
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
