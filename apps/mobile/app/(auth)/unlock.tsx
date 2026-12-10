import { formatDateTime } from '@farmplus/i18n';
import { DEVICE_UNLOCK } from '@farmplus/shared-types';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Vibration } from 'react-native';
import { useAuth, type PinOutcome } from '@/auth/AuthProvider';
import { PinPad } from '@/components/auth/PinPad';
import { Button, Screen, Text } from '@/components/ui';
import { useLocale, useT } from '@/i18n';
import { safeRedirect } from '@/lib/deep-links';
import { errorText } from '@/lib/messages';
import { theme } from '@/theme';

/** Sign in on this phone with its 6-digit PIN. Offered instead of the password screen once a PIN is set up here. */
export default function UnlockScreen() {
  const { quickUnlock, unlockWithPin, unlockWithBiometric, forgetQuickUnlock } = useAuth();
  const router = useRouter();
  const t = useT('auth');
  const [locale] = useLocale();
  const { redirect } = useLocalSearchParams<{ redirect?: string }>();
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>();
  const [blocked, setBlocked] = useState(false);
  const [shake, setShake] = useState(0);

  const toPassword = () =>
    router.replace({
      pathname: '/sign-in',
      params: { password: '1', ...(redirect ? { redirect } : {}) },
    });

  const bioKind = t(`bio.kind.${quickUnlock.biometric.kind}`);
  const canUseBiometric = Boolean(quickUnlock.device?.biometric) && quickUnlock.biometric.available;

  /** Both ways in end here. `quiet`: the automatic Face ID attempt says nothing when it is cancelled. */
  const attempt = async (run: () => Promise<PinOutcome>, quiet = false) => {
    setBusy(true);
    setMessage(undefined);
    try {
      const result = await run();
      switch (result.kind) {
        case 'authenticated':
          return router.replace(safeRedirect(redirect) as '/');
        case 'mfa_required':
          // The account has MFA: the PIN replaced the password only; the authenticator code is still needed.
          return router.replace({
            pathname: '/sign-in',
            params: { mfa: '1', ...(redirect ? { redirect } : {}) },
          });
        case 'wrong':
          Vibration.vibrate(80);
          setShake((n) => n + 1);
          setMessage(t('pin.wrong', { count: result.remaining }));
          break;
        case 'locked':
          setBlocked(true);
          setMessage(
            result.until
              ? t('pin.locked', { time: formatDateTime(result.until, locale) })
              : t('pin.lockedNoTime'),
          );
          break;
        case 'reset':
          setBlocked(true);
          setMessage(t('pin.reset'));
          break;
        case 'not_enrolled':
          return toPassword();
        case 'cancelled':
          if (!quiet) setMessage(t('bio.failed', { kind: bioKind }));
          break;
      }
    } catch (e) {
      setMessage(errorText(e));
    } finally {
      setBusy(false);
      setPin('');
    }
  };

  const change = (next: string) => {
    setPin(next);
    if (next.length === DEVICE_UNLOCK.pinLength) void attempt(() => unlockWithPin(next));
  };

  // Face ID / fingerprint is on: ask for it straight away (once); cancelling leaves the PIN pad.
  const asked = useRef(false);
  useEffect(() => {
    if (!canUseBiometric || asked.current) return;
    asked.current = true;
    void attempt(unlockWithBiometric, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, as soon as Face ID is known to be on
  }, [canUseBiometric]);

  return (
    <Screen style={{ alignItems: 'center', gap: theme.spacing.lg }}>
      {quickUnlock.device?.displayName ? (
        <Text variant="heading">{t('pin.welcome', { name: quickUnlock.device.displayName })}</Text>
      ) : null}
      <Text muted>{t('pin.enter')}</Text>
      <PinPad value={pin} onChange={change} disabled={busy || blocked} shake={shake} />
      {message ? (
        <Text color={theme.colors.error.fg} accessibilityLiveRegion="assertive">
          {message}
        </Text>
      ) : null}
      {canUseBiometric ? (
        <Button
          title={t('bio.use', { kind: bioKind })}
          disabled={busy || blocked}
          onPress={() => void attempt(unlockWithBiometric)}
        />
      ) : null}
      <Button title={t('pin.usePassword')} variant="secondary" onPress={toPassword} />
      <Button
        title={t('pin.forgot')}
        variant="ghost"
        onPress={async () => {
          await forgetQuickUnlock();
          toPassword();
        }}
      />
    </Screen>
  );
}
