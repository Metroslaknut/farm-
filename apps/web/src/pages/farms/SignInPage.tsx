import { useState, type FormEvent } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { publicApi } from '../../api';
import { useAuth } from '../../auth/AuthContext';
import { Alert, Button, Card, PasswordField, TextField } from '../../components/ui';
import { useT } from '../../i18n';
import { errorMessage } from '../../lib/format';
import { passkeyCancelled, passkeysSupported, signInWithPasskey } from '../../lib/passkeys';
import { errorCode } from './auth/messages';
import { SocialButtons } from './auth/SocialButtons';
import './auth/auth.css';

export default function SignInPage() {
  const { status, login, verifyMfa, completeSignIn } = useAuth();
  const t = useT('auth');
  const navigate = useNavigate();
  // `mfa`: a social sign-in came back needing the second factor (the challenge is already held by AuthContext).
  const state = useLocation().state as { from?: string; mfa?: boolean } | null;
  const from = state?.from ?? '/farms';
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [needsCode, setNeedsCode] = useState(state?.mfa === true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  /** Empty boxes are flagged under the box itself before anything is sent (staging QA Q8). */
  const [missing, setMissing] = useState<{
    identifier?: boolean;
    password?: boolean;
    code?: boolean;
  }>({});
  // ACCOUNT_NOT_VERIFIED: offer to send the verification link / code again from here (POST /auth/verify/resend).
  const [unverified, setUnverified] = useState(false);
  const [resending, setResending] = useState(false);
  const [notice, setNotice] = useState<string>();
  const [passkeyBusy, setPasskeyBusy] = useState(false);

  if (status === 'authenticated') return <Navigate to={from} replace />;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const empty = needsCode
      ? { code: !code.trim() }
      : { identifier: !identifier.trim(), password: !password };
    setMissing(empty);
    if (Object.values(empty).some(Boolean)) return;
    setBusy(true);
    setError(undefined);
    setNotice(undefined);
    setUnverified(false);
    try {
      if (needsCode) await verifyMfa(code.trim());
      else if ((await login(identifier.trim(), password)) === 'mfa_required')
        return setNeedsCode(true);
      navigate(from, { replace: true });
    } catch (e) {
      setError(errorMessage(e));
      setUnverified(errorCode(e) === 'ACCOUNT_NOT_VERIFIED');
    } finally {
      setBusy(false);
    }
  };

  /** Passkey: the browser shows the passkeys it has for FARM+ (Face ID, fingerprint or the device PIN unlock it). */
  const passkey = async () => {
    setPasskeyBusy(true);
    setError(undefined);
    setNotice(undefined);
    try {
      if ((await completeSignIn(await signInWithPasskey())) === 'mfa_required')
        return setNeedsCode(true);
      navigate(from, { replace: true });
    } catch (e) {
      if (!passkeyCancelled(e)) setError(errorMessage(e));
    } finally {
      setPasskeyBusy(false);
    }
  };

  const resend = async () => {
    setResending(true);
    setNotice(undefined);
    try {
      await publicApi.request('POST', '/auth/verify/resend', {
        body: { identifier: identifier.trim() },
      });
      setError(undefined);
      setUnverified(false);
      setNotice(t('signIn.resent'));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setResending(false);
    }
  };

  return (
    <Card
      title={t('signIn.title')}
      headingLevel={1}
      style={{ maxWidth: '28rem', margin: '0 auto' }}
    >
      <form onSubmit={submit} noValidate>
        {needsCode ? (
          <TextField
            label={t('signIn.code')}
            value={code}
            onChange={(e) => {
              setCode(e.target.value);
              setMissing((m) => ({ ...m, code: false }));
            }}
            error={missing.code ? t('signIn.errCode') : undefined}
            autoComplete="one-time-code"
            inputMode="numeric"
            required
          />
        ) : (
          <>
            <TextField
              label={t('signIn.identifier')}
              value={identifier}
              onChange={(e) => {
                setIdentifier(e.target.value);
                setMissing((m) => ({ ...m, identifier: false }));
              }}
              error={missing.identifier ? t('signIn.errIdentifier') : undefined}
              autoComplete="username"
              required
            />
            <PasswordField
              label={t('signIn.password')}
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                setMissing((m) => ({ ...m, password: false }));
              }}
              error={missing.password ? t('signIn.errPassword') : undefined}
              autoComplete="current-password"
              required
            />
          </>
        )}
        {error && (
          <Alert tone="danger">
            {error}
            {unverified && (
              <>
                {' '}
                <Button size="sm" loading={resending} onClick={() => void resend()}>
                  {t('checkEmail.resend')}
                </Button>
              </>
            )}
          </Alert>
        )}
        {notice && <Alert tone="success">{notice}</Alert>}
        <Button
          type="submit"
          variant="primary"
          block
          loading={busy}
          style={{ marginTop: 'var(--ds-space-3)' }}
        >
          {needsCode ? t('signIn.verify') : t('signIn.submit')}
        </Button>
      </form>
      {!needsCode && (
        <>
          {passkeysSupported() && (
            <Button
              block
              loading={passkeyBusy}
              onClick={() => void passkey()}
              style={{ marginTop: 'var(--ds-space-3)' }}
            >
              <span aria-hidden="true">🔑</span> {t('signIn.passkey')}
            </Button>
          )}
          <SocialButtons next={from} />
          <p className="auth-footnote">
            <Link to="/farms/forgot-password">{t('signIn.forgot')}</Link>
          </p>
          <p className="auth-footnote">
            {t('signIn.noAccount')} <Link to="/farms/register">{t('signIn.register')}</Link>
          </p>
          <p className="auth-footnote">
            <Link to="/help/sign-in">{t('help.link')}</Link>
          </p>
        </>
      )}
    </Card>
  );
}
