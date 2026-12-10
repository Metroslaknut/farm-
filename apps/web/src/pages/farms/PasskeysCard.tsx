import type { PasskeyDTO } from '@farmplus/shared-types';
import { useState } from 'react';
import { api } from '../../api';
import { Alert, Button, Card, Modal, PasswordField } from '../../components/ui';
import { useLocale, useT } from '../../i18n';
import { formatDate } from '@farmplus/i18n';
import { errorMessage } from '../../lib/format';
import { addPasskey, passkeyCancelled, passkeysSupported } from '../../lib/passkeys';
import { useAsync } from '../../lib/useAsync';

/** Account settings → Passkeys: sign in with Face ID, fingerprint or the device PIN instead of the password. */
export function PasskeysCard() {
  const t = useT('layout');
  const [locale] = useLocale();
  const list = useAsync(
    (signal) => api.request<{ passkeys: PasskeyDTO[] }>('GET', '/auth/passkeys', { signal }),
    [],
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [askPassword, setAskPassword] = useState(false);
  const [password, setPassword] = useState('');
  const [removing, setRemoving] = useState<PasskeyDTO | null>(null);
  const supported = passkeysSupported();

  const add = async (withPassword?: string) => {
    setBusy(true);
    setError(undefined);
    setNotice(undefined);
    try {
      await addPasskey(withPassword);
      setAskPassword(false);
      setPassword('');
      setNotice(t('passkeys.added'));
      list.reload();
    } catch (e) {
      if ((e as { code?: string }).code === 'RECENT_SIGN_IN_REQUIRED') setAskPassword(true);
      else if (!passkeyCancelled(e)) setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!removing) return;
    setBusy(true);
    setError(undefined);
    try {
      await api.request('DELETE', `/auth/passkeys/${removing.id}`);
      setRemoving(null);
      list.reload();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card
      title={t('passkeys.title')}
      headingLevel={2}
      style={{ maxWidth: '36rem', marginTop: 'var(--ds-space-4)' }}
    >
      <p>{t('passkeys.intro')}</p>
      {!supported && <Alert tone="info">{t('passkeys.unsupported')}</Alert>}
      {list.error && <Alert tone="danger">{list.error}</Alert>}
      {!list.data && !list.error && <p role="status">{t('passkeys.loading')}</p>}
      {list.data && list.data.passkeys.length === 0 && <p>{t('passkeys.none')}</p>}
      {list.data && list.data.passkeys.length > 0 && (
        <ul className="ds-stack" style={{ listStyle: 'none', padding: 0 }}>
          {list.data.passkeys.map((p) => (
            <li key={p.id} className="ds-row" style={{ justifyContent: 'space-between' }}>
              <span>
                <strong>{p.name}</strong>
                <br />
                <small>
                  {t('passkeys.added.on', { date: formatDate(p.createdAt, locale) })}
                  {' · '}
                  {p.lastUsedAt
                    ? t('passkeys.lastUsed', { date: formatDate(p.lastUsedAt, locale) })
                    : t('passkeys.neverUsed')}
                  {p.synced ? ` · ${t('passkeys.synced')}` : ''}
                </small>
              </span>
              <Button size="sm" variant="ghost" onClick={() => setRemoving(p)}>
                {t('passkeys.remove')}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {error && <Alert tone="danger">{error}</Alert>}
      {notice && <Alert tone="success">{notice}</Alert>}
      {askPassword ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void add(password);
          }}
        >
          <PasswordField
            label={t('passkeys.password')}
            hint={t('passkeys.passwordWhy')}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoComplete="current-password"
            required
          />
          <Button type="submit" variant="primary" loading={busy} disabled={!password}>
            {t('passkeys.add')}
          </Button>
        </form>
      ) : (
        supported && (
          <Button variant="primary" loading={busy} onClick={() => void add()}>
            {t('passkeys.add')}
          </Button>
        )
      )}
      <Modal
        open={removing !== null}
        onClose={() => setRemoving(null)}
        title={t('passkeys.removeTitle')}
        footer={
          <>
            <Button onClick={() => setRemoving(null)}>{t('passkeys.cancel')}</Button>
            <Button variant="danger" loading={busy} onClick={() => void remove()}>
              {t('passkeys.remove')}
            </Button>
          </>
        }
      >
        <p>{t('passkeys.removeBody', { name: removing?.name ?? '' })}</p>
      </Modal>
    </Card>
  );
}
