import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const request = vi.hoisted(() => vi.fn());
vi.mock('../src/api', () => ({ api: { request } }));
vi.mock('../src/auth/AuthContext', async () => ({
  AuthContext: (await import('react')).createContext(null),
  useAuth: () => ({
    status: 'authenticated',
    user: { displayName: 'Somchai', email: 's@example.test', roles: ['farm_owner'] },
  }),
}));

import { AuthContext } from '../src/auth/AuthContext';
import { TipCards } from '../src/components/assistant/TipCards';
import FarmHomePage from '../src/pages/farms/FarmHomePage';
import { FarmShell } from '../src/pages/farms/shell/FarmShell';

/** Farm overview UI (fix prompt 2026-12-12, task 2): stat cards, one chart or an empty state, checklist, mobile header. */
const farm = (id: string, name: string) => ({
  id,
  name,
  status: 'active',
  location: { province: 'ขอนแก่น' },
  contact: { phone: '0812345678' },
  animalTypeIds: [],
  myRole: 'owner',
  createdAt: '2026-01-01T00:00:00Z',
});
const OWNER = [
  'farm.read',
  'animals.read',
  'animals.write',
  'records.read',
  'records.write',
  'listings.manage',
];
const points = (...values: number[]) =>
  values.map((value, i) => ({ period: `2026-11-0${i + 1}`, value }));
const section = (over: object = {}) => ({
  available: true,
  metrics: {},
  tables: {},
  series: {},
  ...over,
});
function dashboard(sections: string[], sales: { gross: number[]; net: number[] }) {
  const total = (v: number[]) => v.reduce((a, b) => a + b, 0);
  return {
    meta: {},
    definitions: {},
    sections: Object.fromEntries(
      sections.map((s) => [
        s,
        s === 'sales'
          ? section({
              metrics: {
                grossSalesMinor: total(sales.gross),
                estimatedNetProceedsMinor: total(sales.net),
                ordersPaid: 0,
              },
              series: { grossSales: points(...sales.gross), netProceeds: points(...sales.net) },
              tables: { recentOrders: { columns: [], rows: [] } },
            })
          : s === 'products'
            ? section({ tables: { topProducts: { columns: [], rows: [] } } })
            : s === 'growth'
              ? section({
                  metrics: { weighingsInRange: 0 },
                  tables: { gainByAnimal: { rows: [] } },
                })
              : section(),
      ]),
    ),
  };
}

function mockApi(opts: {
  farms?: { id: string; name: string }[];
  sales?: { gross: number[]; net: number[] };
  tips?: unknown[];
}) {
  const farms = opts.farms ?? [{ id: 'f1', name: 'Happy Farm' }];
  const sales = opts.sales ?? { gross: [0, 0], net: [0, 0] };
  request.mockImplementation(
    async (method: string, path: string, o?: { query?: Record<string, unknown> }) => {
      if (path.startsWith('/assistant/suggestions')) return { tips: opts.tips ?? [] };
      const id = path.match(/^\/farms\/(f\d)/)?.[1];
      const key = `${method} ${path.replace(/^\/farms\/f\d/, '/farms/:id')}`;
      switch (key) {
        case 'GET /farms/me':
          return {
            status: 'ready',
            canCreateFarm: true,
            farms: farms.map((f) => farm(f.id, f.name)),
          };
        case 'GET /farms/:id':
          return {
            farm: {
              ...farm(id!, farms.find((f) => f.id === id)!.name),
              access: { via: 'member', permissions: OWNER },
              stats: { animalsTotal: 0, animalsActive: 0, byStatus: {} },
            },
          };
        case 'GET /farms/:id/dashboard':
          return dashboard(String(o?.query?.['sections']).split(','), sales);
        case 'GET /farms/:id/summary':
          return {
            totals: {
              total: 0,
              onFarm: 0,
              forSale: 0,
              sold: 0,
              needsGrowthCheck: 0,
              outsideStandard: 0,
            },
            byType: [],
            growthCheckDays: 30,
            trade: { listingsByStatus: {}, animalOrders: 0 },
          };
        case 'GET /farms/:id/products':
          return { items: [], page: 1, pageSize: 1, total: 0 };
        default:
          // The shell's inbox (notifications, messages) is not part of these tests.
          if (
            path.startsWith('/me/') ||
            path.startsWith('/notifications') ||
            path.startsWith('/chat')
          )
            return { items: [], unread: 0 };
          throw new Error(`unexpected request ${method} ${path}`);
      }
    },
  );
}

const open = (path = '/farms/f1') =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/farms" element={<FarmShell />}>
          <Route path="orders" element={<p>Orders page</p>} />
          <Route path="wallet" element={<p>Wallet page</p>} />
          <Route path="messages" element={<p>Messages page</p>} />
          <Route path="messages/:conversationId" element={<p>Conversation page</p>} />
          <Route path=":farmId" element={<FarmHomePage />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );

beforeEach(() => {
  request.mockReset();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ ok: false })),
  );
});

