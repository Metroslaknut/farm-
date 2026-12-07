export const DEFAULT_API_PORT = 4000;
const LOOPBACK = /^(localhost|127\.0\.0\.1|\[::1\])$/i;
/** Expo's tunnel host (`expo start --tunnel`): it only forwards Metro, never the API port. */
const EXPO_TUNNEL = /\.exp\.direct$/i;
/** The Android emulator's alias for the development machine. */
const ANDROID_EMULATOR_HOST = '10.0.2.2';

export interface ApiUrlInput {
  /** EXPO_PUBLIC_API_BASE_URL (may be empty). */
  configured: string | undefined;
  platform: 'ios' | 'android' | 'web' | string;
  /** Metro's host (e.g. "192.168.1.20:8081") — in dev this is the dev machine as seen from the device. */
  hostUri: string | undefined;
  isDev: boolean;
  /**
   * true on a real phone, false on the iOS simulator / Android emulator, undefined when it cannot be told
   * (see `detectIsDevice`). Unknown is treated like a real device, which is the behaviour that works on both.
   */
  isDevice: boolean | undefined;
}

export type ApiUrlResult = { ok: true; url: string } | { ok: false; reason: string };

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

/** The subset of React Native's Android `Platform.constants` used to recognise an emulator. */
export interface AndroidBuildInfo {
  Fingerprint?: string;
  Model?: string;
  Brand?: string;
  Manufacturer?: string;
}

/**
 * Whether this is a real device. Android emulators are recognised from the build fingerprint/model (the same signals
 * expo-device uses). iOS exposes no simulator flag to JavaScript without expo-device, so it is unknown there.
 */
export function detectIsDevice(
  platform: string,
  constants: AndroidBuildInfo | undefined,
): boolean | undefined {
  if (platform !== 'android' || !constants) return undefined;
  const { Fingerprint = '', Model = '', Brand = '', Manufacturer = '' } = constants;
  const emulator =
    /^generic|sdk_gphone|emulator|vbox/i.test(Fingerprint) ||
    /google_sdk|sdk_gphone|emulator|android sdk built for/i.test(Model) ||
    /^generic/i.test(Brand) ||
    /genymotion/i.test(Manufacturer);
  return !emulator;
}

/**
 * Decide the API origin for this device.
 *  - An explicit EXPO_PUBLIC_API_BASE_URL always wins. On the Android emulator `localhost` is the emulator
 *    itself, so loopback hosts are rewritten to 10.0.2.2 (the host machine) — on the emulator only: on a real
 *    phone 10.0.2.2 means nothing, so the value is kept as written.
 *  - In development without a value: the iOS simulator uses `localhost` and the Android emulator `10.0.2.2`
 *    (both always reach the dev machine). A real device uses the LAN address of the machine that serves the JS
 *    bundle — never Expo's tunnel host, which does not forward the API port.
 *  - In production the URL is required and must be https (no cleartext traffic, no silent fallback to localhost).
 */
export function resolveApiBaseUrl({
  configured,
  platform,
  hostUri,
  isDev,
  isDevice,
}: ApiUrlInput): ApiUrlResult {
  const value = configured?.trim().replace(/\/+$/, '');
  const emulatorHost = platform === 'android' ? ANDROID_EMULATOR_HOST : 'localhost';

  if (value) {
    const host = hostOf(value);
    if (!host)
      return { ok: false, reason: `EXPO_PUBLIC_API_BASE_URL is not a valid URL: "${value}"` };
    if (!isDev && !value.startsWith('https://')) {
      return { ok: false, reason: 'Production builds require an https:// API URL.' };
    }
    if (platform === 'android' && isDevice !== true && LOOPBACK.test(host)) {
      return { ok: true, url: value.replace(host, ANDROID_EMULATOR_HOST) };
    }
    return { ok: true, url: value };
  }

  if (!isDev)
    return { ok: false, reason: 'EXPO_PUBLIC_API_BASE_URL is not set for this production build.' };

  if (isDevice === false) return { ok: true, url: `http://${emulatorHost}:${DEFAULT_API_PORT}` };

  const metroHost = hostUri?.split(':')[0];
  if (metroHost && EXPO_TUNNEL.test(metroHost)) {
    if (isDevice === true)
      return {
        ok: false,
        reason:
          'Expo tunnel mode does not forward the API. Set EXPO_PUBLIC_API_BASE_URL to an address this phone can reach (see docs/ops/environments.md).',
      };
  } else if (metroHost && !LOOPBACK.test(metroHost)) {
    return { ok: true, url: `http://${metroHost}:${DEFAULT_API_PORT}` };
  }
  return { ok: true, url: `http://${emulatorHost}:${DEFAULT_API_PORT}` };
}
