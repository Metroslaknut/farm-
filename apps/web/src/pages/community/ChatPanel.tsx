import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  REALTIME_EVENTS,
  type ConversationDTO,
  type FriendRequestDTO,
  type PublicAuthor,
} from '@farmplus/shared-types';
import { api } from '../../api';
import { useAuth } from '../../auth/AuthContext';
import { Alert, Button } from '../../components/ui';
import { buttonClass } from '../../components/ui/Button';
import { useT } from '../../i18n';
import { errorMessage } from '../../lib/format';
import { useInbox } from '../../lib/inbox';
import { Thread } from '../inbox/MessagesPage';
import { useDateFormat } from './localize';
import { useDebouncedValue } from '../../hooks/useDebouncedValue';
import { FindFriendsDialog } from './FindFriendsDialog';
import { Highlight } from './Highlight';
import './chat-panel.css';

type Tab = 'chats' | 'friends';

/**
 * The community's right column (1200px and up), Messenger-like: "Chats" (every conversation, newest first, unread
 * marked) and "Friends" (mutual follows; 💬 opens or starts a chat). A conversation opens in the lower part of the
 * panel. It is the existing chat (`/conversations`): same messages, unread counts, live updates, block and report.
 * The unread badge is the same number as the header's message icon. Signed out: an invitation to sign in.
 */
export function ChatPanel() {
  const t = useT('community');
  const { status } = useAuth();
  if (status !== 'authenticated')
    return (
      <section className="chat-panel" aria-label={t('chat.title')}>
        <h2 className="chat-panel__title">{t('chat.title')}</h2>
        <p className="chat-panel__muted">{t('chat.signInBody')}</p>
        <Link
          className={buttonClass({ variant: 'primary' })}
          to="/farms/sign-in"
          state={{ from: '/community' }}
        >
          {t('chat.signIn')}
        </Link>
      </section>
    );
  return <SignedInPanel />;
}

