import { describe, expect, it } from 'vitest';
import { detectIsDevice, resolveApiBaseUrl } from '../src/config/api-url';
import { apiFileUrl } from '../src/lib/api-file';

const base = {
  configured: undefined,
  platform: 'ios',
  hostUri: undefined,
  isDev: true,
  isDevice: undefined,
} as const;
const url = (over: Partial<Parameters<typeof resolveApiBaseUrl>[0]>) =>
  resolveApiBaseUrl({ ...base, ...over });

describe('API base URL resolution', () => {
  it('uses the machine serving the bundle in dev (real phones work with no setup)', () => {
    expect(url({ hostUri: '192.168.1.20:8081' })).toEqual({
      ok: true,
      url: 'http://192.168.1.20:4000',
    });
  });

  it('falls back to localhost on iOS and 10.0.2.2 on the Android emulator', () => {
    expect(url({})).toEqual({ ok: true, url: 'http://localhost:4000' });
    expect(url({ platform: 'android' })).toEqual({ ok: true, url: 'http://10.0.2.2:4000' });
  });

  it('ignores a loopback Metro host (it would point at the phone itself)', () => {
    expect(url({ hostUri: 'localhost:8081', platform: 'android' })).toEqual({
      ok: true,
      url: 'http://10.0.2.2:4000',
    });
  });

  it('an explicit URL wins, trailing slashes removed', () => {
    expect(
      url({ configured: 'https://api.farmplus.example///', hostUri: '192.168.1.20:8081' }),
    ).toEqual({ ok: true, url: 'https://api.farmplus.example' });
  });

  it('rewrites loopback to 10.0.2.2 on Android only', () => {
    expect(url({ configured: 'http://localhost:4000', platform: 'android' })).toEqual({
      ok: true,
      url: 'http://10.0.2.2:4000',
    });
    expect(url({ configured: 'http://127.0.0.1:4000', platform: 'android' })).toEqual({
      ok: true,
      url: 'http://10.0.2.2:4000',
    });
    expect(url({ configured: 'http://localhost:4000', platform: 'ios' })).toEqual({
      ok: true,
      url: 'http://localhost:4000',
    });
  });

  it('production requires an https URL and never falls back to localhost', () => {
    const prod = { isDev: false } as const;
    expect(url({ ...prod })).toMatchObject({ ok: false });
    expect(url({ ...prod, hostUri: '192.168.1.20:8081' })).toMatchObject({ ok: false });
    expect(url({ ...prod, configured: 'http://api.example.com' })).toMatchObject({
      ok: false,
      reason: expect.stringContaining('https'),
    });
    expect(url({ ...prod, configured: 'https://api.example.com' })).toEqual({
      ok: true,
      url: 'https://api.example.com',
    });
  });

  it('rejects a malformed URL instead of crashing later', () => {
    expect(url({ configured: 'not a url' })).toMatchObject({ ok: false });
  });
});

describe('API base URL per development target (no EXPO_PUBLIC_API_BASE_URL)', () => {
  const lan = '192.168.1.137:8081';
  const tunnel = 'abc-anonymous-8081.exp.direct';

  it('iOS simulator uses localhost, even when Metro advertises a LAN address', () => {
    expect(url({ platform: 'ios', isDevice: false, hostUri: lan })).toEqual({
      ok: true,
      url: 'http://localhost:4000',
    });
  });

  it('Android emulator uses 10.0.2.2, even when Metro advertises a LAN address', () => {
    expect(url({ platform: 'android', isDevice: false, hostUri: lan })).toEqual({
      ok: true,
      url: 'http://10.0.2.2:4000',
    });
  });

  it('a real device uses the LAN address of the machine serving the bundle', () => {
    for (const platform of ['ios', 'android'])
      expect(url({ platform, isDevice: true, hostUri: lan })).toEqual({
        ok: true,
        url: 'http://192.168.1.137:4000',
      });
  });

  it('never uses an Expo tunnel host (it does not forward the API port)', () => {
    for (const isDevice of [false, undefined]) {
      expect(url({ platform: 'ios', isDevice, hostUri: tunnel })).toEqual({
        ok: true,
        url: 'http://localhost:4000',
      });
      expect(url({ platform: 'android', isDevice, hostUri: tunnel })).toEqual({
        ok: true,
        url: 'http://10.0.2.2:4000',
      });
    }
    // A real phone on a tunnel cannot reach the dev machine at all: say so instead of guessing.
    const phone = url({ platform: 'ios', isDevice: true, hostUri: tunnel });
    expect(phone).toMatchObject({
      ok: false,
      reason: expect.stringContaining('EXPO_PUBLIC_API_BASE_URL'),
    });
    expect(JSON.stringify(phone)).not.toMatch(/exp\.direct/);
  });

  it('an explicit localhost is rewritten on the Android emulator only, never on a real phone', () => {
    const configured = 'http://localhost:4000';
    expect(url({ configured, platform: 'android', isDevice: false })).toEqual({
      ok: true,
      url: 'http://10.0.2.2:4000',
    });
    expect(url({ configured, platform: 'android', isDevice: true })).toEqual({
      ok: true,
      url: 'http://localhost:4000',
    });
  });
});

describe('real device detection', () => {
  it('recognises Android emulators from the build info', () => {
    expect(
      detectIsDevice('android', {
        Fingerprint: 'google/sdk_gphone64_arm64/emu64a:14/UE1A.230829.036/1:userdebug/dev-keys',
        Model: 'sdk_gphone64_arm64',
        Brand: 'google',
        Manufacturer: 'Google',
      }),
    ).toBe(false);
    expect(
      detectIsDevice('android', {
        Fingerprint: 'generic/sdk/generic:8.0/x:eng/test-keys',
        Model: 'Android SDK built for x86',
        Brand: 'generic',
        Manufacturer: 'unknown',
      }),
    ).toBe(false);
    expect(detectIsDevice('android', { Manufacturer: 'Genymotion' })).toBe(false);
  });

  it('a real Android phone is a device; iOS (no simulator flag without expo-device) is unknown', () => {
    expect(
      detectIsDevice('android', {
        Fingerprint: 'samsung/a54xnseea/a54x:14/UP1A.231005.007/A546BXXS6BXA1:user/release-keys',
        Model: 'SM-A546B',
        Brand: 'samsung',
        Manufacturer: 'samsung',
      }),
    ).toBe(true);
    expect(detectIsDevice('ios', undefined)).toBeUndefined();
    expect(detectIsDevice('android', undefined)).toBeUndefined();
  });
});

describe('files served by the API', () => {
  it('prefixes a device-uploaded photo path with the API host; leaves absolute URLs alone', () => {
    const key = 'a'.repeat(48);
    expect(apiFileUrl(`/api/v1/animal-photos/${key}`, 'https://api.example.com/')).toBe(
      `https://api.example.com/api/v1/animal-photos/${key}`,
    );
    expect(apiFileUrl('https://cdn.example.com/a.jpg', 'https://api.example.com')).toBe(
      'https://cdn.example.com/a.jpg',
    );
    expect(apiFileUrl('/api/v1/animal-photos/x', null)).toBe('/api/v1/animal-photos/x');
  });
});
