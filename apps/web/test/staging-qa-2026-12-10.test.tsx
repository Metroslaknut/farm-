import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as AuthModule from '../src/auth/AuthContext';

const request = vi.hoisted(() => vi.fn());
const login = vi.hoisted(() => vi.fn());
vi.mock('../src/api', () => ({ api: { request } }));
vi.mock('../src/auth/AuthContext', async (importOriginal) => {
  const actual = await importOriginal<typeof AuthModule>();
  return {
    ...actual,
    useAuth: () => ({
      status: 'anonymous',
      login,
      verifyMfa: vi.fn(),
      completeSignIn: vi.fn(),
    }),
  };
});

import { SignInPrompt } from '../src/components/auth/SignInPrompt';
import { MediaItem } from '../src/pages/community/MediaViewer';
import SignInPage from '../src/pages/farms/SignInPage';
import ListingDetailPage from '../src/pages/market/ListingDetailPage';
import ShopBrowsePage from '../src/pages/shop/BrowsePage';

/** Regression tests for the staging QA findings of 2026-12-10 (guest pass on staging). */
const ID = (n: number) => String(n).padStart(24, '0');
const product = (over: object = {}) => ({
  id: ID(1),
  farmId: ID(10),
  farmName: 'Happy Farm',
  seller: { id: ID(20), displayName: 'Somchai' },
  categoryKey: 'feed',
  categoryName: 'Animal feed',
  title: 'Dairy feed 25 kg',
  description: 'Pellet feed.',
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
  rating: { average: 0, count: 0 },
  soldCount: 0,
  viewer: { isSellerSide: false },
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  ...over,
});
const page = (items: object[]) => ({ items, total: items.length, page: 1, pageSize: 12 });
const productCalls = () =>
  request.mock.calls
    .filter((c) => c[1] === '/shop/products')
    .map((c) => (c[2] as { query: Record<string, unknown> }).query);

function Where() {
  const location = useLocation();
  return <p data-testid="where">{location.pathname + location.search}</p>;
}

