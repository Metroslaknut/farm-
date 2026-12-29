import { useState, type FormEvent } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../../../auth/AuthContext';
import { mfaChallenge, mustSignInAgain } from '../../../auth/mfaChallenge';
import { errorMessage } from '../../../lib/format';
import '../../../components/admin/admin.css';
import { useAdminI18n } from '../../../components/admin/i18n';
import { LanguageToggle } from '../../../components/layout/LanguageToggle';
import { PasswordInput } from '../../../components/ui/PasswordInput';

export default function AdminLogin() {
  const { status, login, verifyMfa } = useAuth();
  const { t } = useAdminI18n();
  const navigate = useNavigate();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from ?? '/admin';
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [needsCode, setNeedsCode] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  if (status === 'authenticated') return <Navigate to={from} replace />;

  /** Back to the first step: the typed name stays, the password and the challenge do not. */
  const startAgain = (message?: string) => {
    mfaChallenge.clear();
    setNeedsCode(false);
    setCode('');
    setPassword('');
    setError(message);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const form = event.currentTarget as HTMLFormElement;
    setBusy(true);
    setError(undefined);
    try {
      if (needsCode) {
        await verifyMfa(code.trim());
        navigate(from, { replace: true });
      } else if ((await login(identifier.trim(), password)) === 'mfa_required') {
        setNeedsCode(true);
      } else {
        navigate(from, { replace: true });
      }
    } catch (e) {
      if (needsCode && mustSignInAgain(e)) {
        const expired = (e as { code?: unknown }).code === 'INVALID_TOKEN';
        return startAgain(expired ? t('login.expired') : errorMessage(e));
      }
      setError(errorMessage(e));
      // Back to the code box, so its error is read out and the next try can be typed at once.
      if (needsCode) form.querySelector('input')?.focus();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="adm-root">
      <main className="adm-login">
        <div className="adm-login__lang">
          <LanguageToggle />
        </div>
        <div className="adm-card">
          <h1>{needsCode ? t('login.adminTitle') : t('login.title')}</h1>
          <form className="adm-form" onSubmit={submit}>
            {!needsCode ? (
              <>
                <label className="adm-field">
                  <span>{t('login.identifier')}</span>
                  <input
                    autoComplete="username"
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    required
                  />
                </label>
                <label className="adm-field">
                  <span>{t('login.password')}</span>
                  <PasswordInput
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                  />
                </label>
              </>
            ) : (
              <label className="adm-field">
                <span>
                  {t('login.code')}
                  <span aria-hidden="true"> *</span>
                </span>
                <input
                  autoComplete="one-time-code"
                  // Recovery codes contain letters: no numeric keypad, and no "corrections".
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  maxLength={20}
                  aria-invalid={error ? true : undefined}
                  aria-describedby={error ? 'adm-login-error' : undefined}
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  required
                  autoFocus
                />
              </label>
            )}
            {error && (
              <p id="adm-login-error" className="adm-error" role="alert">
                {error}
              </p>
            )}
            <button type="submit" className="adm-btn adm-btn--primary" disabled={busy}>
              {busy ? t('login.signingIn') : needsCode ? t('login.verify') : t('login.signIn')}
            </button>
            {needsCode && (
              <button
                type="button"
                className="adm-btn"
                disabled={busy}
                onClick={() => startAgain()}
              >
                {t('login.back')}
              </button>
            )}
          </form>
        </div>
      </main>
    </div>
  );
}
