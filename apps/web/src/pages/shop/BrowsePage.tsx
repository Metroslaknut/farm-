import { useState, type FormEvent, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  PRODUCT_SORTS,
  type Page,
  type ProductDTO,
  type ProductSort,
} from '@farmplus/shared-types';
import { parseBahtToMinor } from '@farmplus/shared-utils';
import { api } from '../../api';
import { shopCategories } from '../../lib/shopCategories';
import { Alert, Button, Checkbox, Modal, Select, TextField } from '../../components/ui';
import { HorizontalScroller } from '../../components/layout/HorizontalScroller';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { useAsync } from '../../lib/useAsync';
import { usePageMeta } from '../../lib/usePageMeta';
import { useUrlSeed } from '../../lib/useUrlSeed';
import { ProductCard, categoryLabel, useShopT, ViewToggle, type View } from './common';
import { useLocale } from '../../i18n';
import './shop-browse.css';

/** Upper bound of the price slider, in baht, until the dearest product is known (then rounded up from its price). */
const SLIDER_FALLBACK = 5000;
/** Below this width the sidebar stacks above the products (shop-browse.css), so it opens from a "Filters" button. */
const NARROW = '(max-width: 860px)';
/** Rounds the dearest price (in satang) up to a whole 1,000 baht, so every product fits under the slider. */
const sliderMaxFor = (maxMinor: number | undefined): number =>
  maxMinor && maxMinor > 0
    ? Math.max(1000, Math.ceil(maxMinor / 100 / 1000) * 1000)
    : SLIDER_FALLBACK;

interface Filters {
  q: string;
  category: string;
  minPrice: string;
  maxPrice: string;
  inStock: boolean;
  onSale: boolean;
  sort: ProductSort;
}
const EMPTY: Filters = {
  q: '',
  category: '',
  minPrice: '',
  maxPrice: '',
  inStock: false,
  onSale: false,
  sort: 'newest',
};

const isSort = (v: string | null): v is ProductSort => PRODUCT_SORTS.includes(v as ProductSort);

/**
 * Every filter lives in the URL (`?q=&category=&minPrice=&maxPrice=&inStock=true&onSale=true&sort=&page=`), so a reload,
 * the back button or a shared link shows the same list (staging QA Q9). Links from the site header search, category menu
 * and home page use the same keys.
 */
const fromUrl = (search: URLSearchParams): Filters => {
  const sort = search.get('sort');
  return {
    q: search.get('q') ?? '',
    category: search.get('category') ?? '',
    minPrice: search.get('minPrice') ?? '',
    maxPrice: search.get('maxPrice') ?? '',
    inStock: search.get('inStock') === 'true',
    onSale: search.get('onSale') === 'true',
    sort: isSort(sort) ? sort : EMPTY.sort,
  };
};
const pageFromUrl = (search: URLSearchParams): number => {
  const n = Number(search.get('page'));
  return Number.isInteger(n) && n > 1 ? n : 1;
};
const toUrl = (f: Filters, page: number): Record<string, string> => {
  const out: Record<string, string> = {};
  if (f.q) out['q'] = f.q;
  if (f.category) out['category'] = f.category;
  if (f.minPrice) out['minPrice'] = f.minPrice;
  if (f.maxPrice) out['maxPrice'] = f.maxPrice;
  if (f.inStock) out['inStock'] = 'true';
  if (f.onSale) out['onSale'] = 'true';
  if (f.sort !== EMPTY.sort) out['sort'] = f.sort;
  if (page > 1) out['page'] = String(page);
  return out;
};
const sameFilters = (a: Filters, b: Filters): boolean =>
  (Object.keys(EMPTY) as (keyof Filters)[]).every((k) => a[k] === b[k]);
/** A price box is usable when it is empty or a valid amount. */
const priceOk = (v: string): boolean => !v || parseBahtToMinor(v) !== undefined;

