import { formatDateTime } from '@farmplus/i18n';
import { DEVICE_UNLOCK, type DeviceDTO } from '@farmplus/shared-types';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Vibration } from 'react-native';
import { api } from '@/api/client';
import { useAppLock } from '@/auth/AppLock';
import { useAuth } from '@/auth/AuthProvider';
import {
  AUTO_LOCK_OPTIONS,
  checkNewPin,
  type AutoLock,
  type DeviceProblem,
} from '@/auth/quick-unlock';
import { RequireAuth } from '@/auth/RequireAuth';
import { PinPad } from '@/components/auth/PinPad';
import { Button, Card, OptionPicker, Screen, StateView, StatusBadge, Text } from '@/components/ui';
import { useAsync } from '@/hooks/useAsync';
import { useLocale, useT } from '@/i18n';
import { confirmAction } from '@/lib/confirm';
import { errorText } from '@/lib/messages';
import { theme } from '@/theme';

/** Profile → Security: PIN, Face ID / fingerprint, the app lock, devices with quick unlock, sign out everywhere. */
export default function SecurityScreen() {
  return (
    <RequireAuth>
      <Security />
    </RequireAuth>
  );
}

type Flow =
  | null
  | { kind: 'change'; step: 'current' | 'new' | 'confirm'; current: string; next: string }
  | { kind: 'biometric' };

const autoLockValue = (v: AutoLock) => (v === null ? 'never' : String(v));
const parseAutoLock = (v: string): AutoLock => (v === 'never' ? null : (Number(v) as AutoLock));

