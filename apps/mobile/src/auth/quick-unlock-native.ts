import Constants from 'expo-constants';
import * as Crypto from 'expo-crypto';
import * as LocalAuthentication from 'expo-local-authentication';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import {
  biometricKind,
  createQuickUnlockStore,
  type BiometricKind,
  type QuickUnlockStore,
} from './quick-unlock';

/** The app-wide quick-unlock store: Keychain / Keystore (this device only), or "not available" without a secure store. */
export const quickUnlockStore: Promise<QuickUnlockStore> = SecureStore.isAvailableAsync()
  .then((ok) => createQuickUnlockStore(ok ? SecureStore : null))
  .catch(() => createQuickUnlockStore(null));

export const randomBytes = (count: number): Uint8Array => Crypto.getRandomBytes(count);

/** Quick unlock is for the phone apps only. */
export const devicePlatform = (): 'ios' | 'android' | null =>
  Platform.OS === 'ios' || Platform.OS === 'android' ? Platform.OS : null;

/** The name the user sees in their device list ("Somchai's iPhone"), or the platform when the OS does not tell. */
export const deviceName = (): string =>
  Constants.deviceName?.trim() || (Platform.OS === 'ios' ? 'iPhone' : 'Android');

export interface BiometricSupport {
  /** The phone has Face ID / fingerprint, it is set up in the phone's settings, and keys can be locked behind it. */
  available: boolean;
  kind: BiometricKind;
  /** Why not, to tell the user (hidden option + reason). */
  reason?: 'no_hardware' | 'not_enrolled';
}

/** What this phone offers, from the OS. Never throws: anything unexpected means "not available". */
export async function biometricSupport(): Promise<BiometricSupport> {
  const platform = devicePlatform();
  if (!platform) return { available: false, kind: 'biometric', reason: 'no_hardware' };
  try {
    const [hardware, enrolled, types] = await Promise.all([
      LocalAuthentication.hasHardwareAsync(),
      LocalAuthentication.isEnrolledAsync(),
      LocalAuthentication.supportedAuthenticationTypesAsync(),
    ]);
    const kind = biometricKind(platform, types);
    if (!hardware || !SecureStore.canUseBiometricAuthentication())
      return { available: false, kind, reason: 'no_hardware' };
    if (!enrolled) return { available: false, kind, reason: 'not_enrolled' };
    return { available: true, kind };
  } catch {
    return { available: false, kind: 'biometric', reason: 'no_hardware' };
  }
}