/** `/shop` — sidebar filters + result bar + product grid. */
export default function ShopBrowsePage() {
  const t = useShopT();
  usePageMeta(t('browse.title'), t('browse.metaDescription'));
  const [locale] = useLocale();
  const [search, setSearch] = useSearchParams();
  const [draft, setDraft] = useState<Filters>(() => fromUrl(search));
  const [applied, setAppliedState] = useState<Filters>(() => fromUrl(search));
  const [page, setPageState] = useState(() => pageFromUrl(search));
  const [view, setView] = useState<View>('grid');
  const narrow = useMediaQuery(NARROW);
  const [filtersOpen, setFiltersOpen] = useState(false);
  // The URL changed from outside (back/forward, a header search, a category link): show what it asks for. Our own
  // writes below already match the state, so they leave a half-typed price or search alone.
  useUrlSeed(fromUrl, (seed) => {
    const seedPage = pageFromUrl(search);
    if (sameFilters(seed, applied) && seedPage === page) return;
    setDraft(seed);
    setAppliedState(seed);
    setPageState(seedPage);
  });
  /** Changes the list and records it in the URL (a new history entry, so "back" returns to the previous list). */
  const commit = (next: Filters, nextPage: number) => {
    setAppliedState(next);
    setPageState(nextPage);
    setSearch(toUrl(next, nextPage));
  };
  const setApplied = (update: (a: Filters) => Filters) => commit(update(applied), 1);
  const setPage = (update: (p: number) => number) => commit(applied, update(page));
  const [filterError, setFilterError] = useState<
    'browse.errPriceFormat' | 'browse.errPriceRange'
  >();
  const cats = useAsync(() => shopCategories(), []);
  // The dearest product sets the slider's top end (a fixed ฿5,000 hid products up to ฿20,000, staging QA Q5).
  const dearest = useAsync(
    (signal) =>
      api.request<Page<ProductDTO>>('GET', '/shop/products', {
        signal,
        query: { page: 1, pageSize: 1, sort: 'price_desc' },
      }),
    [],
  );
  const sliderMax = sliderMaxFor(dearest.data?.items[0]?.effectivePriceMinor);
  const min = applied.minPrice ? parseBahtToMinor(applied.minPrice) : undefined;
  const max = applied.maxPrice ? parseBahtToMinor(applied.maxPrice) : undefined;
  const list = useAsync(
    (signal) =>
      api.request<Page<ProductDTO>>('GET', '/shop/products', {
        signal,
        query: {
          page,
          pageSize: 12,
          sort: applied.sort,
          ...(applied.q ? { q: applied.q } : {}),
          ...(applied.category ? { category: applied.category } : {}),
          ...(min !== undefined ? { minPriceMinor: min } : {}),
          ...(max !== undefined ? { maxPriceMinor: max } : {}),
          ...(applied.inStock ? { inStock: 'true' } : {}),
          ...(applied.onSale ? { onSale: 'true' } : {}),
        },
      }),
    [],
    { keepDataOn: [applied, page] },
  );

  /** Apply immediately (category, sort, stock/sale toggles). */
  const applyNow = (patch: Partial<Filters>) => {
    setDraft((d) => ({ ...d, ...patch }));
    setApplied((a) => ({ ...a, ...patch }));
  };

  /** Apply the price range (sidebar "Filter" button). */
  const applyPrice = (event: FormEvent) => {
    event.preventDefault();
    const lo = draft.minPrice ? parseBahtToMinor(draft.minPrice) : undefined;
    const hi = draft.maxPrice ? parseBahtToMinor(draft.maxPrice) : undefined;
    if ((draft.minPrice && lo === undefined) || (draft.maxPrice && hi === undefined))
      return setFilterError('browse.errPriceFormat');
    if (lo !== undefined && hi !== undefined && lo > hi)
      return setFilterError('browse.errPriceRange');
    setFilterError(undefined);
    setApplied((a) => ({ ...a, minPrice: draft.minPrice, maxPrice: draft.maxPrice }));
  };

  const clearAll = () => {
    setDraft(EMPTY);
    setApplied(() => EMPTY);
    setFilterError(undefined);
  };

  const data = list.data;
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const sliderValue = Math.min(sliderMax, Number(draft.maxPrice) || sliderMax);
  // The range under the slider: only for a range that is set and valid ("฿abc — ฿-5" or "฿0 — ฿5000" looked like a filter).
  const priceLabel =
    (draft.minPrice || draft.maxPrice) && priceOk(draft.minPrice) && priceOk(draft.maxPrice)
      ? draft.maxPrice
        ? t('browse.priceRange', { min: draft.minPrice || '0', max: draft.maxPrice })
        : t('browse.priceFrom', { min: draft.minPrice })
      : null;
  const activeCount =
    (applied.minPrice || applied.maxPrice ? 1 : 0) +
    (applied.category ? 1 : 0) +
    (applied.inStock ? 1 : 0) +
    (applied.onSale ? 1 : 0);

  const filters: ReactNode = (
    <>
      <section className="shop-widget">
        <h2 className="shop-widget__title">{t('browse.priceFilter')}</h2>
        <form className="shop-widget__body" onSubmit={applyPrice} noValidate>
          <div className="shop-price">
            <TextField
              label={t('browse.minPrice')}
              inputMode="decimal"
              value={draft.minPrice}
              placeholder="0"
              onChange={(e) => setDraft({ ...draft, minPrice: e.target.value })}
            />
            <TextField
              label={t('browse.maxPrice')}
              inputMode="decimal"
              value={draft.maxPrice}
              placeholder={String(sliderMax)}
              onChange={(e) => setDraft({ ...draft, maxPrice: e.target.value })}
            />
          </div>
          <input
            type="range"
            className="shop-range"
            min={0}
            max={sliderMax}
            step={10}
            value={sliderValue}
            aria-label={t('browse.maxPrice')}
            style={{ ['--fill' as string]: `${(sliderValue / sliderMax) * 100}%` }}
            onChange={(e) =>
              setDraft({
                ...draft,
                maxPrice: e.target.value === String(sliderMax) ? '' : e.target.value,
              })
            }
          />
          {filterError && <Alert tone="danger">{t(filterError)}</Alert>}
          <div className="shop-price__foot">
            <span className="shop-price__label">{priceLabel}</span>
            <Button type="submit" variant="primary">
              {t('browse.filter')}
            </Button>
          </div>
        </form>
      </section>

      {!narrow && (
        <section className="shop-widget">
          <h2 className="shop-widget__title">{t('browse.categories')}</h2>
          <div className="shop-widget__body shop-checklist">
            {cats.data?.categories
              .filter((c) => c.salesEnabled)
              .map((c) => (
                <Checkbox
                  key={c.key}
                  label={categoryLabel(c, locale)}
                  checked={applied.category === c.key}
                  onChange={(e) => applyNow({ category: e.target.checked ? c.key : '' })}
                />
              ))}
          </div>
        </section>
      )}

      <section className="shop-widget">
        <h2 className="shop-widget__title">{t('browse.moreFilters')}</h2>
        <div className="shop-widget__body shop-checklist">
          <Checkbox
            label={t('browse.inStock')}
            checked={applied.inStock}
            onChange={(e) => applyNow({ inStock: e.target.checked })}
          />
          <Checkbox
            label={t('browse.onSale')}
            checked={applied.onSale}
            onChange={(e) => applyNow({ onSale: e.target.checked })}
          />
          <Button onClick={clearAll}>{t('browse.clear')}</Button>
        </div>
      </section>
    </>
  );

  return (
    <div className="shop-page">
      {narrow && (
        <HorizontalScroller
          label={t('browse.categories')}
          activeKey={applied.category}
          className="shop-category-chips"
        >
          {(cats.data?.categories ?? [])
            .filter((c) => c.salesEnabled)
            .map((c) => (
              <button
                key={c.key}
                type="button"
                aria-pressed={applied.category === c.key}
                onClick={() => applyNow({ category: applied.category === c.key ? '' : c.key })}
              >
                {categoryLabel(c, locale)}
              </button>
            ))}
        </HorizontalScroller>
      )}
      <div className="shop-layout">
        {/* ───────── Sidebar (phones and tablets: a "Filters" button opens it in a sheet, staging QA Q6) ───────── */}
        {narrow ? (
          <Modal
            open={filtersOpen}
            onClose={() => setFiltersOpen(false)}
            title={t('browse.filterAria')}
            fullscreenOnPhone
            footer={
              <Button variant="primary" onClick={() => setFiltersOpen(false)}>
                {data ? t('browse.showResults', { count: data.total }) : t('browse.close')}
              </Button>
            }
          >
            <div className="shop-sidebar shop-sidebar--sheet">{filters}</div>
          </Modal>
        ) : (
          <aside className="shop-sidebar" aria-label={t('browse.filterAria')}>
            {filters}
          </aside>
        )}

        {/* ───────── Results ───────── */}
        <div className="shop-main">
          <div className="shop-bar">
            <span role="status" className="shop-bar__count">
              {data ? t('browse.showing', { count: data.total }) : t('loading')}
            </span>
            <HorizontalScroller label={t('browse.filterAria')} className="shop-toolbar-scroller">
              <div className="shop-bar__tools">
                {narrow && (
                  <Button
                    className="shop-bar__filters"
                    aria-haspopup="dialog"
                    onClick={() => setFiltersOpen(true)}
                  >
                    {activeCount
                      ? t('browse.filtersCount', { count: activeCount })
                      : t('browse.filters')}
                  </Button>
                )}
                <TextField
                  label={t('browse.search')}
                  value={draft.q}
                  onChange={(e) => setDraft({ ...draft, q: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') applyNow({ q: draft.q });
                  }}
                />
                <Select
                  label={t('browse.sortBy')}
                  value={applied.sort}
                  onChange={(e) => applyNow({ sort: e.target.value as ProductSort })}
                >
                  {PRODUCT_SORTS.map((s) => (
                    <option key={s} value={s}>
                      {t(`sort.${s}`)}
                    </option>
                  ))}
                </Select>
                <ViewToggle
                  view={view}
                  onChange={setView}
                  labels={{
                    group: t('browse.viewAria'),
                    grid: t('browse.gridView'),
                    list: t('browse.listView'),
                  }}
                />
              </div>
            </HorizontalScroller>
          </div>

          {list.error && <Alert tone="danger">{list.error}</Alert>}
          {data && data.items.length === 0 && <p className="shop-empty">{t('browse.empty')}</p>}

          <div className={view === 'grid' ? 'shop-grid' : 'shop-grid shop-grid--list'}>
            {data?.items.map((p) => (
              <ProductCard key={p.id} product={p} to={`/shop/product/${p.id}`} />
            ))}
          </div>

          {data && data.total > data.pageSize && (
            <div className="ds-row" style={{ marginTop: 'var(--ds-space-4)' }}>
              <Button disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                {t('browse.prev')}
              </Button>
              <span role="status">{t('browse.pageInfo', { page, pages, total: data.total })}</span>
              <Button disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>
                {t('browse.next')}
              </Button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