function Security() {
  const auth = useAuth();
  const { quickUnlock } = auth;
  const { autoLock, setAutoLock } = useAppLock();
  const router = useRouter();
  const t = useT('profile');
  const ta = useT('auth');
  const tc = useT('common');
  const [locale] = useLocale();
  const [flow, setFlow] = useState<Flow>(null);
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [noMoreCodes, setNoMoreCodes] = useState(false);
  const [shake, setShake] = useState(0);
  const devices = useAsync(
    (signal) => api.request<{ devices: DeviceDTO[] }>('GET', '/auth/devices', { signal }),
    [quickUnlock.device?.deviceId],
  );
  // Told once: this account's sign-in used to ask for a code and no longer does.
  const { takeMfaNotice } = auth;
  useEffect(() => {
    void takeMfaNotice().then((show) => {
      if (show) setNoMoreCodes(true);
    });
    // Once per visit; the store remembers it was shown.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const kind = ta(`bio.kind.${quickUnlock.biometric.kind}`);
  const enrolled = Boolean(quickUnlock.device);

  const fail = (text: string) => {
    Vibration.vibrate(80);
    setShake((n) => n + 1);
    setMessage(text);
  };
  /** Wrong / locked / no longer valid, as the PIN screens say it. */
  const problem = (p: DeviceProblem | { kind: 'not_enrolled' }) => {
    if (p.kind === 'wrong') return fail(ta('pin.wrong', { count: p.remaining }));
    if (p.kind === 'locked')
      return fail(
        p.until
          ? ta('pin.locked', { time: formatDateTime(p.until, locale) })
          : ta('pin.lockedNoTime'),
      );
    setFlow(null);
    setMessage(ta('pin.reset'));
  };

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setMessage(undefined);
    setNotice(undefined);
    try {
      await work();
    } catch (e) {
      setMessage(errorText(e));
    } finally {
      setBusy(false);
      setPin('');
    }
  };

  const onPin = (value: string) => {
    setPin(value);
    if (value.length < DEVICE_UNLOCK.pinLength || !flow) return;
    if (flow.kind === 'biometric') {
      void run(async () => {
        const result = await auth.enableBiometric(value);
        if (result.kind === 'ok') setFlow(null);
        else if (result.kind === 'cancelled') setMessage(ta('bio.failed', { kind }));
        else problem(result);
      });
      return;
    }
    if (flow.step === 'current') {
      setPin('');
      setMessage(undefined);
      return setFlow({ ...flow, step: 'new', current: value });
    }
    if (flow.step === 'new') {
      setPin('');
      const p = checkNewPin(value);
      if (p) return fail(ta(`pin.problem.${p}`));
      setMessage(undefined);
      return setFlow({ ...flow, step: 'confirm', next: value });
    }
    const p = checkNewPin(flow.next, value);
    if (p) {
      setPin('');
      setFlow({ ...flow, step: 'new', next: '' });
      return fail(ta(`pin.problem.${p}`));
    }
    void run(async () => {
      const result = await auth.changePin(flow.current, flow.next);
      if (result.kind === 'ok') {
        setFlow(null);
        setNotice(t('security.pinChanged'));
      } else if (result.kind === 'wrong' || result.kind === 'locked') {
        // The current PIN was wrong: start again from it.
        setFlow({ kind: 'change', step: 'current', current: '', next: '' });
        problem(result);
      } else problem(result);
    });
  };

  if (flow) {
    const prompt =
      flow.kind === 'biometric'
        ? t('security.biometricConfirm', { kind })
        : flow.step === 'current'
          ? t('security.currentPin')
          : flow.step === 'new'
            ? t('security.newPin')
            : t('security.confirmPin');
    return (
      <Screen style={{ alignItems: 'center', gap: theme.spacing.lg }}>
        <Text variant="label">{prompt}</Text>
        <PinPad value={pin} onChange={onPin} disabled={busy} shake={shake} />
        {message ? (
          <Text color={theme.colors.error.fg} accessibilityLiveRegion="assertive">
            {message}
          </Text>
        ) : null}
        <Button
          title={tc('cancel')}
          variant="ghost"
          onPress={() => {
            setFlow(null);
            setPin('');
            setMessage(undefined);
          }}
        />
      </Screen>
    );
  }

  return (
    <Screen>
      {noMoreCodes ? (
        <Card>
          <Text>{t('security.noMoreCodes')}</Text>
        </Card>
      ) : null}
      {message ? <Text color={theme.colors.error.fg}>{message}</Text> : null}
      {notice ? <Text color={theme.colors.success.fg}>{notice}</Text> : null}

      {quickUnlock.available ? (
        <Card>
          <Text variant="heading">{t('security.pin')}</Text>
          <Text muted>{enrolled ? t('quickUnlock.on') : t('quickUnlock.off')}</Text>
          {enrolled ? (
            <>
              <Button
                title={t('security.changePin')}
                variant="secondary"
                disabled={busy}
                onPress={() => setFlow({ kind: 'change', step: 'current', current: '', next: '' })}
              />
              <Button
                title={t('quickUnlock.turnOff')}
                variant="ghost"
                disabled={busy}
                onPress={async () => {
                  if (
                    await confirmAction(
                      t('quickUnlock.turnOff'),
                      t('quickUnlock.turnOffConfirm'),
                      t('quickUnlock.turnOff'),
                    )
                  )
                    void run(auth.turnOffQuickUnlock);
                }}
              />
            </>
          ) : (
            <Button title={t('quickUnlock.setup')} onPress={() => router.push('/pin-setup')} />
          )}
        </Card>
      ) : null}

      {enrolled ? (
        <Card>
          <Text variant="heading">{t('security.biometric', { kind })}</Text>
          {quickUnlock.biometric.available ? (
            <>
              <StatusBadge
                tone={quickUnlock.device?.biometric ? 'success' : 'neutral'}
                label={
                  quickUnlock.device?.biometric
                    ? t('security.biometricOn')
                    : t('security.biometricOff')
                }
              />
              {quickUnlock.device?.biometric ? (
                <Button
                  title={t('security.turnOffAction')}
                  variant="secondary"
                  disabled={busy}
                  onPress={() => void run(auth.disableBiometric)}
                />
              ) : (
                <Button
                  title={t('security.turnOn')}
                  disabled={busy}
                  onPress={() => setFlow({ kind: 'biometric' })}
                />
              )}
            </>
          ) : (
            <Text muted>
              {quickUnlock.biometric.reason === 'not_enrolled'
                ? t('security.biometricNotEnrolled', { kind })
                : t('security.biometricNoHardware')}
            </Text>
          )}
        </Card>
      ) : null}

      {enrolled ? (
        <Card>
          <OptionPicker
            label={t('security.autoLock')}
            options={AUTO_LOCK_OPTIONS.map((v) => ({
              value: autoLockValue(v),
              label: t(`security.autoLock.${autoLockValue(v) as '0' | '1' | '5' | '15' | 'never'}`),
            }))}
            value={autoLockValue(autoLock)}
            onChange={(v) => void setAutoLock(parseAutoLock(v))}
          />
          <Text muted variant="caption">
            {t('security.autoLockHint', { kind })}
          </Text>
        </Card>
      ) : null}

      <Card>
        <Text variant="heading">{t('security.devices')}</Text>
        {devices.error && !devices.data ? (
          <StateView kind="error" error={devices.error} onRetry={devices.reload} />
        ) : !devices.data ? (
          <StateView kind="loading" />
        ) : devices.data.devices.length === 0 ? (
          <Text muted>{t('security.devicesEmpty')}</Text>
        ) : (
          devices.data.devices.map((d) => (
            <Card key={d.id}>
              <Text variant="label">{d.name}</Text>
              {d.current ? <StatusBadge tone="success" label={t('security.thisDevice')} /> : null}
              <Text muted variant="caption">
                {d.lastUsedAt
                  ? t('security.lastUsed', { date: formatDateTime(d.lastUsedAt, locale) })
                  : t('security.neverUsed')}
              </Text>
              <Button
                title={t('security.remove')}
                variant="ghost"
                disabled={busy}
                onPress={async () => {
                  if (
                    !(await confirmAction(
                      t('security.remove'),
                      t('security.removeConfirm', { name: d.name }),
                      t('security.remove'),
                    ))
                  )
                    return;
                  void run(async () => {
                    if (d.id === quickUnlock.device?.deviceId) await auth.turnOffQuickUnlock();
                    else await api.request('DELETE', `/auth/devices/${d.id}`);
                    devices.reload();
                  });
                }}
              />
            </Card>
          ))
        )}
      </Card>

      <Button
        title={t('security.signOutAll')}
        variant="secondary"
        disabled={busy}
        onPress={async () => {
          if (
            !(await confirmAction(
              t('security.signOutAll'),
              t('security.signOutAllConfirm', { kind }),
              t('security.signOutAll'),
            ))
          )
            return;
          void run(async () => {
            await auth.signOutEverywhere();
            router.replace({ pathname: '/sign-in', params: { password: '1' } });
          });
        }}
      />
    </Screen>
  );
}