beforeEach(() => {
  request.mockReset();
  login.mockReset();
  request.mockImplementation(async (_m: string, path: string, opts?: { query?: object }) => {
    if (path === '/shop/categories')
      return {
        categories: [{ key: 'feed', name: 'Animal feed', regulation: 'none', salesEnabled: true }],
      };
    if (path === '/shop/products') {
      const q = (opts?.query ?? {}) as { sort?: string; pageSize?: number };
      // The dearest product (the slider's top end) costs ฿20,105.
      if (q.pageSize === 1) return page([product({ effectivePriceMinor: 2_010_500 })]);
      return page([product()]);
    }
    throw new Error(`unexpected ${path}`);
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('Q1 community media from the API', () => {
  it('loads an API-served photo from the API host, not a path on the web host', () => {
    render(
      <MediaItem
        media={{ id: 'm1', kind: 'image', url: '/api/v1/animal-photos/abc', caption: null }}
      />,
    );
    const img = screen.getByRole('img') as HTMLImageElement;
    // VITE_API_BASE_URL is unset in tests, so the path is kept; apiFileUrl is what prefixes it on staging.
    expect(img.getAttribute('src')).toBe(
      `${import.meta.env.VITE_API_BASE_URL ?? ''}/api/v1/animal-photos/abc`,
    );
    render(
      <MediaItem
        media={{ id: 'm2', kind: 'image', url: 'https://cdn.example.test/x.jpg', caption: 'Calf' }}
      />,
    );
    expect(screen.getByRole('img', { name: 'Calf' }).getAttribute('src')).toBe(
      'https://cdn.example.test/x.jpg',
    );
  });
});

describe('Q1 a photo that cannot be loaded', () => {
  it('shows a placeholder with a note instead of a broken image', () => {
    render(
      <MediaItem
        media={{ id: 'm3', kind: 'image', url: '/api/v1/animal-photos/gone', caption: null }}
      />,
    );
    fireEvent.error(screen.getByRole('img', { name: 'Photo' }));
    expect(document.querySelector('img')).toBeNull();
    expect(screen.getByRole('img', { name: 'Photo' }).textContent).toContain('Photo unavailable');
  });
});

describe('Q1 web Worker for /api/*', () => {
  it('answers 404 JSON (never the SPA page) for an API path on the web host', async () => {
    // @ts-expect-error plain JS module outside the TypeScript project
    const worker = (await import('../worker/api-not-found.mjs')).default as {
      fetch: (r: Request) => Response;
    };
    const res = worker.fetch(new Request('https://web.example.test/api/v1/animal-photos/x'));
    expect(res.status).toBe(404);
    expect(res.headers.get('content-type')).toContain('application/json');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('NOT_FOUND');
  });
});

describe('Q2/Q3 sign-in pop-up', () => {
  it('styles Register and Sign in as buttons (Sign in is the primary one) and takes a custom title', () => {
    render(
      <MemoryRouter>
        <SignInPrompt
          open
          onClose={() => undefined}
          title="Sign in to join the community"
          body="Read freely."
        />
      </MemoryRouter>,
    );
    expect(screen.getByText('Sign in to join the community')).toBeTruthy();
    expect(screen.getByText('Read freely.')).toBeTruthy();
    const signIn = screen.getByRole('link', { name: 'Sign in' });
    const register = screen.getByRole('link', { name: 'Register' });
    expect(signIn.className).toBe('ds-btn ds-btn--primary');
    expect(register.className).toBe('ds-btn');
  });
});

describe('Q5/Q9/Q10 shop filters', () => {
  it('reads every filter from the URL and writes changes back to it', async () => {
    render(
      <MemoryRouter
        initialEntries={[
          '/shop?q=hay&minPrice=100&maxPrice=900&inStock=true&sort=price_asc&page=2',
        ]}
      >
        <Routes>
          <Route
            path="/shop"
            element={
              <>
                <ShopBrowsePage />
                <Where />
              </>
            }
          />
        </Routes>
      </MemoryRouter>,
    );
    await screen.findByText('Dairy feed 25 kg');
    const list = productCalls().find((q) => q['pageSize'] === 12)!;
    expect(list).toMatchObject({
      q: 'hay',
      minPriceMinor: 10_000,
      maxPriceMinor: 90_000,
      inStock: 'true',
      sort: 'price_asc',
      page: 2,
    });
    await userEvent.selectOptions(screen.getByLabelText('Sort by'), 'price_desc');
    const where = new URLSearchParams(screen.getByTestId('where').textContent!.split('?')[1]);
    expect(where.get('sort')).toBe('price_desc');
    expect(where.get('q')).toBe('hay');
    expect(where.get('page')).toBeNull(); // a new sort starts at page 1
  });

  it('sets the slider top from the dearest product and only shows a valid, chosen range', async () => {
    render(
      <MemoryRouter initialEntries={['/shop']}>
        <ShopBrowsePage />
      </MemoryRouter>,
    );
    await screen.findByText('Dairy feed 25 kg');
    const slider = screen.getByRole('slider', { name: 'Highest price (฿)' });
    await waitFor(() => expect(slider.getAttribute('max')).toBe('21000'));
    // Nothing chosen: no "Price: ฿0 — ฿5000" that looks like a filter.
    expect(screen.queryByText(/^Price: ฿/)).toBeNull();
    const [minBox, maxBox] = screen.getAllByRole('textbox', { name: /price/ });
    await userEvent.type(minBox!, 'abc');
    await userEvent.type(maxBox!, '-5');
    expect(screen.queryByText(/^Price: ฿/)).toBeNull();
    await userEvent.clear(minBox!);
    await userEvent.clear(maxBox!);
    await userEvent.type(minBox!, '500');
    expect(screen.getByText('Price: ฿500 and up')).toBeTruthy();
    await userEvent.type(maxBox!, '900');
    expect(screen.getByText('Price: ฿500 — ฿900')).toBeTruthy();
  });
});

describe('Q6 shop filters on phones and tablets', () => {
  it('opens the filters from a button instead of showing them above the products', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(max-width: 860px)',
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    render(
      <MemoryRouter initialEntries={['/shop?category=feed']}>
        <ShopBrowsePage />
      </MemoryRouter>,
    );
    await screen.findByText('Dairy feed 25 kg');
    expect(screen.queryByRole('complementary', { name: 'Filter products' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Filters (1)' }));
    const sheet = screen.getByRole('dialog', { name: 'Filter products' });
    // On phones the categories are chips above the products (not checkboxes in the sheet).
    expect(within(sheet).queryByRole('checkbox', { name: 'Animal feed' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Animal feed', pressed: true })).toBeTruthy();
    await userEvent.click(within(sheet).getByRole('button', { name: 'Show 1 products' }));
  });
});

describe('Q8 sign-in with empty boxes', () => {
  it('flags each empty box under the box and sends nothing', async () => {
    render(
      <MemoryRouter>
        <SignInPage />
      </MemoryRouter>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Sign in', exact: true } as never));
    expect(login).not.toHaveBeenCalled();
    const id = screen.getByLabelText(/Email or phone/);
    expect(id.getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByText('Enter your email or phone')).toBeTruthy();
    expect(screen.getByText('Enter your password')).toBeTruthy();
    await userEvent.type(id, 'farmer@example.test');
    expect(id.getAttribute('aria-invalid')).toBeNull();
  });
});

describe('Q11 a listing that does not exist', () => {
  it('says so and links back to the marketplace', async () => {
    request.mockRejectedValue(Object.assign(new Error('Not found'), { code: 'NOT_FOUND' }));
    render(
      <MemoryRouter initialEntries={['/market/listing/abc']}>
        <Routes>
          <Route path="/market/listing/:id" element={<ListingDetailPage />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(
      (await screen.findByRole('link', { name: /Back to the marketplace/ })).getAttribute('href'),
    ).toBe('/market');
  });
});
