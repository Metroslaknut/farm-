import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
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
import { StoryCarousel } from './StoryCarousel';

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
  const { status } = useAuth();
  const signedIn = status === 'authenticated';
  const [searchParams, setSearchParams] = useSearchParams();
  const queryText = searchParams.get('q') ?? '';
  const hashtag = searchParams.get('hashtag') ?? '';
  const [loginPrompt, setLoginPrompt] = useState(false);
  const [scope, setScope] = useState<FeedScope>('all');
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
    <>
      <header className="ds-row" style={{ justifyContent: 'space-between' }}>
        <h1>{t('feed.title')}</h1>
        <Link className="ds-button ds-button--secondary" to="/community/groups">
          {t('groups.title')}
        </Link>
      </header>
      <StoryCarousel />
      <form className="ds-row community-feed__search" onSubmit={search}>
        <TextField
          label={t('feed.search')}
          key={`${queryText}:${hashtag}`}
          name="communitySearch"
          defaultValue={queryText || (hashtag ? `#${hashtag}` : '')}
          placeholder={t('feed.searchPlaceholder')}
        />
        <Button type="submit">{t('feed.searchSubmit')}</Button>
      </form>
      <div style={{ marginBottom: 'var(--ds-space-4)' }} data-tour="community-composer">
        <CommunityComposer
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
      {feed.loading && <p role="status">{t('common.loading')}</p>}
      {!feed.loading && !feed.error && feed.items.length === 0 && (
        <p>{scope === 'following' ? t('feed.emptyFollowing') : t('feed.empty')}</p>
      )}
      {feed.hasMore && !feed.loading && (
        <div ref={sentinel}>
          <Button onClick={() => void feed.loadMore()}>{t('common.loadMore')}</Button>
        </div>
      )}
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
    </>
  );
}
