import { act, render, renderHook, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { lazy, type ReactNode } from 'react';
import { MemoryRouter, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Code review 2026-11-30: M-05 (unknown paths in an area were a blank page), M-06 (no root error boundary: a lazy
 * area that failed to load after a deploy left a white screen), M-07 (useAsync showed the previous deps' data under
 * the new URL) and L-20 (the area loading text was hard-coded English).
 */
const request = vi.hoisted(() => vi.fn());
vi.mock('../src/api', () => ({ api: { request }, refreshSession: vi.fn() }));
// M-08: counts how often the realtime client module is loaded (it must not be while signed out).
const realtime = vi.hoisted(() => ({
  loaded: 0,
  client: {
    state: 'connecting',
    on: () => () => undefined,
    onState: () => () => undefined,
    onResync: () => () => undefined,
    reconnect: () => undefined,
    close: () => undefined,
  },
}));
vi.mock('@farmplus/api-client/realtime', () => {
  realtime.loaded += 1;
  return { createRealtimeClient: () => realtime.client };
});
vi.mock('../src/auth/AuthContext', async () => ({
  AuthContext: (await import('react')).createContext(null),
  useAuth: () => ({ status: 'authenticated', user: { displayName: 'Somchai', roles: [] } }),
}));
// The layouts need the whole header and many endpoints; these tests are about the areas' own routes.
vi.mock('../src/app/layouts/PublicLayout', () => ({ PublicLayout: () => <Outlet /> }));
vi.mock('../src/pages/farms/shell/FarmShell', () => ({ FarmShell: () => <Outlet /> }));
vi.mock('../src/pages/farms/RequireFarmSetup', () => ({ default: () => <Outlet /> }));

import { AppErrorBoundary, isChunkLoadError, LazyArea } from '../src/app/AppErrorBoundary';
import { AuthContext } from '../src/auth/AuthContext';
import { TableScroll } from '../src/components/ui';
import { setLocale } from '../src/i18n';
import { InboxProvider, useInbox } from '../src/lib/inbox';
import { useAsync } from '../src/lib/useAsync';
import FarmsApp from '../src/pages/farms/FarmsApp';
import InboxApp from '../src/pages/inbox/InboxApp';
import MarketApp from '../src/pages/market/MarketApp';
import ShopApp from '../src/pages/shop/ShopApp';
import VideosApp from '../src/pages/videos/VideosApp';

beforeEach(() => {
  request.mockReset();
});

describe('M-08: the realtime client loads only after sign-in', () => {
  function State() {
    return <p>{useInbox().client ? 'live' : 'no client'}</p>;
  }

  it('signed out: the socket.io chunk is never requested; signed in: it is', async () => {
    request.mockResolvedValue({ notifications: 0, messages: 0, byCategory: {} });
    const view = render(
      <InboxProvider>
        <State />
      </InboxProvider>,
    );
    await act(async () => undefined);
    expect(realtime.loaded).toBe(0);
    expect(screen.getByText('no client')).toBeTruthy();
    view.unmount();

    render(
      <AuthContext.Provider value={{ status: 'authenticated' } as never}>
        <InboxProvider>
          <State />
        </InboxProvider>
      </AuthContext.Provider>,
    );
    expect(await screen.findByText('live')).toBeTruthy();
    expect(realtime.loaded).toBe(1);
  });
});

describe('M-05: unknown paths in each area show "not found"', () => {
  it.each([
    ['/shop/no-such-page', <ShopApp key="s" />],
    ['/market/no-such-page/really', <MarketApp key="m" />],
    ['/videos/no-such-page', <VideosApp key="v" />],
    ['/notifications/no-such-page', <InboxApp key="n" area="notifications" />],
  ])('%s', async (path, app) => {
    const area = path.split('/')[1];
    render(
      <MemoryRouter initialEntries={[path]}>
        {/* The areas are mounted under "/<area>/*" in main.tsx. */}
        <RoutesUnder base={`/${area}/*`}>{app}</RoutesUnder>
      </MemoryRouter>,
    );
    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeTruthy();
    expect(request).not.toHaveBeenCalled();
  });

  it('the old /messages/... URL redirects to /farms/messages/... (unknown paths are handled there)', async () => {
    function Where() {
      return <p data-testid="where">{useLocation().pathname}</p>;
    }
    render(
      <MemoryRouter initialEntries={['/messages/c1/no-such-page?x=1']}>
        <Routes>
          <Route path="/messages/*" element={<InboxApp area="messages" />} />
          <Route path="/farms/*" element={<Where />} />
        </Routes>
      </MemoryRouter>,
    );
    expect((await screen.findByTestId('where')).textContent).toBe(
      '/farms/messages/c1/no-such-page',
    );
  });
});

function RoutesUnder({ base, children }: { base: string; children: ReactNode }) {
  return (
    <Routes>
      <Route path={base} element={children} />
    </Routes>
  );
}

describe('M-06: root error boundary', () => {
  let spy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => spy.mockRestore());

  it('recognises the chunk-load errors of each browser', () => {
    expect(
      isChunkLoadError(new TypeError('Failed to fetch dynamically imported module: /assets/x.js')),
    ).toBe(true);
    expect(isChunkLoadError(new TypeError('error loading dynamically imported module'))).toBe(true);
    expect(isChunkLoadError(new TypeError('Importing a module script failed.'))).toBe(true);
    expect(isChunkLoadError(new Error('Unable to preload CSS for /assets/a.css'))).toBe(true);
    expect(isChunkLoadError(new Error('boom'))).toBe(false);
    expect(isChunkLoadError('Failed to fetch dynamically imported module')).toBe(false);
  });

  it('a lazy area whose file is gone offers a reload (English and Thai)', async () => {
    const Gone = lazy(() =>
      Promise.reject(new TypeError('Failed to fetch dynamically imported module: /assets/a.js')),
    );
    const reload = vi.fn();
    const original = window.location;
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...original, reload },
    });
    try {
      const view = render(
        <AppErrorBoundary>
          <LazyArea>
            <Gone />
          </LazyArea>
        </AppErrorBoundary>,
      );
      expect(
        await screen.findByRole('heading', { name: 'A new version of FARM+ is available' }),
      ).toBeTruthy();
      await userEvent.click(screen.getByRole('button', { name: 'Reload' }));
      expect(reload).toHaveBeenCalledTimes(1);
      act(() => setLocale('th'));
      expect(screen.getByRole('heading', { name: 'มี FARM+ เวอร์ชันใหม่' })).toBeTruthy();
      expect(screen.getByRole('button', { name: 'โหลดหน้าใหม่' })).toBeTruthy();
      view.unmount();
    } finally {
      Object.defineProperty(window, 'location', { configurable: true, value: original });
    }
  });

  it('any other crash outside the page boundaries still offers a reload, not a white screen', () => {
    function Boom(): never {
      throw new Error('boom');
    }
    render(
      <AppErrorBoundary>
        <Boom />
      </AppErrorBoundary>,
    );
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Something went wrong' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Reload' })).toBeTruthy();
  });
});