describe('farm overview', () => {
  it('shows account-level orders, wallet and messages in the farm menu', async () => {
    mockApi({});
    const user = userEvent.setup();
    open('/farms/orders');
    expect(await screen.findByText('Orders page')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'My orders' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Wallet' })).toBeTruthy();
    await user.click(screen.getByRole('link', { name: 'Messages' }));
    expect(await screen.findByText('Messages page')).toBeTruthy();
    expect(document.querySelector('.fd-shell')).not.toBeNull();
  });

  it('a new seller farm: ฿0 cards without flat sparklines, a short empty state instead of the chart, and one checklist', async () => {
    mockApi({});
    const { container } = open();
    expect(await screen.findByRole('heading', { name: 'Overview', level: 1 })).toBeTruthy();
    const gross = (await screen.findByText('Gross sales', { selector: 'dt' })).closest('div')!;
    expect(within(gross).getByText('฿0')).toBeTruthy(); // no ".00"
    expect(container.querySelector('.fd-spark')).toBeNull(); // all zero: no flat line
    // One chart card (sales and earnings share the axis), here empty: no axes, a way to start.
    expect(await screen.findByText('No sales in this period yet')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Add a product' }).getAttribute('href')).toBe(
      '/shop/sell/f1/new',
    );
    expect(container.querySelector('.fd-chart svg')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Earnings' })).toBeNull();
    // Empty lists are left out…
    expect(screen.queryByRole('heading', { name: 'Recent orders' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Best growers' })).toBeNull();
    // …and the next steps are one checklist.
    const start = await screen.findByRole('region', { name: 'Getting started' });
    expect(within(start).getByText('0 of 4 steps done')).toBeTruthy();
    for (const step of [
      'Add your first animal',
      'Record a weight',
      'List an animal for sale',
      'Add a product to your shop',
    ])
      expect(within(start).getByText(new RegExp(step))).toBeTruthy();
    expect(within(start).getAllByRole('link', { name: 'Start' })[0]!.getAttribute('href')).toBe(
      '/farms/f1/animals/new',
    );
  });

  it('with sales: the line chart, a small "View as table" link, and the sparkline', async () => {
    mockApi({ sales: { gross: [100_000, 250_050], net: [90_000, 225_000] } });
    const { container } = open();
    const gross = (await screen.findByText('Gross sales', { selector: 'dt' })).closest('div')!;
    await waitFor(() => expect(within(gross).getByText('฿3,500.50')).toBeTruthy());
    await waitFor(() => expect(container.querySelector('.fd-chart svg')).toBeTruthy());
    expect(screen.getByText('View as table')).toBeTruthy();
    expect(container.querySelector('.fd-spark')).toBeTruthy();
    expect(screen.queryByText('No sales in this period yet')).toBeNull();
  });

  it('a tip uses the brand green; "remind me" and "hide" are ghost buttons', async () => {
    mockApi({
      tips: [
        {
          key: 'first-animal:f1',
          rule: 'first-animal',
          severity: 'action',
          params: {},
          action: { route: '/farms/f1/animals/new' },
        },
      ],
    });
    // The tips need a signed-in person (the context is a stub in this file).
    render(
      <MemoryRouter initialEntries={['/farms/f1']}>
        <AuthContext.Provider value={{ status: 'authenticated' } as never}>
          <TipCards farmId="f1" compact brand />
        </AuthContext.Provider>
      </MemoryRouter>,
    );
    const tips = await screen.findByTestId('assistant-tips');
    const alert = await within(tips).findByRole('status');
    expect(alert.className).toContain('ds-alert--brand');
    expect(within(alert).getByRole('button', { name: 'Hide' }).className).toContain(
      'ds-btn--ghost',
    );
  });
});

describe('farm top bar on tablets and phones', () => {
  it('names the farm next to the menu button; with several farms it switches farm', async () => {
    mockApi({
      farms: [
        { id: 'f1', name: 'Happy Farm' },
        { id: 'f2', name: 'Second Farm' },
      ],
    });
    open();
    const button = await screen.findByRole('button', { name: /Happy Farm.*Switch farm/ });
    await userEvent.click(button);
    const menu = screen.getByRole('menu', { name: 'Switch farm' });
    expect(
      within(menu)
        .getByRole('menuitemradio', { name: /Happy Farm/ })
        .getAttribute('aria-checked'),
    ).toBe('true');
    await userEvent.click(within(menu).getByRole('menuitemradio', { name: 'Second Farm' }));
    expect(await screen.findByRole('button', { name: /Second Farm.*Switch farm/ })).toBeTruthy();
  });

  it('the language switch is also in the account menu (phones hide the top-bar button)', async () => {
    mockApi({});
    open();
    const accountButton = document.querySelector<HTMLButtonElement>('.fd-account');
    expect(accountButton).not.toBeNull();
    await userEvent.click(accountButton!);
    expect(screen.getByRole('menuitem', { name: 'Switch to Thai' })).toBeTruthy();
  });
});
