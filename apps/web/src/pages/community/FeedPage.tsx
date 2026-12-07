import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import {
  FEED_SCOPES,
  FEED_SORTS,
  type FeedScope,
  type FeedSort,
  type LiveDTO,
  type PostDTO,
} from '@farmplus/shared-types';
import { api } from '../../api';
import { Alert, Button, Modal, Select, TextField } from '../../components/ui';
import { useAuth } from '../../auth/AuthContext';
import { CommunityComposer } from './CommunityComposer';
import { useT } from '../../i18n';
import { PostCard } from './PostCard';
import { usePagedList } from './usePagedList';
import { useAsync } from '../../lib/useAsync';
import { usePageMeta } from '../../lib/usePageMeta';
import { StoryCarousel } from './StoryCarousel';
import { usePullToRefresh } from './usePullToRefresh';
import './community-feed.css';

const SCOPE_LABEL = {
  all: 'feed.scope.all',
  following: 'feed.scope.following',
  videos: 'feed.scope.videos',
  saved: 'feed.scope.saved',
} as const satisfies Record<FeedScope, string>;
const SORT_LABEL = {
  recent: 'feed.sort.recent',
  trending: 'feed.sort.trending',
  relevant: 'feed.sort.relevant',
  recommended: 'feed.sort.recommended',
} as const satisfies Record<FeedSort, string>;

