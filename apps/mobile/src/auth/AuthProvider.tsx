import type { OAuthProviderId } from '@farmplus/api-client';
import type { LoginResponse, PublicUser } from '@farmplus/shared-types';
import type { RegisterInput } from '@farmplus/validation';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { api } from '@/api/client';
import { publicApi } from '@/api/public';
import { t } from '@/i18n';
import { AppError } from '@/lib/messages';
import {
  completeOAuthCallback,
  signInWithProvider,
  type OAuthCallback,
  type OAuthOutcome,
} from './oauth';
import { nativeOAuthDeps, oauthRedirectUri, pendingVerifier } from './oauth-native';
import {
  changePin,
  disableBiometric,
  disableQuickUnlock,
  enableBiometric,
  enrollPin,
  unlockWithBiometric,
  unlockWithPin,
  type BiometricKind,
  type DeviceProblem,
  type EnrolledDevice,
  type UnlockResult,
} from './quick-unlock';
import {
  biometricSupport,
  deviceName,
  devicePlatform,
  quickUnlockStore,
  randomBytes,
  type BiometricSupport,
} from './quick-unlock-native';
import { session } from './session';

export interface AuthState {
  status: 'loading' | 'anonymous' | 'authenticated';
  user: PublicUser | null;
  permissions: string[];
  /** Admin permissions are on hold until this session passes the second step. */
  mfaRequired: boolean;
}

/** Result of unlocking with the PIN, as the PIN screen needs it. */
export type PinOutcome =
  | { kind: 'authenticated' }
  | { kind: 'mfa_required' }
  | Exclude<UnlockResult, { kind: 'signed_in' }>;

export interface QuickUnlockState {
  /** This phone can keep a device key (iOS / Android with a secure store). */
  available: boolean;
  /** Set up on this phone: the PIN screen replaces the password screen. */
  device: EnrolledDevice | null;
  /** Face ID / fingerprint on this phone (from the OS). */
  biometric: BiometricSupport;
}

/** The OS prompt text for Face ID / fingerprint, in the user's language. */
export const biometricPrompt = (kind: BiometricKind): string =>
  t('auth', 'bio.prompt', { kind: t('auth', `bio.kind.${kind}`) });

export interface AuthContextValue extends AuthState {
  quickUnlock: QuickUnlockState;
  /** Sign in on this phone with its 6-digit PIN (MFA accounts continue with `verifyMfa`). */
  unlockWithPin(pin: string): Promise<PinOutcome>;
  /** Sign in with Face ID / fingerprint (`cancelled` → show the PIN pad). */
  unlockWithBiometric(): Promise<PinOutcome>;
  /** Signed in: register this phone with a new PIN. `password` when the API asks for it (sign-in too old). */
  enrollPin(pin: string, options?: { password?: string; biometric?: boolean }): Promise<void>;
  /** Signed in: turn Face ID / fingerprint on (needs the current PIN). */
  enableBiometric(
    currentPin: string,
  ): Promise<{ kind: 'ok' } | DeviceProblem | { kind: 'not_enrolled' } | { kind: 'cancelled' }>;
  disableBiometric(): Promise<void>;
  changePin(
    currentPin: string,
    newPin: string,
  ): Promise<{ kind: 'ok' } | DeviceProblem | { kind: 'not_enrolled' }>;
  /** Sign out on every device: all sessions and all quick-unlock devices end (the API revokes them). */
  signOutEverywhere(): Promise<void>;
  /** Re-read what is stored on this phone (after a reset reported by the lock screen, …). */
  reloadQuickUnlock(): Promise<void>;
  /** Signed in: switch quick unlock off on this phone (and on the server). */
  turnOffQuickUnlock(): Promise<void>;
  /** "Forgot PIN": forget the device key on this phone; the user signs in with the password again. */
  forgetQuickUnlock(): Promise<void>;
  /** After a sign-in: whether to offer setting up a PIN (once per account, and not when already set up). */
  shouldOfferQuickUnlock(): Promise<boolean>;
  dismissQuickUnlockOffer(): Promise<void>;
  signIn(identifier: string, password: string): Promise<'authenticated' | 'mfa_required'>;
  verifyMfa(code: string): Promise<void>;
  /** An administrator's second step is waiting for its code (kept in memory only). */
  hasMfaChallenge(): boolean;
  /** Give the second step up and go back to the password. */
  cancelMfa(): void;
  /** True once per account on this phone, for people whose sign-in used to ask for a code and no longer does. */
  takeMfaNotice(): Promise<boolean>;
  register(input: RegisterInput): Promise<void>;
  /** Confirm a phone number with the 6-digit SMS code (account must then sign in). */
  verifyPhone(phone: string, code: string): Promise<void>;
  /** Send a new verification code (phone) or link (email). */
  resendVerification(identifier: string): Promise<void>;
  /** Google / Facebook via the system auth session. MFA accounts continue with `verifyMfa`. */
  signInWithProvider(provider: OAuthProviderId): Promise<OAuthOutcome>;
  /** Finish a social sign-in that came back as a deep link (Android fallback). Null when none is pending. */
  completeOAuthRedirect(callback: OAuthCallback): Promise<OAuthOutcome | null>;
  signOut(): Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

/** Whether this phone can use quick unlock, and the device set up here (if any). */
async function readQuickUnlock(): Promise<QuickUnlockState> {
  const [store, biometric] = await Promise.all([quickUnlockStore, biometricSupport()]);
  const available = store.available && devicePlatform() !== null;
  const local = available ? await store.load() : null;
  return { available, device: local?.device ?? null, biometric };
}
const NO_BIOMETRIC: BiometricSupport = { available: false, kind: 'biometric' };
const ANONYMOUS: AuthState = {
  status: 'anonymous',
  user: null,
  permissions: [],
  mfaRequired: false,
};

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({
    status: 'loading',
    user: null,
    permissions: [],
    mfaRequired: false,
  });
  const mfaToken = useRef<string | null>(null);
  const [quickUnlock, setQuickUnlock] = useState<QuickUnlockState>({
    available: false,
    device: null,
    biometric: NO_BIOMETRIC,
  });
  // Read right after a sign-in, before the new state has rendered: refs, not the render's closure.
  const userRef = useRef<PublicUser | null>(null);
  const quickUnlockRef = useRef(quickUnlock);

