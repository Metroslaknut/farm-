import { useEffect, useState, type FormEvent } from 'react';
import { Alert, Button, Card, TextField } from '../../components/ui';
import { isAdministrator, useAuth } from '../../auth/AuthContext';
import { api } from '../../api';
import { errorMessage } from '../../lib/format';
import { mfaNotice } from '../../lib/mfaNotice';
import { useT } from '../../i18n';
import { PasskeysCard } from './PasskeysCard';

/** People who switched two-step verification on before it became administrators-only are told once. */
function NoMoreCodesNotice({ userId }: { userId: string }) {
  const t = useT('layout');
  const [show] = useState(() => mfaNotice.isNew(userId));
  useEffect(() => mfaNotice.markSeen(userId), [userId]);
  return show ? <Alert tone="info">{t('accountSettings.noMoreCodes')}</Alert> : null;
}

export default function AccountSettingsPage() {
  const auth = useAuth();
  const { user, reload } = auth;
  const t = useT('layout');
  const [displayName, setDisplayName] = useState(user?.displayName ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [saved, setSaved] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(undefined);
    setSaved(false);
    try {
      await api.request('PATCH', '/users/me', { body: { displayName: displayName.trim() } });
      await reload();
      setSaved(true);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {user?.mfaEnabled && !isAdministrator(auth) && <NoMoreCodesNotice userId={user.id} />}
      <Card title={t('accountSettings.title')} headingLevel={1} style={{ maxWidth: '36rem' }}>
        <form onSubmit={submit} noValidate>
          <TextField
            label={t('accountSettings.displayName')}
            value={displayName}
            onChange={(event) => setDisplayName(event.target.value)}
            required
            maxLength={80}
          />
          {error && <Alert tone="danger">{error}</Alert>}
          {saved && <Alert tone="success">{t('accountSettings.saved')}</Alert>}
          <Button
            type="submit"
            variant="primary"
            loading={busy}
            style={{ marginTop: 'var(--ds-space-3)' }}
          >
            {t('accountSettings.save')}
          </Button>
        </form>
      </Card>
      <PasskeysCard />
    </>
  );
}
