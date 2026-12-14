import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const request = vi.hoisted(() => vi.fn());
vi.mock('../src/api', () => ({ api: { request } }));

import { App } from '../src/App';
import { SiteHeader } from '../src/components/layout/SiteHeader';
import { setLocale } from '../src/i18n';
import { renderAs } from './helpers';

/** Home page refresh (fix prompt 2026-12-12, task 1): hidden empty sections, skeletons, the category row, compact header. */
const BUFFALO = '6a0000000000000000000001';
const listing = {
  id: 'l1',
  farmId: 'f1',
  animalId: 'a1',
  seller: { id: 's1', displayName: 'Seller' },
  farmName: 'Buffalo Farm',
  title: 'Swamp buffalo cow',
  status: 'ACTIVE',
  askingPriceMinor: 5_000_000,
  currency: 'THB',
  negotiable: false,
  deliveryOptions: ['pickup'],
  photos: [],
  animal: {
    animalTypeId: BUFFALO,
    animalTypeName: 'Buffalo',
    sex: 'female',
    birthDateEstimated: false,
  },
  location: { province: 'Khon Kaen' },
  favoriteCount: 0,
  createdAt: '2026-10-01T00:00:00.000Z',
  viewer: { isSellerSide: false, favorited: false },
};

type Reply = (query: Record<string, unknown> | undefined) => unknown;
function serve(replies: Record<string, Reply>) {
  request.mockImplementation(
    (_m: string, path: string, opts?: { query?: Record<string, unknown> }) => {
      const reply = replies[path];
      return reply
        ? Promise.resolve(reply(opts?.query))
        : Promise.reject(new Error(`unexpected ${path}`));
    },
  );
}
const categories = () => ({
  categories: [{ key: 'feed', name: 'Animal feed', nameTh: 'อาหารสัตว์', salesEnabled: true }],
});
const emptyPage = () => ({ items: [], page: 1, pageSize: 8, total: 0 });
const home = () =>
  renderAs(
    <Routes>
      <Route path="/" element={<App />} />
    </Routes>,
    { status: 'anonymous', route: '/' },
  );

beforeEach(() => {
  setLocale('en');
  request.mockReset();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('home page sections', () => {
  it('nothing on sale and nothing sold: those sections are left out; no listings: one "list the first animal" card', async () => {
    serve({
      '/shop/categories': categories,
      '/shop/products': emptyPage,
      '/marketplace/listings': () => ({ items: [] }),
    });
    home();
    const listings = await screen.findByRole('region', { name: 'Latest animals for sale' });
    const cta = await within(listings).findByRole('link', { name: 'List an animal' });
    expect(cta.getAttribute('href')).toBe('/market/sell');
    expect(within(listings).getByRole('heading', { name: /No listings yet/ })).toBeTruthy();
    await waitFor(() =>
      expect(screen.queryByRole('region', { name: 'Discounted products' })).toBeNull(),
    );
    expect(screen.queryByRole('region', { name: 'Best sellers' })).toBeNull();
    expect(screen.queryByText('No discounted products right now')).toBeNull();
  });

  it('while loading: skeleton cards, never the empty text', async () => {
    let release: (v: unknown) => void = () => undefined;
    const pending = new Promise((resolve) => (release = resolve));
    request.mockImplementation((_m: string, path: string) =>
      path === '/shop/categories' ? Promise.resolve(categories()) : pending,
    );
    home();
    const deals = screen.getByRole('region', { name: 'Discounted products' });
    expect(within(deals).getByRole('status', { name: 'Loading…' })).toBeTruthy();
    expect(screen.queryByText(/No listings yet/)).toBeNull();
    await act(async () => release({ items: [] }));
  });

  it('the category row: shop categories, then the market for each animal type on sale, then the discounts', async () => {
    serve({
      '/shop/categories': categories,
      '/shop/products': emptyPage,
      '/marketplace/listings': (q) => {
        expect(q).toEqual({ sort: 'newest', limit: 24 });
        return { items: [listing, { ...listing, id: 'l2' }] };
      },
      '/animal-types': () => ({
        animalTypes: [{ id: BUFFALO, key: 'buffalo', name: 'Buffalo', nameTh: 'กระบือ' }],
      }),
    });
    home();
    expect((await screen.findByRole('link', { name: 'Animal feed' })).getAttribute('href')).toBe(
      '/shop?category=feed',
    );
    const market = await screen.findByRole('link', { name: 'Buffalo market' });
    expect(market.getAttribute('href')).toBe(`/market?animalTypeId=${BUFFALO}`);
    expect(screen.getAllByRole('link', { name: 'Buffalo market' })).toHaveLength(1); // one per type
    expect(screen.getByRole('link', { name: 'On sale' }).getAttribute('href')).toBe(
      '/shop?onSale=true',
    );
    // The listings section still shows at most 4 of the 24 read.
    const listings = screen.getByRole('region', { name: 'Latest animals for sale' });
    expect(within(listings).getAllByRole('article')).toHaveLength(2);
  });
});

describe('compact header', () => {
  function setup() {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: true, // tablet/desktop
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    let fire: (visible: boolean) => void = () => undefined;
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(cb: (entries: { isIntersecting: boolean }[]) => void) {
          fire = (visible) => cb([{ isIntersecting: visible }]);
        }
        observe() {}
        disconnect() {}
      },
    );
    serve({ '/shop/categories': categories });
    const scroll = vi.spyOn(window, 'addEventListener');
    const view = renderAs(<SiteHeader />, { status: 'anonymous', route: '/' });
    const header = view.container.querySelector('header')!;
    return { header, view, scroll, fire: (v: boolean) => act(() => fire(v)) };
  }

  it('shrinks once the top of the page is scrolled away and grows back at the top — with no scroll listener', () => {
    const { header, view, scroll, fire } = setup();
    expect(header.classList.contains('site-header--compact')).toBe(false);
    fire(false);
    expect(header.classList.contains('site-header--compact')).toBe(true);
    // A spacer keeps the expanded height in the page, so the content does not jump.
    expect(view.container.querySelector('.site-header-spacer')).toBeTruthy();
    fire(true);
    expect(header.classList.contains('site-header--compact')).toBe(false);
    expect(view.container.querySelector('.site-header-spacer')).toBeNull();
    expect(scroll.mock.calls.some(([type]) => type === 'scroll')).toBe(false);
  });

  it('"Menu and settings" brings back the top bar (language, theme) and the section menu; Escape closes it', async () => {
    const { header, fire } = setup();
    fire(false);
    const more = screen.getByRole('button', { name: 'Menu and settings' });
    expect(more.getAttribute('aria-expanded')).toBe('false');
    await userEvent.click(more);
    expect(header.classList.contains('site-header--more')).toBe(true);
    expect(more.getAttribute('aria-expanded')).toBe('true');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(header.classList.contains('site-header--more')).toBe(false);
    expect(document.activeElement).toBe(more);
  });
});