  const applyQuickUnlock = useCallback((next: QuickUnlockState) => {
    quickUnlockRef.current = next;
    setQuickUnlock(next);
  }, []);
  const reloadQuickUnlock = useCallback(
    async () => applyQuickUnlock(await readQuickUnlock()),
    [applyQuickUnlock],
  );
  useEffect(() => {
    let alive = true;
    void readQuickUnlock().then((next) => {
      if (alive) applyQuickUnlock(next);
    });
    return () => {
      alive = false;
    };
  }, [applyQuickUnlock]);

  const load = useCallback(async () => {
    const me = await api.getMyAccess();
    userRef.current = me.user;
    setState({
      status: 'authenticated',
      user: me.user,
      permissions: me.permissions,
      mfaRequired: me.mfaRequired,
    });
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        // App launch: the access token is gone (memory only); the refresh token may be in the secure store.
        if (await session.restore()) await load();
        else if (!cancelled) setState(ANONYMOUS);
      } catch {
        // Offline at launch: stay signed-out in the UI but keep the stored token for the next attempt.
        if (!cancelled) setState(ANONYMOUS);
      }
    })();
    const off = session.onSessionLost(() => {
      userRef.current = null;
      setState(ANONYMOUS);
    });
    return () => {
      cancelled = true;
      off();
    };
  }, [load]);

  /** Every login path (password, Google, Facebook) ends here: tokens to the session, or remember the MFA step. */
  const completeLogin = useCallback(
    async (res: LoginResponse): Promise<'authenticated' | 'mfa_required'> => {
      if (res.status === 'mfa_required') {
        mfaToken.current = res.mfaToken;
        return 'mfa_required';
      }
      await session.setTokens(res.tokens);
      await load();
      return 'authenticated';
    },
    [load],
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      ...state,
      quickUnlock,
      async unlockWithPin(pin) {
        const result = await unlockWithPin({ publicApi, store: await quickUnlockStore }, pin);
        if (result.kind !== 'signed_in') {
          if (result.kind === 'reset' || result.kind === 'not_enrolled') await reloadQuickUnlock();
          return result;
        }
        return { kind: await completeLogin(result.response) };
      },
      async unlockWithBiometric() {
        const result = await unlockWithBiometric(
          { publicApi, store: await quickUnlockStore },
          biometricPrompt(quickUnlockRef.current.biometric.kind),
        );
        if (result.kind !== 'signed_in') {
          if (result.kind === 'reset' || result.kind === 'not_enrolled') await reloadQuickUnlock();
          return result;
        }
        return { kind: await completeLogin(result.response) };
      },
      async enableBiometric(currentPin) {
        const result = await enableBiometric(
          { api, store: await quickUnlockStore, randomBytes },
          { currentPin, prompt: biometricPrompt(quickUnlockRef.current.biometric.kind) },
        );
        await reloadQuickUnlock();
        return result;
      },
      async disableBiometric() {
        await disableBiometric({ api, store: await quickUnlockStore });
        await reloadQuickUnlock();
      },
      async changePin(currentPin, newPin) {
        const result = await changePin(
          { api, store: await quickUnlockStore },
          { currentPin, newPin },
        );
        if (result.kind !== 'ok') await reloadQuickUnlock();
        return result;
      },
      async signOutEverywhere() {
        await api.request('POST', '/auth/logout-all');
        await session.clear();
        await (await quickUnlockStore).clear(); // the API revoked every device too
        userRef.current = null;
        setState(ANONYMOUS);
        await reloadQuickUnlock();
      },
      reloadQuickUnlock,
      async enrollPin(pin, options) {
        const platform = devicePlatform();
        const user = userRef.current;
        if (!user || !platform) throw new AppError(t('auth', 'pin.unavailable'));
        await enrollPin(
          {
            api,
            store: await quickUnlockStore,
            randomBytes,
            user: { id: user.id, displayName: user.displayName },
            platform,
            deviceName: deviceName(),
          },
          {
            pin,
            ...(options?.password ? { password: options.password } : {}),
            ...(options?.biometric && quickUnlockRef.current.biometric.available
              ? { biometric: { prompt: biometricPrompt(quickUnlockRef.current.biometric.kind) } }
              : {}),
          },
        );
        await reloadQuickUnlock();
      },
      async turnOffQuickUnlock() {
        await disableQuickUnlock({ api, store: await quickUnlockStore });
        await reloadQuickUnlock();
      },
      async forgetQuickUnlock() {
        await (await quickUnlockStore).clear();
        await reloadQuickUnlock();
      },
      async shouldOfferQuickUnlock() {
        const store = await quickUnlockStore;
        const user = userRef.current;
        const current = quickUnlockRef.current;
        if (!user || !current.available || current.device) return false;
        return !(await store.offerSeen(user.id));
      },
      async dismissQuickUnlockOffer() {
        const user = userRef.current;
        if (user) await (await quickUnlockStore).markOfferSeen(user.id);
      },
      async signIn(identifier, password) {
        return completeLogin(await publicApi.login({ identifier, password }));
      },
      signInWithProvider: (provider) =>
        signInWithProvider(provider, oauthRedirectUri, nativeOAuthDeps(completeLogin)),
      async completeOAuthRedirect(callback) {
        const verifier = await pendingVerifier.take();
        if (!verifier) return null;
        return completeOAuthCallback(callback, verifier, { api: publicApi, completeLogin });
      },
      async verifyPhone(phone, code) {
        await publicApi.request('POST', '/auth/verify/phone', { body: { phone, code } });
      },
      async resendVerification(identifier) {
        await publicApi.request('POST', '/auth/verify/resend', { body: { identifier } });
      },
      async verifyMfa(code) {
        if (!mfaToken.current)
          throw Object.assign(new AppError(t('auth', 'mfa.signInAgain')), {
            code: 'INVALID_TOKEN',
          });
        const res = await publicApi.verifyMfa(mfaToken.current, code);
        mfaToken.current = null;
        await session.setTokens(res.tokens);
        await load();
      },
      hasMfaChallenge: () => mfaToken.current !== null,
      cancelMfa() {
        mfaToken.current = null;
      },
      async takeMfaNotice() {
        const user = userRef.current;
        const administrator = state.mfaRequired || state.permissions.length > 0;
        if (!user?.mfaEnabled || administrator) return false;
        const store = await quickUnlockStore;
        if (await store.mfaNoticeSeen(user.id)) return false;
        await store.markMfaNoticeSeen(user.id);
        return true;
      },
      async register(input) {
        await publicApi.register(input);
      },
      async signOut() {
        try {
          await api.logout(); // revoke server-side first so the refresh token is dead everywhere
        } catch {
          /* offline or already revoked: still clear this device */
        }
        await session.clear();
        userRef.current = null;
        setState(ANONYMOUS);
      },
    }),
    [state, load, completeLogin, quickUnlock, reloadQuickUnlock],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
