import type { LoginResponse, PasskeyDTO } from '@farmplus/shared-types';
import {
  browserSupportsWebAuthn,
  startAuthentication,
  startRegistration,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/browser';
import { api, publicApi } from '../api';

/**
 * Passkeys on the web (WebAuthn): the browser or phone keeps the key and unlocks it with Face ID, fingerprint or the
 * device PIN. Server side: docs/architecture/auth.md, "Passkeys".
 */
export const passkeysSupported = (): boolean => {
  try {
    return browserSupportsWebAuthn();
  } catch {
    return false;
  }
};

/** The person closed the browser's passkey sheet, or no passkey was chosen: not an error to report. */
export function passkeyCancelled(error: unknown): boolean {
  const name = (error as { name?: unknown } | null)?.name;
  const cause = (error as { cause?: { name?: unknown } } | null)?.cause?.name;
  return name === 'NotAllowedError' || cause === 'NotAllowedError' || name === 'AbortError';
}

/** Sign in with a passkey: the browser offers the passkeys it holds for this site. */
export async function signInWithPasskey(): Promise<LoginResponse> {
  const { challengeId, options } = await publicApi.request<{
    challengeId: string;
    options: PublicKeyCredentialRequestOptionsJSON;
  }>('POST', '/auth/passkeys/login/options', { body: {} });
  const credential = await startAuthentication({ optionsJSON: options });
  return publicApi.request<LoginResponse>('POST', '/auth/passkeys/login', {
    body: { challengeId, credential },
  });
}

/** A name the person will recognise in their list ("Chrome on macOS"); they can tell passkeys apart by it. */
export function passkeyName(userAgent = navigator.userAgent): string {
  const browser = /Edg\//.test(userAgent)
    ? 'Edge'
    : /Chrome\//.test(userAgent)
      ? 'Chrome'
      : /Firefox\//.test(userAgent)
        ? 'Firefox'
        : /Safari\//.test(userAgent)
          ? 'Safari'
          : 'Browser';
  const os = /iPhone|iPad/.test(userAgent)
    ? 'iOS'
    : /Android/.test(userAgent)
      ? 'Android'
      : /Mac OS X/.test(userAgent)
        ? 'macOS'
        : /Windows/.test(userAgent)
          ? 'Windows'
          : /Linux/.test(userAgent)
            ? 'Linux'
            : '';
  return os ? `${browser} · ${os}` : browser;
}

/** Add a passkey for the signed-in account. `password` when the API asks to confirm (sign-in not recent). */
export async function addPasskey(password?: string): Promise<PasskeyDTO> {
  const { challengeId, options } = await api.request<{
    challengeId: string;
    options: PublicKeyCredentialCreationOptionsJSON;
  }>('POST', '/auth/passkeys/register/options', { body: password ? { password } : {} });
  const credential = await startRegistration({ optionsJSON: options });
  const res = await api.request<{ passkey: PasskeyDTO }>('POST', '/auth/passkeys', {
    body: { challengeId, name: passkeyName(), credential },
  });
  return res.passkey;
}
