import { useContext, useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { CursorPage, ListingDTO, Page, PostDTO, ProductDTO } from '@farmplus/shared-types';
import { formatDate } from '@farmplus/i18n';
import { formatBaht, localName } from '@farmplus/shared-utils';
import { api } from './api';
import { apiFileUrl } from './lib/fileUrl';
import { shopCategories } from './lib/shopCategories';
import { AuthContext } from './auth/AuthContext';
import { Icon, type IconName } from './components/layout/Icon';
import { HorizontalScroller } from './components/layout/HorizontalScroller';
import { categoryIcon } from './components/layout/SiteHeader';
import { useLocale, useT, type Translate } from './i18n';
import { useMinWidth } from './hooks/useMediaQuery';
import { loadAnimalTypes } from './lib/animalTypes';
import { useAsync } from './lib/useAsync';
import { typeName } from './pages/farms/labels';
import './home.css';

// ---------------------------------------------------------------------------
// Static content
// ---------------------------------------------------------------------------
type T = Translate<'home'>;

/**
 * Slides: texts are `home` catalog keys `slides.<key>.eyebrow|title|lead|cta`. `image` (optional): a photo the company
 * may use, in `public/images/hero/` as `<name>-800.webp` and `<name>-1600.webp` (≤ 150 KB each). Until a slide has
 * one, its picture side shows the slide's tone with a line icon.
 */
const SLIDES: readonly {
  key: 'shop' | 'market' | 'farms';
  tone: 'green' | 'sand' | 'ink';
  to: string;
  icon: IconName;
  image?: string;
}[] = [
  { key: 'shop', tone: 'green', to: '/shop', icon: 'store' },
  { key: 'market', tone: 'sand', to: '/market', icon: 'cow' },
  { key: 'farms', tone: 'ink', to: '/farms', icon: 'home' },
];
/** How many of the latest listings are read: 4 are shown, all of them name the animal types on sale. */
const LATEST_LISTINGS = 24;

/** Platform areas shown as category cards when the shop categories cannot be read. */
const areas = (t: T): { to: string; label: string; icon: IconName }[] => [
  { to: '/shop', label: t('areas.shop'), icon: 'store' },
  { to: '/market', label: t('areas.market'), icon: 'cow' },
  { to: '/farms', label: t('areas.farms'), icon: 'home' },
  { to: '/community', label: t('areas.community'), icon: 'users' },
];

const FEATURES: { icon: IconName; key: 'price' | 'payment' | 'delivery' | 'chat' }[] = [
  { icon: 'tag', key: 'price' },
  { icon: 'shield', key: 'payment' },
  { icon: 'truck', key: 'delivery' },
  { icon: 'chat', key: 'chat' },
];

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------
/** One home page for every screen size; phones get the same content laid out by home.css, plus a community card. */
export function App() {
  return <DesktopHome />;
}

function DesktopHome() {
  const auth = useContext(AuthContext);
  const signedIn = auth?.status === 'authenticated';
  const t = useT('home');
  const isWide = useMinWidth('md');
  // Phones only (below 768px). Test/SSR environments without matchMedia keep the desktop page unchanged.
  const phone = typeof window.matchMedia === 'function' && !isWide;
  // Read once: the latest listings section shows 4, the category row offers the animal types among them.
  const latest = useAsync(
    (signal) =>
      api.request<CursorPage<ListingDTO>>('GET', '/marketplace/listings', {
        signal,
        query: { sort: 'newest', limit: LATEST_LISTINGS },
      }),
    [],
  );
  const categories = (
    <Band>
      <Categories listings={latest.data?.items} />
    </Band>
  );
  return (
    <div className="home">
      {/* Phones: categories (shop, livestock market, …) first, so they are on the first screen under the search. */}
      {phone && categories}
      <Band>
        <div className="home-hero" data-tour="home-welcome">
          <HeroSlider />
          <div className="home-hero__side">
            <Link to="/market/sell" className="home-promo home-promo--soft">
              <span className="home-promo__eyebrow">{t('promo.sell.eyebrow')}</span>
              <strong>{t('promo.sell.title')}</strong>
              <span className="home-promo__link">
                {t('promo.sell.link')} <Icon name="arrowRight" size={16} />
              </span>
            </Link>
            <Link to="/shop?onSale=true" className="home-promo home-promo--soft">
              <span className="home-promo__eyebrow">{t('promo.sale.eyebrow')}</span>
              <strong>{t('promo.sale.title')}</strong>
              <span className="home-promo__link">
                {t('promo.sale.link')} <Icon name="arrowRight" size={16} />
              </span>
            </Link>
          </div>
        </div>
      </Band>

      {!phone && categories}

      {phone && (
        <Band>
          <CommunityTeaser signedIn={signedIn} />
        </Band>
      )}

      <Band>
        <ul className="home-features" aria-label={t('features.label')}>
          {FEATURES.map((f) => (
            <li key={f.key} className="home-feature">
              <span className="home-feature__icon">
                <Icon name={f.icon} size={26} />
              </span>
              <div>
                <h3>{t(`features.${f.key}.title`)}</h3>
                <p>{t(`features.${f.key}.text`)}</p>
              </div>
            </li>
          ))}
        </ul>
      </Band>

      {/* The shop and the marketplace are public: deals, listings and best sellers show signed out too. */}
      {/* Empty sections are hidden (deals, best sellers); the listings section invites the first listing instead. */}
      <DealsSection />
      <Band>
        <ListingsSection state={latest} />
      </Band>
      <BestSellersSection />
      {signedIn ? (
        <Band>
          <CommunitySection />
        </Band>
      ) : (
        <Band>
          <section className="home-cta" aria-labelledby="home-signin-title">
            <div>
              <h2 id="home-signin-title">{t('signIn.title')}</h2>
              <p>{t('signIn.text')}</p>
            </div>
            <Link to="/farms/register" className="home-btn">
              {t('signIn.button')}
            </Link>
          </section>
        </Band>
      )}

      <Band>
        <section id="about" className="home-about" aria-labelledby="about-title">
          <div>
            <h2 id="about-title">{t('about.title')}</h2>
            <p>{t('about.text')}</p>
          </div>
          <div className="home-about__actions">
            <Link to="/market/sell" className="home-btn">
              {t('about.sellAnimals')}
            </Link>
            <Link to="/shop/sell" className="home-btn home-btn--outline">
              {t('about.openShop')}
            </Link>
          </div>
        </section>
      </Band>
    </div>
  );
}

/** A full-width band with the content held to the store container. */
function Band({ children }: { children: ReactNode }) {
  return (
    <div className="home-band">
      <div className="site-container">{children}</div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Hero slider: auto-advances, paused on hover/focus, with a pause button, never for reduced motion
// ---------------------------------------------------------------------------
function HeroSlider() {
  const t = useT('home');
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [reduced] = useState(
    () =>
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  );
  const running = !paused && !hovered && !reduced;
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setIndex((i) => (i + 1) % SLIDES.length), 6000);
    return () => clearInterval(timer);
  }, [running]);
  const go = (i: number) => setIndex((i + SLIDES.length) % SLIDES.length);
  const slide = SLIDES[index]!;

  return (
    <section
      className={`home-slider home-slider--${slide.tone}`}
      aria-roledescription="carousel"
      aria-label={t('slides.label')}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setHovered(true)}
      onBlur={() => setHovered(false)}
    >
      <div
        className="home-slider__slide"
        role="group"
        aria-roledescription="slide"
        aria-label={t('slides.position', { index: index + 1, total: SLIDES.length })}
        aria-live={running ? 'off' : 'polite'}
      >
        <span className="home-slider__eyebrow">{t(`slides.${slide.key}.eyebrow`)}</span>
        <h1>{t(`slides.${slide.key}.title`)}</h1>
        <p>{t(`slides.${slide.key}.lead`)}</p>
        <Link to={slide.to} className="home-btn">
          {t(`slides.${slide.key}.cta`)}
          <Icon name="arrowRight" size={18} />
        </Link>
      </div>
      <div className="home-slider__media" aria-hidden="true">
        {slide.image ? (
          <img
            src={`/images/hero/${slide.image}-800.webp`}
            srcSet={`/images/hero/${slide.image}-800.webp 800w, /images/hero/${slide.image}-1600.webp 1600w`}
            sizes="(min-width: 1200px) 40vw, 100vw"
            alt=""
            width={800}
            height={600}
            {...(index === 0 ? { fetchPriority: 'high' as const } : { loading: 'lazy' as const })}
          />
        ) : (
          <Icon name={slide.icon} size={120} strokeWidth={1} />
        )}
      </div>
      <div className="home-slider__controls">
        <button type="button" onClick={() => go(index - 1)} aria-label={t('slides.previous')}>
          <Icon name="chevronLeft" size={18} />
        </button>
        <button type="button" onClick={() => go(index + 1)} aria-label={t('slides.next')}>
          <Icon name="chevronRight" size={18} />
        </button>
        {!reduced && (
          <button
            type="button"
            onClick={() => setPaused((p) => !p)}
            aria-label={paused ? t('slides.play') : t('slides.pause')}
          >
            <Icon name={paused ? 'play' : 'pause'} size={16} />
          </button>
        )}
      </div>
      <div className="home-slider__dots">
        {SLIDES.map((s, i) => (
          <button
            key={s.key}
            type="button"
            aria-label={t('slides.goTo', { index: i + 1, name: t(`slides.${s.key}.eyebrow`) })}
            aria-current={i === index ? 'true' : undefined}
            onClick={() => go(i)}
          />
        ))}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Category cards
// ---------------------------------------------------------------------------
/**
 * One row of round icons, like a shopping app: the shop's categories, then the livestock market by animal type (the
 * types among the latest listings, so a shortcut never opens an empty market) and the discounts. Scrolls sideways on
 * phones; any number of categories fits without changing the layout.
 */
function Categories({ listings }: { listings: ListingDTO[] | undefined }) {
  const t = useT('home');
  const [locale] = useLocale();
  // Public (signed out too); the platform's areas are shown only when the categories cannot be read.
  const cats = useAsync(() => shopCategories(), []);
  const types = useAsync(
    () => (listings?.length ? loadAnimalTypes() : Promise.resolve(null)),
    [Boolean(listings?.length)],
  );
  const shopTiles = cats.data?.categories
    .filter((c) => c.salesEnabled)
    .map((c) => ({
      to: `/shop?category=${encodeURIComponent(c.key)}`,
      label: localName(c, locale),
      icon: categoryIcon(c.key),
    }));
  const marketTiles = [
    ...new Map((listings ?? []).map((l) => [l.animal.animalTypeId, l.animal])).values(),
  ].map((a) => {
    const type = types.data?.animalTypes.find((x) => x.id === a.animalTypeId);
    return {
      to: `/market?animalTypeId=${encodeURIComponent(a.animalTypeId)}`,
      label: t('cats.market', { type: type ? typeName(type, locale) : a.animalTypeName }),
      icon: 'cow' as IconName,
    };
  });
  const tiles = shopTiles?.length
    ? [
        ...shopTiles,
        ...marketTiles,
        { to: '/shop?onSale=true', label: t('cats.deals'), icon: 'tag' as IconName },
      ]
    : areas(t);
  return (
    <section className="home-section" aria-labelledby="home-cats-title">
      <SectionHead
        id="home-cats-title"
        title={shopTiles?.length ? t('cats.shopTitle') : t('cats.browseTitle')}
      />
      <ul className="home-cats">
        {tiles.map((tile) => (
          <li key={tile.to}>
            <Link to={tile.to} className="home-cat">
              <span className="home-cat__icon" aria-hidden="true">
                <Icon name={tile.icon} size={30} strokeWidth={1.5} />
              </span>
              <span className="home-cat__label">{tile.label}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Catalogue sections (public) and the members' community section
// ---------------------------------------------------------------------------
function DealsSection() {
  const t = useT('home');
  const list = useAsync(
    (signal) =>
      api.request<Page<ProductDTO>>('GET', '/shop/products', {
        signal,
        query: { onSale: 'true', sort: 'popular', pageSize: 8 },
      }),
    [],
  );
  // Nothing on sale: the whole section (heading included) is left out.
  if (list.data && list.data.items.length === 0) return null;
  return (
    <Band>
      <section className="home-section" aria-labelledby="home-deals-title">
        <SectionHead
          id="home-deals-title"
          title={t('deals.title')}
          more={{ to: '/shop?onSale=true', label: t('deals.more') }}
        />
        <Loaded state={list}>
          {(data) => (
            <div className="home-grid">
              {data.items.map((p) => (
                <StoreProductCard key={p.id} product={p} />
              ))}
            </div>
          )}
        </Loaded>
      </section>
    </Band>
  );
}

function ListingsSection({
  state,
}: {
  state: { data: CursorPage<ListingDTO> | undefined; error: string | undefined; loading: boolean };
}) {
  const t = useT('home');
  const first = state.data ? { ...state.data, items: state.data.items.slice(0, 4) } : undefined;
  return (
    <section className="home-section" aria-labelledby="home-listings-title">
      <SectionHead
        id="home-listings-title"
        title={t('listings.title')}
        more={{ to: '/market', label: t('listings.more') }}
      />
      <Loaded
        state={{ ...state, data: first }}
        empty={
          <div className="home-empty-cta">
            <span className="home-empty-cta__icon" aria-hidden="true">
              <Icon name="cow" size={28} />
            </span>
            <div>
              <h3>{t('listings.emptyTitle')}</h3>
              <p>{t('listings.emptyText')}</p>
            </div>
            <Link to="/market/sell" className="home-btn">
              {t('listings.emptyAction')}
            </Link>
          </div>
        }
      >
        {(data) => (
          <div className="home-grid">
            {data.items.map((l) => (
              <article key={l.id} className="home-card" aria-label={l.title}>
                <Thumb
                  url={l.photos[0]?.url}
                  alt={l.photos[0]?.caption ?? l.title}
                  icon="cow"
                  to={`/market/listing/${l.id}`}
                />
                {l.negotiable && (
                  <span className="home-badge home-badge--ink">{t('listings.negotiable')}</span>
                )}
                <div className="home-card__body">
                  <h3>
                    <Link to={`/market/listing/${l.id}`}>{l.title}</Link>
                  </h3>
                  <span className="home-card__meta">
                    <Icon name="pin" size={14} />
                    {[l.location.province, l.farmName].filter(Boolean).join(' · ')}
                  </span>
                  <div className="home-card__foot">
                    <span className="home-price">{formatBaht(l.askingPriceMinor)}</span>
                    <Link to={`/market/listing/${l.id}`} className="home-add">
                      {t('listings.details')}
                    </Link>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </Loaded>
    </section>
  );
}

function BestSellersSection() {
  const t = useT('home');
  const [locale] = useLocale();
  const cats = useAsync(() => shopCategories(), []);
  const tabs = [
    { key: '', name: t('best.all') },
    ...(cats.data?.categories
      .filter((c) => c.salesEnabled)
      .slice(0, 4)
      .map((c) => ({ key: c.key, name: localName(c, locale) })) ?? []),
  ];
  const [active, setActive] = useState('');
  const list = useAsync(
    (signal) =>
      api.request<Page<ProductDTO>>('GET', '/shop/products', {
        signal,
        query: { sort: 'popular', pageSize: 4, ...(active ? { category: active } : {}) },
      }),
    [active],
  );
  // Nothing sold yet in any category: the section is left out (an empty category tab still shows its note).
  if (active === '' && list.data && list.data.items.length === 0) return null;
  return (
    <Band>
      <section className="home-section" aria-labelledby="home-best-title">
        <SectionHead id="home-best-title" title={t('best.title')}>
          <div className="home-tabs" role="group" aria-label={t('best.pickCategory')}>
            <HorizontalScroller
              label={t('best.pickCategory')}
              activeKey={active}
              className="home-tabs__scroller"
            >
              {tabs.map((tab) => (
                <button
                  key={tab.key || 'all'}
                  type="button"
                  aria-pressed={active === tab.key}
                  onClick={() => setActive(tab.key)}
                >
                  {tab.name}
                </button>
              ))}
            </HorizontalScroller>
          </div>
        </SectionHead>
        <Loaded state={list} empty={<p className="home-note">{t('best.empty')}</p>}>
          {(data) => (
            <div className="home-grid">
              {data.items.map((p) => (
                <StoreProductCard key={p.id} product={p} />
              ))}
            </div>
          )}
        </Loaded>
      </section>
    </Band>
  );
}

function CommunitySection() {
  const t = useT('home');
  const [locale] = useLocale();
  const feed = useAsync(
    (signal) =>
      api.request<CursorPage<PostDTO>>('GET', '/posts', {
        signal,
        query: { limit: 4, sort: 'recent' },
      }),
    [],
  );
  return (
    <section className="home-section" aria-labelledby="home-community-title">
      <SectionHead
        id="home-community-title"
        title={t('community.title')}
        more={{ to: '/community', label: t('community.more') }}
      />
      <Loaded state={feed} empty={<p className="home-note">{t('community.empty')}</p>}>
        {(data) => (
          <div className="home-grid">
            {data.items.map((post) => (
              <article key={post.id} className="home-post">
                <Thumb url={post.media[0]?.url} alt="" icon="clipboard" />
                <div className="home-post__body">
                  <span className="home-card__meta">
                    <Icon name="user" size={14} />
                    {post.author.displayName}
                    <span aria-hidden="true">·</span>
                    {formatDate(post.createdAt, locale)}
                  </span>
                  <p className="home-post__excerpt">{post.body}</p>
                  <Link to={`/community/posts/${post.id}`} className="home-post__more">
                    {t('community.readMore')} <Icon name="arrowRight" size={16} />
                  </Link>
                </div>
              </article>
            ))}
          </div>
        )}
      </Loaded>
    </section>
  );
}

/** Phones: a small "FARM+ community" card with the two latest posts and a way in (the full feed lives at /community). */
function CommunityTeaser({ signedIn }: { signedIn: boolean }) {
  const t = useT('home');
  const [locale] = useLocale();
  const feed = useAsync(
    (signal) =>
      api.request<CursorPage<PostDTO>>('GET', signedIn ? '/posts' : '/posts/public', {
        signal,
        query: { limit: 2, sort: 'recent' },
      }),
    [signedIn],
  );
  return (
    <section className="home-teaser" aria-labelledby="home-teaser-title">
      <div className="home-teaser__head">
        <span className="home-teaser__icon" aria-hidden="true">
          <Icon name="users" size={22} />
        </span>
        <div>
          <h2 id="home-teaser-title">{t('teaser.title')}</h2>
          <p>{t('teaser.text')}</p>
        </div>
      </div>
      <Loaded state={feed} empty={<p className="home-note">{t('community.empty')}</p>}>
        {(data) => (
          <ul className="home-teaser__posts">
            {data.items.slice(0, 2).map((post) => (
              <li key={post.id}>
                <Link to={signedIn ? `/community/posts/${post.id}` : '/community'}>
                  <span className="home-card__meta">
                    {post.author.displayName}
                    <span aria-hidden="true">·</span>
                    {formatDate(post.createdAt, locale)}
                  </span>
                  <span className="home-teaser__excerpt">{post.body}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Loaded>
      <Link to="/community" className="home-btn home-teaser__go">
        {t('community.more')} <Icon name="arrowRight" size={16} />
      </Link>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Building blocks
// ---------------------------------------------------------------------------
function SectionHead({
  id,
  title,
  more,
  children,
}: {
  id: string;
  title: string;
  more?: { to: string; label: string };
  children?: ReactNode;
}) {
  return (
    <div className="home-section__head">
      <h2 id={id}>{title}</h2>
      {children}
      {more && (
        <Link to={more.to} className="home-section__more">
          {more.label}
          <Icon name="arrowRight" size={16} />
        </Link>
      )}
    </div>
  );
}

/**
 * A section's data: skeleton cards the size of the real ones while loading (nothing jumps, no empty state flashes
 * before the data), the error, `empty` when there are no items, else the content.
 */
function Loaded<T extends { items: unknown[] }>({
  state,
  empty = null,
  children,
}: {
  state: { data: T | undefined; error: string | undefined; loading: boolean };
  empty?: ReactNode;
  children: (data: T) => ReactNode;
}) {
  const t = useT('home');
  if (state.error) return <p className="home-note">{t('loadFailed', { error: state.error })}</p>;
  if (!state.data)
    return (
      <div className="home-grid" role="status" aria-label={t('loading')}>
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className="home-skeleton" aria-hidden="true">
            <span className="home-skeleton__img" />
            <span className="home-skeleton__line" />
            <span className="home-skeleton__line home-skeleton__line--short" />
          </div>
        ))}
      </div>
    );
  if (state.data.items.length === 0) return <>{empty}</>;
  return <>{children(state.data)}</>;
}

function Thumb({
  url,
  thumbUrl,
  alt,
  icon,
  to,
}: {
  url: string | undefined;
  /** 400 px copy of an uploaded product photo: cards then load it instead of the 800 px one. */
  thumbUrl?: string | undefined;
  alt: string;
  icon: IconName;
  to?: string;
}) {
  // A photo that fails to load (host down, removed) falls back to the same placeholder as "no photo".
  const [broken, setBroken] = useState(false);
  const inner =
    url && !broken ? (
      <img
        src={apiFileUrl(url)}
        srcSet={thumbUrl ? `${apiFileUrl(thumbUrl)} 400w, ${apiFileUrl(url)} 800w` : undefined}
        sizes={thumbUrl ? '(min-width: 1024px) 20vw, 50vw' : undefined}
        alt={alt}
        width={800}
        height={600}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => setBroken(true)}
      />
    ) : (
      <Icon name={icon} size={56} strokeWidth={1.2} />
    );
  return to ? (
    <Link to={to} className="home-thumb" tabIndex={-1} aria-hidden="true">
      {inner}
    </Link>
  ) : (
    <div className="home-thumb">{inner}</div>
  );
}

function StoreProductCard({ product: p }: { product: ProductDTO }) {
  const t = useT('home');
  const off =
    p.onSale && p.priceMinor > 0
      ? Math.round(((p.priceMinor - p.effectivePriceMinor) / p.priceMinor) * 100)
      : 0;
  const to = `/shop/product/${p.id}`;
  return (
    <article className="home-card" aria-label={p.title}>
      <Thumb
        url={p.photos[0]?.url}
        thumbUrl={p.photos[0]?.thumbUrl}
        alt={p.photos[0]?.caption ?? p.title}
        icon="box"
        to={to}
      />
      {off > 0 && <span className="home-badge">{t('product.discount', { percent: off })}</span>}
      <div className="home-card__body">
        <h3>
          <Link to={to}>{p.title}</Link>
        </h3>
        <span className="home-card__meta">{[p.unit, p.farmName].filter(Boolean).join(' · ')}</span>
        {p.rating.count > 0 && (
          <span className="home-card__rating">
            <Icon name="star" size={14} />
            {p.rating.average?.toFixed(1)} ({p.rating.count})
          </span>
        )}
        <div className="home-card__foot">
          <span>
            <span className="home-price">{formatBaht(p.effectivePriceMinor)}</span>
            {p.onSale && <s className="home-price--old">{formatBaht(p.priceMinor)}</s>}
          </span>
          {p.inStock ? (
            <Link to={to} className="home-add">
              <Icon name="cart" size={16} />
              {t('product.buy')}
            </Link>
          ) : (
            <span className="home-card__meta">{t('product.outOfStock')}</span>
          )}
        </div>
      </div>
    </article>
  );
}
