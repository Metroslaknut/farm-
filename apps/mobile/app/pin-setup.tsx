import { DEVICE_UNLOCK } from '@farmplus/shared-types';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { useAuth } from '@/auth/AuthProvider';
import { checkNewPin } from '@/auth/quick-unlock';
import { RequireAuth } from '@/auth/RequireAuth';
import { PinPad } from '@/components/auth/PinPad';
import { Button, Card, Screen, Text, TextField } from '@/components/ui';
import { useT } from '@/i18n';
import { safeRedirect } from '@/lib/deep-links';
import { errorText } from '@/lib/messages';
import { theme } from '@/theme';

type Step = 'choose' | 'confirm' | 'password';

/**
 * Set a 6-digit PIN for this phone. With `offer=1` it is the one-time "sign in faster next time" offer shown right after
 * a sign-in (with "Not now"); otherwise it is opened from the profile.
 */
export default function PinSetupScreen() {
  return (
    <RequireAuth>
      <PinSetup />
    </RequireAuth>
  );
}

function PinSetup() {
  const { enrollPin, dismissQuickUnlockOffer } = useAuth();
  const router = useRouter();
  const t = useT('auth');
  const { offer, redirect } = useLocalSearchParams<{ offer?: string; redirect?: string }>();
  const isOffer = offer === '1';
  const [step, setStep] = useState<Step>('choose');
  const [first, setFirst] = useState('');
  const [pin, setPin] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>();
  const [shake, setShake] = useState(0);

  // The offer is made once per account on this phone, whatever the answer.
  useEffect(() => {
    if (isOffer) void dismissQuickUnlockOffer();
  }, [isOffer, dismissQuickUnlockOffer]);

  const leave = () =>
    isOffer || !router.canGoBack() ? router.replace(safeRedirect(redirect) as '/') : router.back();

  const problem = (p: 'length' | 'weak' | 'mismatch') => {
    setShake((n) => n + 1);
    setMessage(t(`pin.problem.${p}`));
  };

  const save = async (chosen: string, withPassword?: string) => {
    setBusy(true);
    setMessage(undefined);
    try {
      await enrollPin(chosen, withPassword);
      setMessage(undefined);
      leave();
    } catch (e) {
      if ((e as { code?: string } | null)?.code === 'RECENT_SIGN_IN_REQUIRED') {
        setStep('password');
        setMessage(t('pin.passwordNeeded'));
      } else setMessage(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const change = (next: string) => {
    setPin(next);
    if (next.length < DEVICE_UNLOCK.pinLength) return;
    setPin('');
    if (step === 'choose') {
      const p = checkNewPin(next);
      if (p) return problem(p);
      setFirst(next);
      setMessage(undefined);
      setStep('confirm');
      return;
    }
    const p = checkNewPin(first, next);
    if (p) {
      setFirst('');
      setStep('choose');
      return problem(p);
    }
    void save(first);
  };

  return (
    <Screen style={{ gap: theme.spacing.lg }}>
      {isOffer ? (
        <Card>
          <Text variant="heading">{t('pin.offerTitle')}</Text>
          <Text muted>{t('pin.offerBody')}</Text>
        </Card>
      ) : null}
      {step === 'password' ? (
        <>
          <TextField
            label={t('signIn.password')}
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            autoComplete="current-password"
            textContentType="password"
            error={message}
          />
          <Button
            title={t('pin.save')}
            loading={busy}
            disabled={!password}
            onPress={() => void save(first, password)}
          />
        </>
      ) : (
        <>
          <Text variant="label" style={{ textAlign: 'center' }}>
            {step === 'choose' ? t('pin.choose') : t('pin.confirm')}
          </Text>
          <PinPad value={pin} onChange={change} disabled={busy} shake={shake} />
          {message ? (
            <Text
              color={theme.colors.error.fg}
              accessibilityLiveRegion="assertive"
              style={{ textAlign: 'center' }}
            >
              {message}
            </Text>
          ) : null}
        </>
      )}
      {isOffer ? <Button title={t('pin.later')} variant="ghost" onPress={leave} /> : null}
    </Screen>
  );
}
