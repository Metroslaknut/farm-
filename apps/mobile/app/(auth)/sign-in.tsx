import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { useAuth } from '@/auth/AuthProvider';
import { mustSignInAgain } from '@/auth/mfa';
import { toViewError } from '@/api/errors';
import { SocialSignIn } from '@/components/auth/SocialSignIn';
import { Button, LanguageSwitch, Screen, Text, TextField } from '@/components/ui';
import { useT } from '@/i18n';
import { safeRedirect } from '@/lib/deep-links';
import { errorText } from '@/lib/messages';
import { parseIdentifier } from '@/lib/phone';
import { theme } from '@/theme';

export default function SignInScreen() {
  const { signIn, verifyMfa, hasMfaChallenge, cancelMfa, quickUnlock, shouldOfferQuickUnlock } =
    useAuth();
  const router = useRouter();
  const t = useT('auth');
  const {
    redirect,
    notice,
    mfa,
    password: passwordParam,
  } = useLocalSearchParams<{
    redirect?: string;
    /** A notice to show by code (`verify_email`), so it is in the reader's language. */
    notice?: string;
    /** Set when a social sign-in or the PIN needs the administrator's code (the MFA token is held by AuthProvider). */
    mfa?: string;
    /** "Use password instead" from the PIN screen: stay here even though a PIN is set up. */
    password?: string;
  }>();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [needsCode, setNeedsCode] = useState(() => mfa === '1' && hasMfaChallenge());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  // A PIN is set up on this phone: sign in with it instead (the PIN screen links back here).
  useEffect(() => {
    if (quickUnlock.device && passwordParam !== '1' && mfa !== '1')
      router.replace({ pathname: '/unlock', params: redirect ? { redirect } : {} });
  }, [quickUnlock.device, passwordParam, mfa, redirect, router]);

  /** Signed in: once per account, offer a PIN for next time; otherwise go where the user was heading. */
  const done = async () => {
    const target = safeRedirect(redirect);
    if (await shouldOfferQuickUnlock().catch(() => false))
      router.replace({ pathname: '/pin-setup', params: { offer: '1', redirect: target } });
    else router.replace(target as '/');
  };

  /** Back to the first step: the typed name stays, the password and the challenge do not. */
  const startAgain = (message?: string) => {
    cancelMfa();
    setNeedsCode(false);
    setCode('');
    setPassword('');
    setError(message);
  };

  const submit = async () => {
    setBusy(true);
    setError(undefined);
    try {
      if (needsCode) await verifyMfa(code.trim());
      // Phones are stored in E.164: accept 0812345678 as well as +66812345678.
      else if (
        (await signIn(parseIdentifier(identifier)?.value ?? identifier.trim(), password)) ===
        'mfa_required'
      )
        return setNeedsCode(true);
      await done();
    } catch (e) {
      if (needsCode && mustSignInAgain(e))
        return startAgain(
          (e as { code?: unknown }).code === 'INVALID_TOKEN' ? t('mfa.signInAgain') : errorText(e),
        );
      setError(toViewError(e).kind === 'offline' ? toViewError(e).message : errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen>
      <LanguageSwitch />
      {notice === 'verify_email' ? (
        <Text color={theme.colors.success.fg}>{t('signIn.verifyEmailNotice')}</Text>
      ) : null}
      {needsCode ? (
        <>
          <Text variant="heading" accessibilityRole="header">
            {t('signIn.adminTitle')}
          </Text>
          <TextField
            key="code"
            label={`${t('signIn.code')} *`}
            value={code}
            onChangeText={(value) => {
              setCode(value);
              setError(undefined);
            }}
            // Recovery codes contain letters: the normal keyboard, without "corrections".
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="one-time-code"
            textContentType="oneTimeCode"
            maxLength={20}
            autoFocus
            onSubmitEditing={() => {
              if (code.trim() && !busy) void submit();
            }}
            error={error}
          />
        </>
      ) : (
        <>
          <TextField
            label={t('signIn.identifier')}
            value={identifier}
            onChangeText={setIdentifier}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="email-address"
            autoComplete="username"
          />
          <TextField
            label={t('signIn.password')}
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            autoComplete="current-password"
            textContentType="password"
            error={error}
          />
        </>
      )}
      <Button
        title={needsCode ? t('signIn.verify') : t('signIn.submit')}
        loading={busy}
        disabled={needsCode ? !code.trim() : !identifier || !password}
        onPress={submit}
      />
      {needsCode && (
        <Button
          title={t('signIn.back')}
          variant="ghost"
          disabled={busy}
          onPress={() => startAgain()}
        />
      )}
      {!needsCode && (
        <SocialSignIn
          disabled={busy}
          onAuthenticated={() => void done()}
          onMfaRequired={() => {
            setError(undefined);
            setNeedsCode(true);
          }}
        />
      )}
      {!needsCode && (
        <Button
          title={t('signIn.createAccount')}
          variant="ghost"
          onPress={() => router.replace('/register')}
        />
      )}
    </Screen>
  );
}
