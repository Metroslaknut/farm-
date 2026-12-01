import { formatDateTime } from '@farmplus/i18n';
import { DEVICE_UNLOCK } from '@farmplus/shared-types';
import { useRouter } from 'expo-router';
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
import { AppState, Modal, Vibration } from 'react-native';
import { api } from '@/api/client';
import { PinPad } from '@/components/auth/PinPad';
import { Button, Screen, Text } from '@/components/ui';
import { useLocale, useT } from '@/i18n';
import { errorText } from '@/lib/messages';
import { theme } from '@/theme';
import { biometricPrompt, useAuth } from './AuthProvider';
import {
  DEFAULT_AUTO_LOCK,
  shouldLock,
  verifyBiometricForLock,
  verifyPinForLock,
  type AutoLock,
} from './quick-unlock';
import { quickUnlockStore } from './quick-unlock-native';

interface AppLockValue {
  autoLock: AutoLock;
  setAutoLock(value: AutoLock): Promise<void>;
}
const AppLockContext = createContext<AppLockValue | null>(null);

/**
 * With a PIN set up on this phone, the app asks for the PIN (or Face ID / fingerprint) again when it comes back after
 * the chosen time in the background, and when it starts with a saved session. This is a lock on the phone only: the
 * session stays (no new sign-in); the PIN is checked by the API (`/auth/devices/:id/verify`, same wrong-PIN limits),
 * Face ID / fingerprint by the phone itself.
 */
export function AppLock({ children }: { children: ReactNode }) {
  const { status, quickUnlock } = useAuth();
  const enrolled = status === 'authenticated' && Boolean(quickUnlock.device);
  const [locked, setLocked] = useState(false);
  const [autoLock, setAutoLockState] = useState<AutoLock>(DEFAULT_AUTO_LOCK);
  const autoLockRef = useRef<AutoLock>(DEFAULT_AUTO_LOCK);
  const enrolledRef = useRef(enrolled);
  const backgroundSince = useRef<number | null>(null);
  const previousStatus = useRef(status);

  useEffect(() => {
    enrolledRef.current = enrolled;
  }, [enrolled]);

  useEffect(() => {
    let alive = true;
    void quickUnlockStore
      .then((store) => store.getAutoLock())
      .then((value) => {
        if (!alive) return;
        autoLockRef.current = value;
        setAutoLockState(value);
      });
    return () => {
      alive = false;
    };
  }, []);

  // A session restored at launch (not a sign-in just now) on a phone with a PIN: lock first.
  useEffect(() => {
    const from = previousStatus.current;
    previousStatus.current = status;
    if (from !== 'loading' || status !== 'authenticated' || !quickUnlock.device) return;
    void quickUnlockStore
      .then((store) => store.getAutoLock())
      .then((value) => {
        if (value !== null) setLocked(true);
      });
  }, [status, quickUnlock.device]);

  // Only "background" counts: the Face ID prompt itself makes the app "inactive" for a moment.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'background') backgroundSince.current = Date.now();
      else if (next === 'active') {
        if (
          enrolledRef.current &&
          shouldLock(backgroundSince.current, Date.now(), autoLockRef.current)
        )
          setLocked(true);
        backgroundSince.current = null;
      }
    });
    return () => sub.remove();
  }, []);

  const setAutoLock = useCallback(async (value: AutoLock) => {
    autoLockRef.current = value;
    setAutoLockState(value);
    await (await quickUnlockStore).setAutoLock(value);
  }, []);
  const value = useMemo(() => ({ autoLock, setAutoLock }), [autoLock, setAutoLock]);

  return (
    <AppLockContext.Provider value={value}>
      {children}
      <Modal
        visible={locked && enrolled}
        animationType="fade"
        onRequestClose={() => undefined /* Android back cannot skip the lock */}
      >
        {locked && enrolled ? <LockScreen onUnlocked={() => setLocked(false)} /> : null}
      </Modal>
    </AppLockContext.Provider>
  );
}

export function useAppLock(): AppLockValue {
  const ctx = useContext(AppLockContext);
  if (!ctx) throw new Error('useAppLock must be used inside <AppLock>');
  return ctx;
}

function LockScreen({ onUnlocked }: { onUnlocked: () => void }) {
  const { quickUnlock, signOut, reloadQuickUnlock } = useAuth();
  const router = useRouter();
  const t = useT('auth');
  const [locale] = useLocale();
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>();
  const [shake, setShake] = useState(0);
  const bioKind = t(`bio.kind.${quickUnlock.biometric.kind}`);
  const canUseBiometric = Boolean(quickUnlock.device?.biometric) && quickUnlock.biometric.available;

  const signOutToPassword = async () => {
    await signOut();
    onUnlocked();
    router.replace({ pathname: '/sign-in', params: { password: '1' } });
  };

  const withBiometric = async (quiet: boolean) => {
    const ok = await verifyBiometricForLock(
      await quickUnlockStore,
      biometricPrompt(quickUnlock.biometric.kind),
    );
    if (ok) onUnlocked();
    else if (!quiet) setMessage(t('bio.failed', { kind: bioKind }));
  };

  const asked = useRef(false);
  useEffect(() => {
    if (!canUseBiometric || asked.current) return;
    asked.current = true;
    void withBiometric(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the lock appears
  }, [canUseBiometric]);

  const submit = async (value: string) => {
    setBusy(true);
    setMessage(undefined);
    try {
      const result = await verifyPinForLock({ api, store: await quickUnlockStore }, value);
      switch (result.kind) {
        case 'ok':
          return onUnlocked();
        case 'wrong':
          Vibration.vibrate(80);
          setShake((n) => n + 1);
          setMessage(t('pin.wrong', { count: result.remaining }));
          break;
        case 'locked':
          setMessage(
            result.until
              ? t('pin.locked', { time: formatDateTime(result.until, locale) })
              : t('pin.lockedNoTime'),
          );
          break;
        case 'reset':
        case 'not_enrolled':
          // The device no longer works (removed, too many wrong PINs, signed out everywhere): password again.
          await reloadQuickUnlock();
          return signOutToPassword();
      }
    } catch (e) {
      setMessage(errorText(e));
    } finally {
      setBusy(false);
      setPin('');
    }
  };

  return (
    <Screen style={{ alignItems: 'center', gap: theme.spacing.lg, paddingTop: theme.spacing.xxl }}>
      <Text variant="title">{t('lock.title')}</Text>
      <Text muted>{t('lock.body')}</Text>
      <PinPad
        value={pin}
        onChange={(next) => {
          setPin(next);
          if (next.length === DEVICE_UNLOCK.pinLength) void submit(next);
        }}
        disabled={busy}
        shake={shake}
      />
      {message ? (
        <Text color={theme.colors.error.fg} accessibilityLiveRegion="assertive">
          {message}
        </Text>
      ) : null}
      {canUseBiometric ? (
        <Button
          title={t('bio.use', { kind: bioKind })}
          disabled={busy}
          onPress={() => void withBiometric(false)}
        />
      ) : null}
      <Button title={t('lock.signOut')} variant="ghost" onPress={() => void signOutToPassword()} />
    </Screen>
  );
}
