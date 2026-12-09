import { cleanup, screen, within } from '@testing-library/react';
import { Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const request = vi.hoisted(() => vi.fn());
vi.mock('../src/api', () => ({ api: { request } }));

import { SiteFooter } from '../src/components/layout/SiteFooter';
import { SiteHeader } from '../src/components/layout/SiteHeader';
import LiveApp from '../src/pages/live/LiveApp';
import VideosApp from '../src/pages/videos/VideosApp';
import { renderAs } from './helpers';

/** Fix prompt 2026-12-02, task 3: no "Videos" / "Live" menus; their pages still work from the community. */
function Where() {
  const { pathname } = useLocation();
  return <output data-testid="where">{pathname}</output>;
}

beforeEach(() => {
  request.mockReset();
  request.mockResolvedValue({ items: [], categories: [] });
});
afterEach(cleanup);

describe('no Videos or Live menus', () => {
  it('the header, its phone tabs and the footer link to neither', () => {
    renderAs(
      <>
        <SiteHeader />
        <SiteFooter />
      </>,
      { route: '/' },
    );
    const hrefs = screen.getAllByRole('link').map((a) => a.getAttribute('href'));
    expect(hrefs).not.toContain('/videos');
    expect(hrefs).not.toContain('/live');
    const main = screen.getByRole('navigation', { name: 'Main menu' });
    expect(within(main).queryByRole('link', { name: /^Videos$|^Live$/ })).toBeNull();
  });

  it('/videos and /live (the old list pages) go to the community; a stream or video page still opens', () => {
    const app = (route: string) =>
      renderAs(
        <>
          <Routes>
            <Route path="/videos/*" element={<VideosApp />} />
            <Route path="/live/*" element={<LiveApp />} />
            <Route path="/community" element={<p>community</p>} />
          </Routes>
          <Where />
        </>,
        { route },
      );
    for (const route of ['/videos', '/live']) {
      app(route);
      expect(screen.getByTestId('where').textContent, route).toBe('/community');
      cleanup();
      // Signed out as well (found on staging: they used to land on the sign-in page).
      renderAs(
        <>
          <Routes>
            <Route path="/videos/*" element={<VideosApp />} />
            <Route path="/live/*" element={<LiveApp />} />
            <Route path="/community" element={<p>community</p>} />
          </Routes>
          <Where />
        </>,
        { route, status: 'anonymous' },
      );
      expect(screen.getByTestId('where').textContent, `${route} signed out`).toBe('/community');
      cleanup();
    }
    for (const route of ['/live/abc', '/videos/watch/v1', '/videos/upload', '/live/host']) {
      app(route);
      expect(screen.getByTestId('where').textContent, route).toBe(route);
      cleanup();
    }
  });
});
