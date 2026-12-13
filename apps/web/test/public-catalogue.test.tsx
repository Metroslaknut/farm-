import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const request = vi.hoisted(() => vi.fn());
vi.mock('../src/api', () => ({ api: { request } }));

import MarketApp from '../src/pages/market/MarketApp';
import ShopApp from '../src/pages/shop/ShopApp';
import InboxApp from '../src/pages/inbox/InboxApp';
import FarmsApp from '../src/pages/farms/FarmsApp';
import { PublicLayout } from '../src/app/layouts/PublicLayout';
import { renderAs } from './helpers';

/** Fix prompt 2026-12-02, task 1: the marketplace and the shop are public; actions ask a visitor to sign in. */
const ID = (n: number) => String(n).padStart(24, '0');
const listing = {
  id: ID(1),
  farmId: ID(2),
  animalId: ID(3),
  seller: { id: ID(10), displayName: 'Somchai' },
  farmName: 'Happy Farm',
  title: 'Swamp buffalo',
  description: 'Calm and healthy',
  status: 'ACTIVE',
  askingPriceMinor: 5_000_000,
  currency: 'THB',
  negotiable: true,
  conditions: null,
  deliveryOptions: ['pickup'],
  photos: [],
  animal: {
    animalTypeId: ID(4),
    animalTypeName: 'Buffalo',
    breed: 'swamp',
    sex: 'female',
    birthDate: '2022-03-15',
    birthDateEstimated: false,
  },
  location: { province: 'Khon Kaen', district: 'Muang' },
  favoriteCount: 2,
  createdAt: '2026-03-01T00:00:00Z',
  viewer: { isSellerSide: false, favorited: false },
};
const product = {
  id: ID(5),
  farmId: ID(2),
  farmName: 'Happy Farm',
  seller: { id: ID(10), displayName: 'Somchai' },
  categoryKey: 'feed',
  categoryName: 'Animal feed',
  title: 'Dairy feed 25 kg',
  description: 'Pellet feed.',
  brand: null,
  sku: null,
  unit: 'bag',
  status: 'ACTIVE',
  currency: 'THB',
  priceMinor: 120_000,
  promotion: null,
  effectivePriceMinor: 120_000,
  onSale: false,
  specs: [],
  photos: [],
  deliveryOptions: ['pickup'],
  minOrderQty: 1,
  maxOrderQty: null,
  available: 8,
  inStock: true,
  regulatory: null,
  rating: { average: null, count: 0 },
  soldCount: 0,
  viewer: { isSellerSide: false },
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};

function Where() {
  const { pathname } = useLocation();
  return <output data-testid="where">{pathname}</output>;
}

function SearchAndHash() {
  const { search, hash } = useLocation();
  return <output data-testid="search-hash">{search + hash}</output>;
}

function ReturnTo() {
  const { state } = useLocation();
  return <output data-testid="return-to">{(state as { from?: string } | null)?.from ?? ''}</output>;
}

const app = (route: string) =>
  renderAs(
    <>
      <Routes>
        <Route path="/market/*" element={<MarketApp />} />
        <Route path="/shop/*" element={<ShopApp />} />
        <Route path="/messages/*" element={<InboxApp area="messages" />} />
        <Route
          path="/farms/sign-in"
          element={
            <>
              <p>sign-in page</p>
              <ReturnTo />
            </>
          }
        />
      </Routes>
      <Where />
      <SearchAndHash />
    </>,
    { status: 'anonymous', route },
  );

