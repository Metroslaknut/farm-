import Constants from 'expo-constants';
import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { createQuickUnlockStore, type QuickUnlockStore } from './quick-unlock';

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
