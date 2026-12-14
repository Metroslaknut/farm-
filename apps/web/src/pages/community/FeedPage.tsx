import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import type { FeedScope, LiveDTO, PostDTO } from '@farmplus/shared-types';
import { api } from '../../api';
import { Alert, Button } from '../../components/ui';
import { Icon } from '../../components/layout/Icon';
import { HorizontalScroller } from '../../components/layout/HorizontalScroller';
import { useAuth } from '../../auth/AuthContext';
import { SignInPrompt } from '../../components/auth/SignInPrompt';
import { buttonClass } from '../../components/ui/Button';
import { CommunityComposer } from './CommunityComposer';
import { useT } from '../../i18n';
import { PostCard } from './PostCard';
import { usePagedList } from './usePagedList';
import { useAsync } from '../../lib/useAsync';
import { usePageMeta } from '../../lib/usePageMeta';
import { StoryCarousel } from './StoryCarousel';
import { ChatPanel } from './ChatPanel';
import { LiveSetupDialog } from './LiveSetupDialog';
import { takePendingSave } from './pendingSave';
import { errorMessage } from '../../lib/format';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { usePullToRefresh } from './usePullToRefresh';
import './community-feed.css';

/** `/community`: composer + paginated feed. */
export default function FeedPage() {
  const t = useT('community');
  const tl = useT('layout');
  usePageMeta(t('feed.title'));
  const { status, user } = useAuth();
  const signedIn = status === 'authenticated';
  const { pathname } = useLocation();
  const openComposer = useRef<(() => void) | null>(null);
  const [searchParams, setSearchParams] = useSearchParams();
  const queryText = searchParams.get('q') ?? '';
  const hashtag = searchParams.get('hashtag') ?? '';
  const [loginPrompt, setLoginPrompt] = useState(false);
  const [liveSetupOpen, setLiveSetupOpen] = useState(false);
  // Everyone's posts, newest first (the "show" and "order by" filters were removed, fix prompt 2026-12-11 task 3).
  // The one other list is "Saved posts" from the shortcuts (`?scope=saved`, signed in). Old links with
  // `?scope=following` or `?sort=trending` simply show the newest posts.
  const scope: FeedScope = signedIn && searchParams.get('scope') === 'saved' ? 'saved' : 'all';
  const feed = usePagedList<PostDTO>(signedIn ? '/posts' : '/posts/public', {
    scope,
    sort: 'recent',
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
  // A guest tapped "Save post" and signed in: save it now and say so (fix prompt round 2, task 5).
  const [pendingSaved, setPendingSaved] = useState<{ ok: boolean; message?: string }>();
  const { replaceItem } = feed;
  useEffect(() => {
    if (!signedIn) return;
    const postId = takePendingSave();
    if (!postId) return;
    api.request('POST', `/posts/${postId}/saved`).then(
      () => {
        setPendingSaved({ ok: true });
        // The card shows "Unsave" now if the post is in the list (a failure here changes nothing: it is saved).
        api
          .request<{ post: PostDTO }>('GET', `/posts/${postId}`)
          .then((res) => replaceItem(res.post))
          .catch(() => undefined);
      },
      (e: unknown) => setPendingSaved({ ok: false, message: errorMessage(e) }),
    );
  }, [signedIn, replaceItem]);
  const wide = useMediaQuery('(min-width: 1200px)');
  const sentinel = useRef<HTMLDivElement>(null);
  const { hasMore, loading, loadMore } = feed;
  const pull = usePullToRefresh(() => Promise.all([feed.reload(), live.reload()]));
  // Short labels in the row; screen readers get the full name (`aria`, fix prompt round 2 task 2).
  const side: { to: string; label: string; aria?: string; icon: string }[] = [
    { to: '/community', label: t('side.feed'), icon: '📰' },
    { to: '/community/groups', label: t('side.groups'), icon: '👥' },
    ...(user
      ? [
          {
            to: `/community/users/${user.id}`,
            label: t('side.profile'),
            aria: t('side.profileFull'),
            icon: '🙂',
          },
          {
            to: '/community?scope=saved',
            label: t('side.saved'),
            aria: t('side.savedFull'),
            icon: '🔖',
          },
        ]
      : []),
  ];
  // The same start-a-live flow as the composer's "Go live" button (camera check, then /live/host).
  const goLive = () => {
    if (!signedIn) return setLoginPrompt(true);
    setLiveSetupOpen(true);
  };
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
      <div className="community-feed__main">
        {/* The page title stays for screen readers and the browser tab; it is not shown (Facebook-like). */}
        <h1 className="ds-sr-only">{t('feed.title')}</h1>
        {/* Search and the shortcuts, one row above the stories (they were a left column). Enter searches. */}
        <div className="community-feed__top" data-tour="community-search">
          <form className="community-feed__search" onSubmit={search} role="search">
            <label className="community-feed__search-box">
              <span className="ds-sr-only">{t('feed.search')}</span>
              <Icon name="search" size={18} />
              <input
                key={`${queryText}:${hashtag}`}
                type="search"
                name="communitySearch"
                enterKeyHint="search"
                defaultValue={queryText || (hashtag ? `#${hashtag}` : '')}
                placeholder={t('feed.searchPlaceholder')}
              />
            </label>
          </form>
          <nav className="community-feed__menu" aria-label={t('side.menu')}>
            <HorizontalScroller label={t('side.menu')} activeKey={here}>
              {side.map((item) => (
                <Link
                  key={item.to}
                  to={item.to}
                  aria-label={item.aria}
                  aria-current={here === item.to ? 'page' : undefined}
                >
                  <span aria-hidden="true">{item.icon}</span> {item.label}
                </Link>
              ))}
              <button
                type="button"
                className="community-feed__live"
                onClick={goLive}
                aria-label={
                  liveItems.length
                    ? t('side.liveCount', { count: liveItems.length })
                    : t('side.liveFull')
                }
              >
                <span aria-hidden="true">🔴</span> {t('side.live')}
                {liveItems.length > 0 && (
                  <span className="community-feed__live-count" aria-hidden="true">
                    {liveItems.length > 9 ? '9+' : liveItems.length}
                  </span>
                )}
              </button>
            </HorizontalScroller>
          </nav>
        </div>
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
              if (scope === 'all') feed.prepend(res.post);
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

        {pendingSaved &&
          (pendingSaved.ok ? (
            <Alert tone="success" role="status">
              {t('post.savedNotice')} ·{' '}
              <Link to="/community?scope=saved">{t('post.viewSaved')}</Link>
            </Alert>
          ) : (
            <Alert tone="danger">{pendingSaved.message}</Alert>
          ))}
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
              onUnsaved={scope === 'saved' ? feed.removeItem : undefined}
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
        {!feed.loading && !feed.error && feed.items.length === 0 && scope === 'saved' && (
          <div className="community-feed__empty">
            <h2>{t('saved.emptyTitle')}</h2>
            <p>{t('saved.empty')}</p>
            <div className="ds-row">
              <Link className={buttonClass()} to="/community">
                {t('saved.backToFeed')}
              </Link>
            </div>
          </div>
        )}
        {!feed.loading && !feed.error && feed.items.length === 0 && scope !== 'saved' && (
          <div className="community-feed__empty">
            <h2>{t('feed.emptyTitle')}</h2>
            <p>{t('feed.empty')}</p>
            <div className="ds-row">
              <Button variant="primary" onClick={() => openComposer.current?.()}>
                {t('feed.writeFirst')}
              </Button>
              <Link className={buttonClass()} to="/community/groups">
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
      {/* 1200px and up: the chat panel (fix prompt 2026-12-11, task 1). Narrower screens use the header's message icon. */}
      {wide && (
        <aside className="community-feed__right">
          <ChatPanel />
          {/* The community has no site footer (round 2 task 4): the links that still matter, small, under the panel. */}
          <nav className="community-feed__legal" aria-label={tl('footer.colCommunity')}>
            <Link to="/help">{tl('footer.helpCentre')}</Link>
            <span aria-hidden="true">·</span>
            <span>{tl('footer.copyright', { year: new Date().getFullYear() })}</span>
          </nav>
        </aside>
      )}
      <LiveSetupDialog open={liveSetupOpen} onClose={() => setLiveSetupOpen(false)} />
      <SignInPrompt
        open={loginPrompt}
        onClose={() => setLoginPrompt(false)}
        title={t('guest.loginTitle')}
        body={t('guest.loginPrompt')}
      />
    </div>
  );
}
