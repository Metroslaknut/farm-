import Constants from 'expo-constants';
import { Platform } from 'react-native';
import {
  detectIsDevice,
  resolveApiBaseUrl,
  type AndroidBuildInfo,
  type ApiUrlResult,
} from './api-url';

/**
 * Runtime configuration. Only `EXPO_PUBLIC_*` variables exist in the app bundle — they are readable by anyone
 * who has the app, so they must never hold secrets (JWT/DB/payment keys stay on the server).
 */
const resolved: ApiUrlResult = resolveApiBaseUrl({
  configured: process.env.EXPO_PUBLIC_API_BASE_URL,
  platform: Platform.OS,
  hostUri: Constants.expoConfig?.hostUri,
  isDev: __DEV__,
  isDevice: detectIsDevice(Platform.OS, Platform.constants as AndroidBuildInfo | undefined),
});

const configuredWeb = process.env.EXPO_PUBLIC_WEB_BASE_URL?.trim().replace(/\/+$/, '');
let webBaseUrl: string | null = null;
if (configuredWeb) {
  try {
    const url = new URL(configuredWeb);
    if (url.protocol === 'https:' || (__DEV__ && url.protocol === 'http:'))
      webBaseUrl = url.origin + url.pathname.replace(/\/+$/, '');
  } catch {
    // Invalid optional web URL disables the live shortcut; it never blocks app startup.
  }
}

export const appConfig = {
  apiBaseUrl: resolved.ok ? resolved.url : null,
  webBaseUrl,
  /** Set when the app cannot talk to an API at all; the root layout shows a blocking message. */
  configError: resolved.ok ? null : resolved.reason,
  /** Host of the https links the app accepts (FARMPLUS_LINK_HOST at build time, see app.config.ts). */
  linkHost: (Constants.expoConfig?.extra?.['linkHost'] as string | undefined) ?? undefined,
} as const;
