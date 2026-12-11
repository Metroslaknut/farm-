import { cleanup, screen, within } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const request = vi.hoisted(() => vi.fn());
vi.mock('../src/api', () => ({ api: { request } }));

import { App } from '../src/App';
import { CommunityTabs } from '../src/components/layout/CommunityTabs';
import { SiteHeader, inCommunity } from '../src/components/layout/SiteHeader';
import { setLocale } from '../src/i18n';
import { renderAs } from './helpers';

const post = {
  id: 'post1',
  author: { id: 'u2', displayName: 'Somchai' },
  body: 'Our buffalo calves are growing well this month',
  media: [],
  createdAt: '2026-11-29T03:00:00.000Z',
};

/** A phone: every `(min-width: …)` query is false. */
function phoneWidth() {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
}

beforeEach(() => {
  request.mockReset();
  request.mockImplementation((_method: string, path: string) => {
    if (path === '/posts' || path === '/posts/public')
      return Promise.resolve({ items: [post, { ...post, id: 'post2' }, { ...post, id: 'post3' }] });
    if (path === '/shop/cart') return Promise.resolve({ cart: { itemCount: 0, groups: [] } });
    if (path === '/shop/categories') return Promise.resolve({ categories: [] });
    return Promise.resolve({ items: [] });
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  setLocale('en');
});

describe('home page on a phone', () => {
  it('is the web home page (no post composer) with a community card showing two posts', async () => {
    phoneWidth();
    renderAs(
      <Routes>
        <Route path="/" element={<App />} />
      </Routes>,
      { status: 'anonymous', route: '/' },
    );
    // The same storefront content as on a desktop…
    expect(screen.getByRole('heading', { level: 1 })).toBeTruthy();
    const cats = screen.getByRole('heading', { name: 'Browse by category' });
    // Categories come first on a phone (before the slider), so they are on the first screen.
    expect(
      cats.compareDocumentPosition(screen.getByRole('heading', { level: 1 })) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    // …and no community composer or full feed.
    expect(document.querySelector('.community-composer')).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();

    const card = screen.getByRole('region', { name: 'FARM+ community' });
    expect(await within(card).findAllByText(/buffalo calves/)).toHaveLength(2);
    expect(
      within(card)
        .getByRole('link', { name: /Go to the community/ })
        .getAttribute('href'),
    ).toBe('/community');
    // Signed out, the public feed is read.
    expect(request).toHaveBeenCalledWith('GET', '/posts/public', expect.anything());
  });

  it('a desktop does not get the phone community card', () => {
    renderAs(
      <Routes>
        <Route path="/" element={<App />} />
      </Routes>,
      { status: 'anonymous', route: '/' },
    );
    expect(screen.queryByRole('region', { name: 'FARM+ community' })).toBeNull();
    // Desktop order unchanged: the slider first, then the categories.
    expect(
      screen
        .getByRole('heading', { level: 1 })
        .compareDocumentPosition(screen.getByRole('heading', { name: 'Browse by category' })) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });
});

describe('phone bottom bar', () => {
  function bottomBar() {
    const bar = document.querySelector('.site-mobile-tabs');
    if (!(bar instanceof HTMLElement)) throw new Error('no bottom bar');
    return within(bar);
  }

  it('has Home · Market · Community · Notifications · Menu, with Community in the middle', () => {
    phoneWidth();
    renderAs(<SiteHeader />, { route: '/' });
    const names = Array.from(
      document.querySelectorAll('.site-mobile-tabs > a, .site-mobile-tabs > button'),
    ).map((el) => el.getAttribute('aria-label'));
    expect(names).toEqual(['Home', 'Livestock market', 'Community', 'Notifications', 'Menu']);
    expect(bottomBar().getByRole('link', { name: 'Community' }).getAttribute('href')).toBe(
      '/community',
    );
    expect(bottomBar().queryByRole('link', { name: 'Videos' })).toBeNull();
  });

  it('a visitor gets Shop instead of Notifications (the tab only led to sign-in)', () => {
    phoneWidth();
    renderAs(<SiteHeader />, { status: 'anonymous', route: '/' });
    const names = Array.from(
      document.querySelectorAll('.site-mobile-tabs > a, .site-mobile-tabs > button'),
    ).map((el) => el.getAttribute('aria-label'));
    expect(names).toEqual(['Home', 'Livestock market', 'Community', 'Shop', 'Menu']);
    expect(bottomBar().getByRole('link', { name: 'Shop' }).getAttribute('href')).toBe('/shop');
  });

  it.each(['/community', '/community/groups', '/videos', '/videos/watch/v1', '/live/abc'])(
    'highlights Community on %s',
    (route) => {
      phoneWidth();
      renderAs(<SiteHeader />, { route });
      expect(
        bottomBar().getByRole('link', { name: 'Community' }).getAttribute('aria-current'),
      ).toBe('page');
      expect(
        bottomBar().getByRole('link', { name: 'Home' }).getAttribute('aria-current'),
      ).toBeNull();
    },
  );

  it('does not highlight Community elsewhere', () => {
    phoneWidth();
    renderAs(<SiteHeader />, { route: '/market' });
    expect(
      bottomBar().getByRole('link', { name: 'Community' }).getAttribute('aria-current'),
    ).toBeNull();
    expect(inCommunity('/communityx')).toBe(false);
    expect(inCommunity('/livestock')).toBe(false);
  });

  it('is in Thai in Thai mode', () => {
    setLocale('th');
    phoneWidth();
    renderAs(<SiteHeader />, { route: '/' });
    expect(bottomBar().getByRole('link', { name: 'ชุมชน' })).toBeTruthy();
    expect(bottomBar().getByRole('link', { name: 'ตลาดสัตว์' })).toBeTruthy();
  });
});

describe('community section tabs', () => {
  it.each([
    ['/community', 'Feed'],
    ['/community/posts/p1', 'Feed'],
    ['/community/groups/g1', 'Groups'],
    // Videos and live have no menu of their own any more: they are part of the feed.
    ['/videos/upload', 'Feed'],
    ['/live/host', 'Feed'],
  ])('on %s the %s tab is current', (route, current) => {
    renderAs(<CommunityTabs />, { route });
    const nav = screen.getByRole('navigation', { name: 'Community sections' });
    const links = within(nav).getAllByRole('link');
    expect(links.map((a) => a.textContent)).toEqual(['Feed', 'Groups']);
    expect(
      links.filter((a) => a.getAttribute('aria-current') === 'page').map((a) => a.textContent),
    ).toEqual([current]);
  });

  it('is in Thai in Thai mode', () => {
    setLocale('th');
    renderAs(<CommunityTabs />, { route: '/videos' });
    const nav = screen.getByRole('navigation', { name: 'ส่วนต่าง ๆ ของชุมชน' });
    expect(
      within(nav)
        .getAllByRole('link')
        .map((a) => a.textContent),
    ).toEqual(['ฟีด', 'กลุ่ม']);
  });
});
