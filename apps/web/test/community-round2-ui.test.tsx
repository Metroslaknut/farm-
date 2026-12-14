import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const request = vi.hoisted(() => vi.fn());
vi.mock('../src/api', () => ({ api: { request } }));

import CommunityApp from '../src/pages/community/CommunityApp';
import FeedPage from '../src/pages/community/FeedPage';
import InboxApp from '../src/pages/inbox/InboxApp';
import { setLocale } from '../src/i18n';
import { renderAs } from './helpers';

/** Community fix prompt round 2 (2026-12-11), tasks 1, 2 and 4. */
const live = (n: number) => ({
  id: String(n).padStart(24, '0'),
  title: `Live ${n}`,
  state: 'live',
  host: { id: String(90 + n).padStart(24, '0'), displayName: `Host ${n}` },
});

beforeEach(() => {
  request.mockReset();
  // `cart` and `categories`: the site header's own calls (in the layout tests).
  request.mockResolvedValue({ items: [], cart: { itemCount: 0 }, categories: [] });
});
afterEach(() => {
  cleanup();
  setLocale('en');
});

describe('shortcut row: live button and short labels', () => {
  it('short labels, full names for screen readers, and a "Go live" button at the end of the row', () => {
    renderAs(<FeedPage />, { route: '/community' });
    const menu = screen.getByRole('navigation', { name: 'Community menu' });
    const profile = within(menu).getByRole('link', { name: 'My profile' });
    expect(profile.textContent?.trim()).toBe('🙂 Profile');
    const saved = within(menu).getByRole('link', { name: 'Saved posts' });
    expect(saved.textContent?.trim()).toBe('🔖 Saved');
    const goLive = within(menu).getByRole('button', { name: 'Go live' });
    expect(goLive.textContent?.trim()).toBe('🔴 Live');
    // The row scrolls sideways on phones (HorizontalScroller): "Go live" is the last item of the row.
    expect(goLive.parentElement!.lastElementChild).toBe(goLive);
  });

  it('in Thai: โปรไฟล์ / บันทึก / ไลฟ์สด, with the full names kept as labels', () => {
    setLocale('th');
    renderAs(<FeedPage />, { route: '/community' });
    const menu = screen.getByRole('navigation', { name: 'เมนูชุมชน' });
    expect(within(menu).getByRole('link', { name: 'โปรไฟล์ของฉัน' }).textContent?.trim()).toBe(
      '🙂 โปรไฟล์',
    );
    expect(within(menu).getByRole('link', { name: 'โพสต์ที่บันทึก' }).textContent?.trim()).toBe(
      '🔖 บันทึก',
    );
    expect(within(menu).getByRole('button', { name: 'เริ่มไลฟ์สด' }).textContent?.trim()).toBe(
      '🔴 ไลฟ์สด',
    );
  });

  it('opens the same start-a-live popup as the composer', async () => {
    const user = userEvent.setup();
    renderAs(<FeedPage />, { route: '/community' });
    const menu = screen.getByRole('navigation', { name: 'Community menu' });
    await user.click(within(menu).getByRole('button', { name: 'Go live' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.classList.contains('ds-modal--sheet')).toBe(true);
  });

  it('shows how many lives are on now', async () => {
    request.mockImplementation(async (_m: string, path: string) =>
      path === '/live' ? { items: [live(1), live(2)] } : { items: [], cart: { itemCount: 0 } },
    );
    renderAs(<FeedPage />, { route: '/community' });
    const button = await screen.findByRole('button', { name: 'Go live · 2 live now' });
    expect(button.textContent).toContain('2');
  });

  it('a guest gets the sign-in popup, not the camera', async () => {
    const user = userEvent.setup();
    renderAs(<FeedPage />, { route: '/community', status: 'anonymous' });
    // Guests have no profile / saved shortcuts, but they do see "Go live".
    const menu = screen.getByRole('navigation', { name: 'Community menu' });
    expect(within(menu).queryByRole('link', { name: 'My profile' })).toBeNull();
    await user.click(within(menu).getByRole('button', { name: 'Go live' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByText(/camera/i)).toBeNull();
    expect(within(dialog).getAllByRole('link').length).toBeGreaterThan(0);
  });
});

describe('no site footer in the community and the chat', () => {
  it('/community has no footer; Help and © are small links under the chat panel', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      // A wide desktop: the public footer would show here (it is desktop-only), so its absence is meaningful.
      matches: query.includes('1200px') || query.includes('768px'),
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
    }));
    try {
      renderAs(
        <Routes>
          <Route path="/community/*" element={<CommunityApp />} />
        </Routes>,
        { route: '/community' },
      );
      await screen.findByRole('navigation', { name: 'Community menu' });
      expect(document.querySelector('footer.site-footer')).toBeNull();
      const right = document.querySelector('.community-feed__right') as HTMLElement;
      const legal = within(right).getByRole('navigation', { name: 'Community' });
      expect(within(legal).getByRole('link', { name: 'Help' }).getAttribute('href')).toBe('/help');
      expect(legal.textContent).toContain('FARM+');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('/notifications keeps the public footer on desktop (phones have no footer)', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(min-width: 768px)',
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    try {
      renderAs(<InboxApp area="notifications" />, { route: '/notifications' });
      await waitFor(() => expect(document.querySelector('footer.site-footer')).not.toBeNull());
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('the header publishes its height as --site-header-h (the chat panel fills the rest)', async () => {
    renderAs(
      <Routes>
        <Route path="/community/*" element={<CommunityApp />} />
      </Routes>,
      { route: '/community' },
    );
    await screen.findByRole('navigation', { name: 'Community menu' });
    expect(document.documentElement.style.getPropertyValue('--site-header-h')).toMatch(/^\d+px$/);
  });
});