/** `/community`: composer + paginated feed. */
export default function FeedPage() {
  const t = useT('community');
  usePageMeta(t('feed.title'));
  const { status, user } = useAuth();
  const signedIn = status === 'authenticated';
  const { pathname } = useLocation();
  const openComposer = useRef<(() => void) | null>(null);
  const [searchParams, setSearchParams] = useSearchParams();
  const queryText = searchParams.get('q') ?? '';
  const hashtag = searchParams.get('hashtag') ?? '';
  const [loginPrompt, setLoginPrompt] = useState(false);
  // The scope is in the address (`?scope=saved` from the side menu), so it can be linked to; signed out it is "all".
  const urlScope = searchParams.get('scope');
  const scope: FeedScope =
    signedIn && (FEED_SCOPES as readonly string[]).includes(urlScope ?? '')
      ? (urlScope as FeedScope)
      : 'all';
  const setScope = (next: FeedScope) =>
    setSearchParams((prev) => {
      const params = new URLSearchParams(prev);
      if (next === 'all') params.delete('scope');
      else params.set('scope', next);
      return params;
    });
  const [sort, setSort] = useState<FeedSort>('recent');
  const feed = usePagedList<PostDTO>(signedIn ? '/posts' : '/posts/public', {
    scope,
    sort,
    limit: 10,
    ...(queryText ? { q: queryText } : {}),
    ...(hashtag ? { hashtag } : {}),
  });
  const live = useAsync(
    (signal) =>
      api.request<{ items: LiveDTO[] }>('GET', signedIn ? '/live' : '/live/public', {
        query: signedIn ? { state: 'live', limit: 20 } : { limit: 20 },
        signal,
      }),
    [signedIn],
  );
  const liveItems = live.data?.items.filter((item) => Boolean(item.host?.displayName)) ?? [];
  const sentinel = useRef<HTMLDivElement>(null);
  const { hasMore, loading, loadMore } = feed;
  const pull = usePullToRefresh(() => Promise.all([feed.reload(), live.reload()]));
  /** People to follow: authors in the loaded feed other than me (no separate suggestions API). */
  const suggested = [
    ...new Map(
      feed.items
        .filter((p) => p.author.id !== user?.id)
        .map((p) => [p.author.id, p.author] as const),
    ).values(),
  ].slice(0, 5);
  const side = [
    { to: '/community', label: t('side.feed'), icon: '📰' },
    { to: '/community/groups', label: t('side.groups'), icon: '👥' },
    { to: '/videos', label: t('side.videos'), icon: '🎬' },
    { to: '/live', label: t('side.live'), icon: '🔴' },
    ...(user
      ? [
          { to: `/community/users/${user.id}`, label: t('side.profile'), icon: '🙂' },
          { to: '/community?scope=saved', label: t('side.saved'), icon: '🔖' },
        ]
      : []),
  ];
  const here = pathname + (scope === 'saved' ? '?scope=saved' : '');

  const search = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    const value = String(formData.get('communitySearch') ?? '').trim();
    const next = new URLSearchParams();
    if (value.startsWith('#') && value.length > 1)
      next.set('hashtag', value.slice(1).toLocaleLowerCase());
    else if (value) next.set('q', value);
    setSearchParams(next);
  };

  useEffect(() => {
    const node = sentinel.current;
    if (!node || !hasMore || loading || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) void loadMore();
      },
      { rootMargin: '500px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasMore, loading, loadMore]);

  return (
    <div className="community-feed">
      {/* Facebook-like side column: search first, then the shortcuts (groups are one of them). */}
      <div className="community-feed__left">
        <form className="community-feed__search" onSubmit={search} role="search">
          <TextField
            label={t('feed.search')}
            key={`${queryText}:${hashtag}`}
            name="communitySearch"
            defaultValue={queryText || (hashtag ? `#${hashtag}` : '')}
            placeholder={t('feed.searchPlaceholder')}
          />
          <Button type="submit">{t('feed.searchSubmit')}</Button>
        </form>
        <nav className="community-feed__menu" aria-label={t('side.menu')}>
          {side.map((item) => (
            <Link key={item.to} to={item.to} aria-current={here === item.to ? 'page' : undefined}>
              <span aria-hidden="true">{item.icon}</span> {item.label}
            </Link>
          ))}
        </nav>
      </div>
      <div className="community-feed__main">
        {/* The page title stays for screen readers and the browser tab; it is not shown (Facebook-like). */}
        <h1 className="ds-sr-only">{t('feed.title')}</h1>
        <StoryCarousel />
        {(pull.pull > 0 || pull.refreshing) && (
          <p
            className="community-feed__pull"
            role="status"
            style={{ height: pull.refreshing ? 40 : pull.pull / 2 }}
          >
            {pull.refreshing
              ? t('feed.refreshing')
              : pull.ready
                ? t('feed.releaseToRefresh')
                : t('feed.pullToRefresh')}
          </p>
        )}
        <div className="community-feed__composer" data-tour="community-composer">
          <CommunityComposer
            openRef={openComposer}
            onLoginRequired={() => setLoginPrompt(true)}
            onSubmit={async (value) => {
              const res = await api.request<{ post: PostDTO }>('POST', '/posts', { body: value });
              if (sort === 'recent') feed.prepend(res.post);
            }}
          />
        </div>

        {!!liveItems.length && (
          <section className="community-live-strip" aria-label={t('home.liveNow')}>
            <h2>{t('home.liveNow')}</h2>
            <div className="community-live-strip__list">
              {liveItems.map((item) => (
                <Link key={item.id} to={`/live/${item.id}`} className="community-live-strip__item">
                  <span className="community-live-strip__ring">
                    <span>{item.host.displayName.slice(0, 1)}</span>
                  </span>
                  <span>{item.host.displayName}</span>
                  <b>{t('home.liveBadge')}</b>
                </Link>
              ))}
            </div>
          </section>
        )}

        {signedIn && (
          <div
            className="ds-row"
            style={{ marginBottom: 'var(--ds-space-3)' }}
            data-tour="community-feed-filters"
          >
            <Select
              label={t('feed.show')}
              value={scope}
              onChange={(e) => setScope(e.target.value as FeedScope)}
            >
              {FEED_SCOPES.map((s) => (
                <option key={s} value={s}>
                  {t(SCOPE_LABEL[s])}
                </option>
              ))}
            </Select>
            <Select
              label={t('feed.order')}
              value={sort}
              onChange={(e) => setSort(e.target.value as FeedSort)}
            >
              {FEED_SORTS.map((s) => (
                <option key={s} value={s}>
                  {t(SORT_LABEL[s])}
                </option>
              ))}
            </Select>
          </div>
        )}

        {feed.error && (
          <Alert tone="danger">
            {feed.error}{' '}
            <button type="button" onClick={() => void feed.reload()}>
              {t('common.tryAgain')}
            </button>
          </Alert>
        )}
        <div aria-live="polite" data-tour="community-feed">
          {feed.items.map((p) => (
            <PostCard
              key={p.id}
              post={p}
              onChange={feed.replaceItem}
              onRemoved={feed.removeItem}
              readOnly={!signedIn}
              onLoginRequired={() => setLoginPrompt(true)}
            />
          ))}
        </div>
        {feed.loading && !feed.items.length && (
          <div
            className="community-feed__skeleton"
            role="status"
            aria-label={t('feed.loadingPosts')}
          >
            {[0, 1, 2].map((i) => (
              <div key={i} className="community-skeleton" aria-hidden="true">
                <i />
                <i />
                <i />
              </div>
            ))}
          </div>
        )}
        {feed.loading && feed.items.length > 0 && <p role="status">{t('common.loading')}</p>}
        {!feed.loading && !feed.error && feed.items.length === 0 && (
          <div className="community-feed__empty">
            <h2>{t('feed.emptyTitle')}</h2>
            <p>{scope === 'following' ? t('feed.emptyFollowing') : t('feed.empty')}</p>
            <div className="ds-row">
              <Button variant="primary" onClick={() => openComposer.current?.()}>
                {t('feed.writeFirst')}
              </Button>
              <Link className="ds-button ds-button--secondary" to="/community/groups">
                {t('feed.browseGroups')}
              </Link>
            </div>
          </div>
        )}
        {feed.hasMore && !feed.loading && (
          <div ref={sentinel}>
            <Button onClick={() => void feed.loadMore()}>{t('common.loadMore')}</Button>
          </div>
        )}
      </div>
      <aside className="community-feed__right">
        {!!liveItems.length && (
          <section aria-labelledby="community-side-live">
            <h2 id="community-side-live">{t('home.liveNow')}</h2>
            <ul>
              {liveItems.map((item) => (
                <li key={item.id}>
                  <Link to={`/live/${item.id}`}>
                    <span className="community-live-strip__ring" aria-hidden="true">
                      <span>{item.host.displayName.slice(0, 1)}</span>
                    </span>
                    <span>{item.host.displayName}</span>
                    <b className="community-feed__live-badge">{t('home.liveBadge')}</b>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}
        {!!suggested.length && (
          <section aria-labelledby="community-side-people">
            <h2 id="community-side-people">{t('side.suggested')}</h2>
            <ul>
              {suggested.map((person) => (
                <li key={person.id}>
                  <Link
                    to={`/community/users/${person.id}`}
                    aria-label={t('side.viewProfile', { name: person.displayName })}
                  >
                    <span className="community-post__avatar" aria-hidden="true">
                      {person.displayName.slice(0, 1)}
                    </span>
                    <span>{person.displayName}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}
      </aside>
      <Modal
        open={loginPrompt}
        onClose={() => setLoginPrompt(false)}
        title={t('guest.loginTitle')}
        footer={
          <>
            <Button onClick={() => setLoginPrompt(false)}>{t('common.cancel')}</Button>
            <Link
              className="ds-button ds-button--primary"
              to="/farms/sign-in"
              state={{ from: '/community' }}
            >
              {t('guest.login')}
            </Link>
          </>
        }
      >
        <p>{t('guest.loginPrompt')}</p>
      </Modal>
    </div>
  );
}