describe('L-20: the area loading text is translated', () => {
  it('shows "Loading…" in English and Thai', () => {
    const Never = lazy(() => new Promise<never>(() => undefined));
    render(
      <LazyArea>
        <Never />
      </LazyArea>,
    );
    expect(screen.getByRole('status').textContent).toBe('Loading…');
    act(() => setLocale('th'));
    expect(screen.getByRole('status').textContent).toBe('กำลังโหลด…');
  });
});

describe('M-07: useAsync never shows the previous deps’ data', () => {
  /** A request per call that the test settles by hand. */
  function deferred() {
    const calls: { arg: string; resolve: (v: string) => void; reject: (e: Error) => void }[] = [];
    const fn = (arg: string) =>
      new Promise<string>((resolve, reject) => calls.push({ arg, resolve, reject }));
    return { calls, fn };
  }

  it('changing deps drops the data until the new data arrives', async () => {
    const { calls, fn } = deferred();
    const { result, rerender } = renderHook(({ id }) => useAsync(() => fn(id), [id]), {
      initialProps: { id: 'a' },
    });
    await act(async () => calls[0]!.resolve('A'));
    expect(result.current).toMatchObject({ data: 'A', loading: false });
    rerender({ id: 'b' });
    expect(result.current).toMatchObject({ data: undefined, loading: true });
    await act(async () => calls[1]!.resolve('B'));
    expect(result.current).toMatchObject({ data: 'B', loading: false });
  });

  it('reload() and keepDataOn keep the current data while loading', async () => {
    const { calls, fn } = deferred();
    const { result, rerender } = renderHook(
      ({ id, version }) => useAsync(() => fn(id), [id], { keepDataOn: [version] }),
      { initialProps: { id: 'a', version: 0 } },
    );
    await act(async () => calls[0]!.resolve('A1'));
    act(() => result.current.reload());
    expect(result.current).toMatchObject({ data: 'A1', loading: true });
    await act(async () => calls[1]!.resolve('A2'));
    rerender({ id: 'a', version: 1 });
    expect(result.current).toMatchObject({ data: 'A2', loading: true });
    await act(async () => calls[2]!.resolve('A3'));
    expect(result.current).toMatchObject({ data: 'A3', loading: false });
  });

  it('a failed reload keeps the data; a failure for new deps does not show the old data', async () => {
    const { calls, fn } = deferred();
    const { result, rerender } = renderHook(({ id }) => useAsync(() => fn(id), [id]), {
      initialProps: { id: 'a' },
    });
    await act(async () => calls[0]!.resolve('A'));
    act(() => result.current.reload());
    await act(async () => calls[1]!.reject(new Error('offline')));
    expect(result.current).toMatchObject({ data: 'A', error: 'offline', loading: false });
    rerender({ id: 'b' });
    await act(async () => calls[2]!.reject(new Error('offline')));
    expect(result.current).toMatchObject({ data: undefined, error: 'offline', loading: false });
  });
});