beforeEach(() => {
  request.mockReset();
  request.mockImplementation((_method: string, path: string) => {
    if (path === `/marketplace/listings/${listing.id}`) return Promise.resolve({ listing });
    if (path === `/shop/products/${product.id}`) return Promise.resolve({ product });
    if (path.endsWith('/reviews'))
      return Promise.resolve({ items: [], eligibility: { eligible: false, reviewed: false } });
    if (path === '/shop/categories') return Promise.resolve({ categories: [] });
    if (path === '/animal-types') return Promise.resolve({ animalTypes: [] });
    return Promise.resolve({ items: [], page: 1, pageSize: 24, total: 0 });
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  document.title = '';
});

describe('public marketplace and shop (signed out)', () => {
  it.each([
    [375, false],
    [1280, true],
  ])('renders the site footer at viewport width %i: %s', (width, footerVisible) => {
    vi.stubGlobal('matchMedia', (query: string) => {
      const minWidth = Number(query.match(/\d+/)?.[0] ?? 0);
      return {
        matches: width >= minWidth,
        media: query,
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      };
    });
    renderAs(
      <Routes>
        <Route element={<PublicLayout />}>
          <Route index element={<p>Page content</p>} />
        </Route>
      </Routes>,
      { status: 'anonymous', route: '/' },
    );
    expect(Boolean(screen.queryByRole('contentinfo'))).toBe(footerVisible);
  });

  it('the marketplace and the shop open without signing in', async () => {
    app('/market');
    expect(await screen.findByRole('heading', { name: 'Animal marketplace' })).toBeTruthy();
    expect(screen.getByTestId('where').textContent).toBe('/market');
    expect(document.title).toBe('Animal marketplace · FARM+');
    expect(document.querySelector('meta[name="description"]')?.getAttribute('content')).toMatch(
      /livestock/,
    );
    cleanup();
    app('/shop');
    expect(screen.getByTestId('where').textContent).toBe('/shop');
    expect(document.title).toBe('Shop · FARM+');
  });

  it('a visitor sees a listing; making an offer or saving opens "sign in to continue" and sends nothing', async () => {
    const user = userEvent.setup();
    app(`/market/listing/${listing.id}`);
    expect(await screen.findByRole('heading', { name: 'Swamp buffalo' })).toBeTruthy();
    // The title is set in an effect after the listing renders: wait for it (it failed once on CI, 2026-12-11).
    await waitFor(() => expect(document.title).toBe('Swamp buffalo · FARM+'));
    await user.type(screen.getByLabelText(/Your offer/), '45000');
    await user.click(screen.getByRole('button', { name: 'Send offer' }));
    const dialog = screen.getByRole('dialog', { name: 'Sign in to continue' });
    expect(within(dialog).getByRole('link', { name: 'Sign in' }).getAttribute('href')).toBe(
      '/farms/sign-in',
    );
    expect(within(dialog).getByRole('link', { name: 'Register' }).getAttribute('href')).toBe(
      '/farms/register',
    );
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await user.click(screen.getByRole('button', { name: /Save/ }));
    expect(screen.getByRole('dialog', { name: 'Sign in to continue' })).toBeTruthy();
    expect(request.mock.calls.filter((c) => c[0] !== 'GET')).toEqual([]);
  });

  it('a visitor sees a product; adding it to the cart opens the pop-up, and reviews say to sign in', async () => {
    const user = userEvent.setup();
    app(`/shop/product/${product.id}`);
    expect(await screen.findByRole('heading', { level: 1, name: 'Dairy feed 25 kg' })).toBeTruthy();
    expect(await screen.findByText('Sign in to review a product you have received.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Add to cart' }));
    expect(screen.getByRole('dialog', { name: 'Sign in to continue' })).toBeTruthy();
    expect(request.mock.calls.filter((c) => c[1] === '/shop/cart' || c[0] !== 'GET')).toEqual([]);
  });

  it('private market and shop pages still need an account', () => {
    for (const path of ['/market/offers', '/market/favorites', '/shop/cart']) {
      app(path);
      expect(screen.getByTestId('where').textContent, path).toBe('/farms/sign-in');
      expect(screen.getByTestId('return-to').textContent, path).toBe(path);
      cleanup();
    }
  });

  it('old order, wallet, and message URLs redirect to the account routes preserving IDs and query strings', () => {
    app('/market/orders/order-1?tab=tracking#details');
    expect(screen.getByTestId('where').textContent).toBe('/farms/orders/order-1');
    expect(screen.getByTestId('search-hash').textContent).toBe('?tab=tracking#details');
    cleanup();
    app('/market/wallet?tab=withdrawals');
    expect(screen.getByTestId('where').textContent).toBe('/farms/wallet');
    expect(screen.getByTestId('search-hash').textContent).toBe('?tab=withdrawals');
    cleanup();
    app('/shop/orders/order-2?tab=details');
    expect(screen.getByTestId('where').textContent).toBe('/farms/orders/order-2');
    expect(screen.getByTestId('search-hash').textContent).toBe('?tab=details');
    cleanup();
    app('/messages/conversation-3?focus=1');
    expect(screen.getByTestId('where').textContent).toBe('/farms/messages/conversation-3');
    expect(screen.getByTestId('search-hash').textContent).toBe('?focus=1');
  });

  it('guest access to the new account routes prompts sign-in and preserves the return URL', () => {
    renderAs(
      <>
        <Routes>
          <Route path="/farms/*" element={<FarmsApp />} />
          <Route path="/farms/sign-in" element={<ReturnTo />} />
        </Routes>
        <Where />
      </>,
      { status: 'anonymous', route: '/farms/orders?tab=active' },
    );
    expect(screen.getByTestId('where').textContent).toBe('/farms/sign-in');
    expect(screen.getByTestId('return-to').textContent).toBe('/farms/orders?tab=active');
  });

  it('does not render guest links to orders or wallet in the header or footer', async () => {
    app('/market');
    await screen.findByRole('heading', { name: 'Animal marketplace' });
    expect(screen.queryByRole('link', { name: 'Track orders' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Wallet' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'My orders' })).toBeNull();
  });
});
