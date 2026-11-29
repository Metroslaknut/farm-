import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type {
  CursorPage,
  LiveDTO,
  ListingDTO,
  PostDTO,
  ProductDTO,
  VideoDTO,
} from '@farmplus/shared-types';
import { formatBaht } from '@farmplus/shared-utils';
import { api } from '../../api';
import { useAuth } from '../../auth/AuthContext';
import { Alert, Button, Modal } from '../../components/ui';
import { useT } from '../../i18n';
import { useAsync } from '../../lib/useAsync';
import { PostCard } from './PostCard';
import { CommunityComposer, type CommunityComposerValue } from './CommunityComposer';
import { usePagedList } from './usePagedList';
import { StoryCarousel } from './StoryCarousel';
import './mobile-home.css';

export default function MobileHome() {
  const t = useT('community');
  const auth = useAuth();
  const signedIn = auth.status === 'authenticated';
  const [loginPrompt, setLoginPrompt] = useState(false);
  const [suggestionOffset, setSuggestionOffset] = useState(0);
  const path = signedIn ? '/posts' : '/posts/public';
  const feed = usePagedList<PostDTO>(path, { scope: 'all', sort: 'recent', limit: 10 });
  const live = useAsync(
    (signal) =>
      api.request<CursorPage<LiveDTO>>('GET', signedIn ? '/live' : '/live/public', {
        query: signedIn ? { state: 'live', limit: 20 } : { limit: 20 },
        signal,
      }),
    [signedIn],
  );
  const listings = useAsync(
    (signal) =>
      signedIn
        ? api.request<CursorPage<ListingDTO>>('GET', '/marketplace/listings', {
            query: { sort: 'newest', limit: 6 },
            signal,
          })
        : Promise.resolve({ items: [] }),
    [signedIn],
  );
  const products = useAsync(
    (signal) =>
      signedIn
        ? api.request<{ items: ProductDTO[] }>('GET', '/shop/products', {
            query: { sort: 'popular', pageSize: 6 },
            signal,
          })
        : Promise.resolve({ items: [] }),
    [signedIn],
  );
  const videos = useAsync(
    (signal) =>
      signedIn
        ? api.request<CursorPage<VideoDTO>>('GET', '/videos', {
            query: { limit: 6, scope: 'all' },
            signal,
          })
        : Promise.resolve({ items: [] }),
    [signedIn],
  );
  const sentinel = useRef<HTMLDivElement>(null);
  const { hasMore, loading, loadMore } = feed;
  useEffect(() => {
    const node = sentinel.current;
    if (!node || !hasMore || loading || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) void loadMore();
      },
      { rootMargin: '550px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasMore, loading, loadMore]);

  const recommendations = [
    {
      kind: 'animals',
      title: t('home.recommend.animals'),
      to: '/market',
      items: listings.data?.items.length
        ? listings.data.items.map((x) => ({
            id: x.id,
            title: x.title,
            to: `/market/listing/${x.id}`,
            detail: formatBaht(x.askingPriceMinor),
            image: x.photos[0]?.url,
          }))
        : !signedIn
          ? [
              {
                id: 'browse-animals',
                title: t('home.recommend.browseAnimals'),
                to: '/market',
                detail: t('home.recommend.tapToBrowse'),
              },
            ]
          : [],
    },
    {
      kind: 'products',
      title: t('home.recommend.products'),
      to: '/shop',
      items: products.data?.items.length
        ? products.data.items.map((x) => ({
            id: x.id,
            title: x.title,
            to: `/shop/product/${x.id}`,
            detail: formatBaht(x.effectivePriceMinor),
            image: x.photos[0]?.url,
          }))
        : !signedIn
          ? [
              {
                id: 'browse-products',
                title: t('home.recommend.browseProducts'),
                to: '/shop',
                detail: t('home.recommend.tapToBrowse'),
              },
            ]
          : [],
    },
    {
      kind: 'videos',
      title: t('home.recommend.videos'),
      to: '/videos',
      items: videos.data?.items.length
        ? videos.data.items.map((x) => ({
            id: x.id,
            title: x.title,
            to: `/videos/${x.id}`,
            detail: x.creator.displayName,
            image: undefined,
          }))
        : !signedIn
          ? [
              {
                id: 'browse-videos',
                title: t('home.recommend.browseVideos'),
                to: '/videos',
                detail: t('home.recommend.tapToBrowse'),
              },
            ]
          : [],
    },
  ];
  const submitPost = async (value: CommunityComposerValue) => {
    const res = await api.request<{ post: PostDTO }>('POST', '/posts', { body: value });
    feed.prepend(res.post);
  };

  return (
    <main className="mobile-home">
      <section className="mobile-home__composer">
        <CommunityComposer onSubmit={submitPost} onLoginRequired={() => setLoginPrompt(true)} />
      </section>
      <Link className="ds-button ds-button--secondary" to="/community/groups">
        {t('groups.title')}
      </Link>
      <StoryCarousel />
      {!!live.data?.items.length && (
        <section className="mobile-home__stories" aria-label={t('home.liveNow')}>
          <h2>{t('home.liveNow')}</h2>
          <div className="mobile-home__story-list">
            {live.data.items.map((item) => (
              <Link key={item.id} to={`/live/${item.id}`} className="mobile-home__story">
                <span className="mobile-home__story-ring">
                  <span>{item.host.displayName.slice(0, 1)}</span>
                </span>
                <span>{item.host.displayName}</span>
                <b>{t('home.liveBadge')}</b>
              </Link>
            ))}
          </div>
        </section>
      )}
      <section className="mobile-home__feed" aria-label={t('feed.title')}>
        {feed.items.length > 0 && (
          <div className="mobile-home__refresh">
            <Button size="sm" variant="secondary" onClick={() => void feed.reload()}>
              {t('home.refresh')}
            </Button>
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
        {feed.loading && !feed.items.length && (
          <div className="mobile-home__skeleton" aria-label={t('common.loading')}>
            <i />
            <i />
            <i />
          </div>
        )}
        {!feed.loading && !feed.error && !feed.items.length && (
          <div className="mobile-home__empty">
            <h2>{t('home.emptyTitle')}</h2>
            <p>{t('feed.empty')}</p>
            <Button onClick={() => (signedIn ? void feed.reload() : setLoginPrompt(true))}>
              {signedIn ? t('home.refresh') : t('guest.login')}
            </Button>
          </div>
        )}
        {feed.items.map((post, index) => (
          <div key={post.id}>
            <PostCard
              post={post}
              onChange={feed.replaceItem}
              onRemoved={feed.removeItem}
              readOnly={!signedIn}
              onLoginRequired={() => setLoginPrompt(true)}
            />
            {(index + 1) % 5 === 0 && (
              <SuggestionStrip
                data={
                  recommendations[
                    (Math.floor((index + 1) / 5) - 1 + suggestionOffset) % recommendations.length
                  ]!
                }
                onAdvance={() => setSuggestionOffset((x) => x + 1)}
              />
            )}
          </div>
        ))}
        {feed.hasMore && (
          <div ref={sentinel} className="mobile-home__load-more">
            <Button onClick={() => void feed.loadMore()}>{t('common.loadMore')}</Button>
          </div>
        )}
        {feed.error && feed.items.length > 0 && (
          <Button onClick={() => void feed.reload()}>{t('common.tryAgain')}</Button>
        )}
      </section>
      <Modal
        open={loginPrompt}
        onClose={() => setLoginPrompt(false)}
        title={t('guest.loginTitle')}
        footer={
          <>
            <Button onClick={() => setLoginPrompt(false)}>{t('common.cancel')}</Button>
            <Link className="ds-btn ds-btn--primary" to="/farms/sign-in" state={{ from: '/' }}>
              {t('guest.login')}
            </Link>
          </>
        }
      >
        <p>{t('guest.loginPrompt')}</p>
      </Modal>
    </main>
  );
}

function SuggestionStrip({
  data,
  onAdvance,
}: {
  data: {
    kind: string;
    title: string;
    to: string;
    items: { id: string; title: string; to: string; detail: string; image?: string }[];
  };
  onAdvance: () => void;
}) {
  const t = useT('community');
  return (
    <section className="mobile-home__suggestion">
      <header>
        <h2>{data.title}</h2>
        <Link to={data.to}>{t('home.seeAll')}</Link>
      </header>
      {data.items.length ? (
        <div className="mobile-home__suggestion-list">
          {data.items.slice(0, 6).map((item) => (
            <Link key={item.id} to={item.to} className="mobile-home__suggestion-card">
              {item.image ? (
                <img src={item.image} alt="" loading="lazy" referrerPolicy="no-referrer" />
              ) : (
                <span className="mobile-home__suggestion-placeholder">
                  {data.kind === 'videos' ? '▶' : 'F+'}
                </span>
              )}
              <strong>{item.title}</strong>
              <small>{item.detail}</small>
            </Link>
          ))}
        </div>
      ) : (
        <p>{t('home.recommend.empty')}</p>
      )}
      <button type="button" aria-label={t('home.nextSuggestion')} onClick={onAdvance}>
        → {t('home.nextSuggestion')}
      </button>
    </section>
  );
}
