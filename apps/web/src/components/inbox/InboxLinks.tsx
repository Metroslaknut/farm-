import { useCallback, useEffect, useId, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  REALTIME_EVENTS,
  type NotificationDTO,
  type NotificationPage,
} from '@farmplus/shared-types';
import { api } from '../../api';
import { useT, useLocale } from '../../i18n';
import { errorMessage } from '../../lib/format';
import { useInbox } from '../../lib/inbox';
import { notificationText } from '../../pages/inbox/notificationText';
import { Icon } from '../layout/Icon';
import './inbox.css';

const shown = (n: number) => (n > 99 ? '99+' : String(n));

/** Header shortcuts: a signed-in user's notification preview and separate message counter. */
export function InboxLinks() {
  const { counts, state, client, refresh } = useInbox();
  const t = useT('layout');
  const ti = useT('inbox');
  const [locale] = useLocale();
  const panelId = useId();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<NotificationDTO[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>();

  const load = useCallback(async () => {
    setLoading(true);
    setError(undefined);
    try {
      const page = await api.request<NotificationPage>('GET', '/notifications', {
        query: { limit: 5 },
      });
      setItems(page.items);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!client) return;
    return client.on(REALTIME_EVENTS.notification, (notification: NotificationDTO) => {
      setItems((previous) =>
        [notification, ...previous.filter((item) => item.id !== notification.id)].slice(0, 5),
      );
    });
  }, [client]);

  useEffect(() => {
    if (!open) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('keydown', closeOnEscape);
    return () => document.removeEventListener('keydown', closeOnEscape);
  }, [open]);

  const markRead = (notification: NotificationDTO) => {
    if (notification.readAt) return;
    void api
      .request('POST', `/notifications/${notification.id}/read`)
      .then(refresh)
      .catch((e: unknown) => setError(errorMessage(e)));
  };

  if (!client) return null;
  return (
    <span className="inbox-links">
      <span className="inbox-notification-menu">
        <button
          type="button"
          className="inbox-link"
          aria-label={t('inbox.notifications', { count: counts.notifications })}
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => {
            const next = !open;
            setOpen(next);
            if (next) void load();
          }}
        >
          <Icon name="bell" />
          {counts.notifications > 0 && (
            <span className="inbox-badge">{shown(counts.notifications)}</span>
          )}
        </button>
        {open && (
          <div
            id={panelId}
            className="inbox-notification-popover"
            role="dialog"
            aria-label={ti('notifications.title')}
          >
            <h2>{ti('notifications.title')}</h2>
            {error && (
              <p className="inbox-popover-error" role="alert">
                {error}
              </p>
            )}
            {loading ? (
              <p role="status">{ti('loading')}</p>
            ) : items.length ? (
              <ul>
                {items.map((notification) => {
                  const text = notificationText(ti, locale, notification);
                  return (
                    <li key={notification.id} data-unread={!notification.readAt}>
                      <Link
                        to={notification.link ?? '/notifications'}
                        onClick={() => {
                          markRead(notification);
                          setOpen(false);
                        }}
                      >
                        <strong>{text.title}</strong>
                        <span>{text.body}</span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p>{ti('notifications.empty')}</p>
            )}
            <Link
              className="inbox-notification-all"
              to="/notifications"
              onClick={() => setOpen(false)}
            >
              {ti('notifications.title')}
            </Link>
          </div>
        )}
      </span>
      <Link
        to="/farms/messages"
        className="inbox-link"
        aria-label={t('inbox.messages', { count: counts.messages })}
      >
        <Icon name="chat" />
        {counts.messages > 0 && <span className="inbox-badge">{shown(counts.messages)}</span>}
      </Link>
      {state === 'reconnecting' && (
        <span className="inbox-status" role="status" title={t('inbox.reconnecting')}>
          ⟳
        </span>
      )}
    </span>
  );
}