describe('M-07: following a parent link on the animal page', () => {
  const PERMS = ['farm.read', 'animals.read', 'animals.write', 'animals.archive'];
  const farm = {
    farm: {
      id: 'f1',
      name: 'Happy Farm',
      status: 'active',
      location: {},
      contact: {},
      myRole: 'owner',
      createdAt: '2026-01-01T00:00:00Z',
      access: { via: 'member', permissions: PERMS },
      stats: { animalsTotal: 2, animalsActive: 2, byStatus: { active: 2 } },
    },
  };
  const animal = (id: string, code: string, over: object = {}) => ({
    id,
    farmId: 'f1',
    animalCode: code,
    animalType: { id: 't1', key: 'buffalo', name: 'Buffalo' },
    sex: 'female',
    currentStatus: 'active',
    archived: false,
    birthDateEstimated: false,
    origin: { kind: 'born_on_farm' },
    offspringCount: 0,
    media: [],
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    ...over,
  });

  it('shows "loading" (not the child) under the parent URL, then the parent with a fresh form', async () => {
    let releaseSire: () => void = () => undefined;
    const sireHeld = new Promise<void>((r) => (releaseSire = r));
    request.mockImplementation(async (_method: string, path: string) => {
      if (path === '/farms/f1') return farm;
      if (path === '/animal-types') return { animalTypes: [] };
      if (path === '/farms/f1/animals/a1')
        return {
          animal: animal('a1', 'CALF-1', { sire: { id: 'a2', animalCode: 'BULL-1' } }),
        };
      if (path === '/farms/f1/animals/a2') {
        await sireHeld;
        return { animal: animal('a2', 'BULL-1', { sex: 'male' }) };
      }
      throw new Error(`unexpected ${path}`);
    });
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/farms/f1/animals/a1']}>
        <RoutesUnder base="/farms/*">
          <FarmsApp />
        </RoutesUnder>
      </MemoryRouter>,
    );
    expect(await screen.findByRole('heading', { name: /CALF-1/ })).toBeTruthy();
    // A draft on the child's page.
    await user.type(screen.getByLabelText(/File URL/), 'https://example.com/calf.jpg');

    await user.click(screen.getByRole('link', { name: 'BULL-1' }));
    expect(await screen.findByText('Loading animal…')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: /CALF-1/ })).toBeNull();

    releaseSire();
    expect(await screen.findByRole('heading', { name: /BULL-1/ })).toBeTruthy();
    expect((screen.getByLabelText(/File URL/) as HTMLInputElement).value).toBe('');
  });
});

describe('L-17: hand-written tables scroll inside their own box on narrow screens', () => {
  it('TableScroll is the same focusable, named scroll region as Table', () => {
    render(
      <TableScroll label="Order totals">
        <table className="ds-table">
          <tbody>
            <tr>
              <td>1</td>
            </tr>
          </tbody>
        </table>
      </TableScroll>,
    );
    const region = screen.getByRole('region', { name: 'Order totals (scrollable)' });
    expect(region.className).toBe('ds-table-wrap');
    expect(region.tabIndex).toBe(0);
    expect(region.querySelector('table.ds-table')).toBeTruthy();
  });

  it('every <table className="ds-table"> in the pages sits in a TableScroll', () => {
    const files = import.meta.glob('../src/pages/**/*.tsx', {
      query: '?raw',
      import: 'default',
      eager: true,
    }) as Record<string, string>;
    // Owned by other open changes (finance/wallet and community pages): wrapped there.
    const pending = ['market/WalletPage.tsx', '/community/'];
    const bare: string[] = [];
    for (const [file, source] of Object.entries(files)) {
      if (pending.some((p) => file.includes(p))) continue;
      const lines = source.split('\n');
      lines.forEach((line, i) => {
        if (line.includes('<table className="ds-table"') && !lines[i - 1]?.includes('<TableScroll'))
          bare.push(`${file}:${i + 1}`);
      });
    }
    expect(Object.keys(files).length).toBeGreaterThan(50);
    expect(bare).toEqual([]);
  });
});