function SignedInPanel() {
  const t = useT('community');
  const { counts, client, refresh } = useInbox();
  const { relative } = useDateFormat();
  const [tab, setTab] = useState<Tab>('chats');
  const [openId, setOpenId] = useState<string>();
  const [convs, setConvs] = useState<ConversationDTO[]>();
  const [friends, setFriends] = useState<PublicAuthor[]>();
  const [error, setError] = useState<string>();
  const [starting, setStarting] = useState<string>();
  const [requests, setRequests] = useState<{ items: FriendRequestDTO[]; total: number }>();
  const [answering, setAnswering] = useState<string>();
  const [findOpen, setFindOpen] = useState(false);
  // One search box under the tabs: chats by name or last message, friends by name (round 2 task 7).
  const [searchText, setSearchText] = useState('');
  const query = useDebouncedValue(searchText.trim(), 300);
  const needle = query.toLocaleLowerCase();
  const shownConvs = needle
    ? convs?.filter(
        (c) =>
          c.counterpartName.toLocaleLowerCase().includes(needle) ||
          (c.lastMessage?.preview ?? '').toLocaleLowerCase().includes(needle),
      )
    : convs;
  const shownFriends = needle
    ? friends?.filter((f) => f.displayName.toLocaleLowerCase().includes(needle))
    : friends;

  const loadChats = useCallback(async () => {
    try {
      const res = await api.request<{ items: ConversationDTO[] }>('GET', '/conversations', {
        query: { limit: 30 },
      });
      setConvs(res.items);
      setError(undefined);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, []);
  const loadFriends = useCallback(async () => {
    try {
      const res = await api.request<{ items: PublicAuthor[] }>('GET', '/users/me/friends');
      setFriends(res.items);
      setError(undefined);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, []);

  const loadRequests = useCallback(async () => {
    try {
      setRequests(
        await api.request<{ items: FriendRequestDTO[]; total: number }>(
          'GET',
          '/users/me/friend-requests',
        ),
      );
    } catch {
      // the badge is a nicety: the friends list still works without it
    }
  }, []);
  useEffect(() => {
    void Promise.resolve().then(() => loadRequests());
  }, [loadRequests, counts.notifications]);
  // Accept = follow back (now friends); decline = the request leaves the list (their follow stays).
  const answer = async (userId: string, accept: boolean) => {
    setAnswering(userId);
    setError(undefined);
    try {
      if (accept) await api.request('POST', `/users/${userId}/follow`);
      else await api.request('POST', `/users/me/friend-requests/${userId}/decline`);
      await Promise.all([loadRequests(), accept ? loadFriends() : undefined]);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setAnswering(undefined);
    }
  };

  // The list follows the unread counter (it changes on every new message, also from other tabs and devices).
  useEffect(() => {
    void Promise.resolve().then(() => loadChats());
  }, [loadChats, counts.messages]);
  useEffect(() => {
    if (tab === 'friends' && friends === undefined)
      void Promise.resolve().then(() => loadFriends());
  }, [tab, friends, loadFriends]);
  useEffect(() => {
    if (!client) return;
    const offs = [
      client.on(REALTIME_EVENTS.conversation, () => void loadChats()),
      client.onResync(() => void loadChats()),
    ];
    return () => offs.forEach((off) => off());
  }, [client, loadChats]);

  const startChat = async (friend: PublicAuthor) => {
    setStarting(friend.id);
    try {
      const res = await api.request<{ conversation: ConversationDTO }>(
        'POST',
        '/conversations/direct',
        { body: { userId: friend.id } },
      );
      setOpenId(res.conversation.id);
      void loadChats();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setStarting(undefined);
    }
  };

  const unread = counts.messages;
  return (
    <section className="chat-panel" aria-label={t('chat.title')} data-open={Boolean(openId)}>
      <div className="chat-panel__tabs" role="tablist" aria-label={t('chat.title')}>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'chats'}
          onClick={() => {
            setTab('chats');
            setSearchText('');
          }}
        >
          {t('chat.tabChats')}
          {unread > 0 && (
            <span className="chat-panel__badge" aria-label={t('chat.unread', { count: unread })}>
              {unread > 99 ? '99+' : unread}
            </span>
          )}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'friends'}
          onClick={() => {
            setTab('friends');
            setSearchText('');
          }}
        >
          {t('chat.tabFriends')}
          {!!requests?.total && (
            <span
              className="chat-panel__badge"
              aria-label={t('friends.requestsCount', { count: requests.total })}
            >
              {requests.total > 99 ? '99+' : requests.total}
            </span>
          )}
        </button>
      </div>
      <label className="chat-panel__search">
        <span className="ds-sr-only">
          {t(tab === 'chats' ? 'friends.searchChats' : 'friends.searchFriends')}
        </span>
        <input
          type="search"
          value={searchText}
          placeholder={t(tab === 'chats' ? 'friends.searchChats' : 'friends.searchFriends')}
          onChange={(event) => setSearchText(event.target.value)}
        />
      </label>
      {error && <Alert tone="danger">{error}</Alert>}
      <div className="chat-panel__list" role="tabpanel">
        {tab === 'chats' ? (
          convs === undefined ? (
            <p role="status" className="chat-panel__muted">
              {t('common.loading')}
            </p>
          ) : convs.length === 0 ? (
            <p className="chat-panel__muted">{t('chat.empty')}</p>
          ) : !shownConvs?.length ? (
            <p className="chat-panel__muted">{t('friends.noMatch', { q: query })}</p>
          ) : (
            <ul aria-label={t('chat.tabChats')}>
              {shownConvs.map((c) => (
                <li key={c.id}>
                  <button
                    type="button"
                    className="chat-panel__row"
                    data-unread={c.unread > 0}
                    aria-current={c.id === openId ? 'true' : undefined}
                    onClick={() => setOpenId(c.id)}
                  >
                    <span className="chat-panel__avatar" aria-hidden="true">
                      {c.counterpartName.slice(0, 1)}
                    </span>
                    <span className="chat-panel__text">
                      <span className="chat-panel__name">
                        <Highlight text={c.counterpartName} query={query} />
                      </span>
                      <span className="chat-panel__preview">
                        {c.lastMessage ? (
                          <Highlight text={c.lastMessage.preview} query={query} />
                        ) : (
                          t('chat.noMessages')
                        )}
                      </span>
                    </span>
                    <span className="chat-panel__meta">
                      {c.lastMessage && (
                        <time dateTime={c.lastMessage.at}>{relative(c.lastMessage.at)}</time>
                      )}
                      {c.unread > 0 && (
                        <span
                          className="chat-panel__dot"
                          aria-label={t('chat.unread', { count: c.unread })}
                        />
                      )}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )
        ) : (
          <>
            <div className="chat-panel__friends-head">
              <Button size="sm" variant="ghost" onClick={() => setFindOpen(true)}>
                ➕ {t('friends.add')}
              </Button>
            </div>
            {!!requests?.items.length && !query && (
              <section aria-label={t('friends.requests')} className="chat-panel__requests">
                <h3 className="chat-panel__subtitle">
                  {t('friends.requests')}{' '}
                  <span className="chat-panel__muted">{requests.total}</span>
                </h3>
                <ul>
                  {requests.items.map((r) => (
                    <li key={r.user.id} className="chat-panel__friend">
                      <Link
                        to={`/community/users/${r.user.id}`}
                        className="chat-panel__friend-link"
                      >
                        <span className="chat-panel__avatar" aria-hidden="true">
                          {r.user.displayName.slice(0, 1)}
                        </span>
                        <span className="chat-panel__name">{r.user.displayName}</span>
                      </Link>
                      <Button
                        size="sm"
                        variant="primary"
                        loading={answering === r.user.id}
                        onClick={() => void answer(r.user.id, true)}
                      >
                        {t('friends.accept')}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={answering === r.user.id}
                        onClick={() => void answer(r.user.id, false)}
                      >
                        {t('friends.decline')}
                      </Button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {friends === undefined ? (
              <p role="status" className="chat-panel__muted">
                {t('common.loading')}
              </p>
            ) : friends.length === 0 ? (
              <p className="chat-panel__muted">{t('chat.friendsEmpty')}</p>
            ) : !shownFriends?.length ? (
              <p className="chat-panel__muted">{t('friends.noMatch', { q: query })}</p>
            ) : (
              <ul aria-label={t('chat.tabFriends')}>
                {shownFriends.map((f) => (
                  <li key={f.id} className="chat-panel__friend">
                    <Link to={`/community/users/${f.id}`} className="chat-panel__friend-link">
                      <span className="chat-panel__avatar" aria-hidden="true">
                        {f.displayName.slice(0, 1)}
                      </span>
                      <span className="chat-panel__name">
                        <Highlight text={f.displayName} query={query} />
                      </span>
                    </Link>
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={t('chat.message', { name: f.displayName })}
                      loading={starting === f.id}
                      onClick={() => void startChat(f)}
                    >
                      <span aria-hidden="true">💬</span>
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
      {openId && (
        <div className="chat-panel__window">
          <Thread
            key={openId}
            id={openId}
            onBack={() => setOpenId(undefined)}
            onChanged={() => {
              void loadChats();
              refresh();
            }}
          />
        </div>
      )}
      <FindFriendsDialog
        open={findOpen}
        onClose={() => setFindOpen(false)}
        onChanged={() => {
          void loadFriends();
          void loadRequests();
        }}
      />
      {/* The full chat page, with the conversation open here still selected. */}
      <Link
        to={openId ? `/farms/messages/${openId}` : '/farms/messages'}
        className="chat-panel__all"
      >
        {t('chat.openAll')}
      </Link>
    </section>
  );
}
