import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PostDTO } from '@farmplus/shared-types';

const request = vi.hoisted(() => vi.fn());
vi.mock('../src/api', () => ({ api: { request } }));

import { CommunityTabs } from '../src/components/layout/CommunityTabs';
import { CommunityComposer } from '../src/pages/community/CommunityComposer';
import CommunityApp from '../src/pages/community/CommunityApp';
import FeedPage from '../src/pages/community/FeedPage';
import { PostCard } from '../src/pages/community/PostCard';
import { ReportDialog } from '../src/pages/community/ReportDialog';
import { relativeTime } from '../src/pages/community/localize';
import { setLocale } from '../src/i18n';
import { tourById } from '../src/tours/registry';
import { renderAs } from './helpers';

const ID = (n: number) => String(n).padStart(24, '0');
const post = (over: Partial<PostDTO> = {}): PostDTO => ({
  id: ID(1),
  author: { id: ID(9), displayName: 'Somchai' },
  body: 'Calf born today',
  media: [],
  visibility: 'public',
  status: 'published',
  reactionCount: 2,
  commentCount: 3,
  shareCount: 4,
  createdAt: '2026-03-01T00:00:00Z',
  viewer: { reacted: false, isAuthor: false, followsAuthor: false },
  ...over,
});

beforeEach(() => {
  request.mockReset();
  request.mockResolvedValue({ items: [] });
});
afterEach(() => {
  cleanup();
  setLocale('en');
});

function Where() {
  const { pathname, search } = useLocation();
  return <output data-testid="where">{pathname + search}</output>;
}

describe('community popups', () => {
  it('the post popup is a full-screen sheet on phones, with one counter and one Post button', async () => {
    const user = userEvent.setup();
    renderAs(<CommunityComposer onSubmit={async () => undefined} />);
    await user.click(screen.getByRole('button', { name: 'Open post composer' }));
    const dialog = screen.getByRole('dialog');
    expect(dialog.classList.contains('ds-modal--sheet')).toBe(true);
    // The "0/2000" counter used to show twice (a hint plus the field's own counter).
    expect(within(dialog).getAllByText('0/2000')).toHaveLength(1);
    await user.type(within(dialog).getByLabelText('Share with the community'), 'Hello');
    expect(within(dialog).getAllByText('5/2000')).toHaveLength(1);
    expect(within(dialog).getAllByRole('button', { name: 'Post' })).toHaveLength(1);
    // Header: close · title (the main button is placed there by CSS on phones).
    expect(within(dialog).getByRole('button', { name: 'Close dialog' })).toBeTruthy();
    expect(within(dialog).getByRole('heading', { name: 'Create a post' })).toBeTruthy();
  });

  it('the live popup and the report popup are sheets too', async () => {
    const user = userEvent.setup();
    renderAs(<CommunityComposer onSubmit={async () => undefined} />);
    await user.click(screen.getByRole('button', { name: /Go live/ }));
    expect(screen.getByRole('dialog').classList.contains('ds-modal--sheet')).toBe(true);
    cleanup();
    renderAs(
      <ReportDialog
        target={{ type: 'post', id: ID(1) }}
        onClose={() => undefined}
        onReported={() => undefined}
      />,
    );
    expect(screen.getByRole('dialog').classList.contains('ds-modal--sheet')).toBe(true);
  });

  it('the three quick buttons have the same shape (photo · video · live)', () => {
    renderAs(<CommunityComposer onSubmit={async () => undefined} />);
    const row = document.querySelector('.community-composer-launcher__actions')!;
    const buttons = within(row as HTMLElement).getAllByRole('button');
    expect(buttons.map((b) => b.textContent?.replace(/\s+/g, ' ').trim())).toEqual([
      '🖼 Photo',
      '🎬 Video',
      '🔴 Go live',
    ]);
    for (const b of buttons) expect(b.tagName).toBe('BUTTON');
  });
});

describe('post card (Facebook-like)', () => {
  it('header with avatar, time and who can see it; a counts bar; three action buttons', () => {
    renderAs(<PostCard post={post()} onChange={() => undefined} onRemoved={() => undefined} />);
    const article = screen.getByRole('article');
    expect(article.querySelector('.community-post__avatar')?.textContent).toBe('S');
    expect(within(article).getByRole('img', { name: 'Public' })).toBeTruthy();
    expect(article.querySelector('time')?.getAttribute('datetime')).toBe('2026-03-01T00:00:00Z');
    const counts = article.querySelector('.community-post__counts') as HTMLElement;
    expect(counts.textContent).toContain('2');
    expect(within(counts).getByText('3 comments')).toBeTruthy();
    expect(within(counts).getByText('4 shares')).toBeTruthy();
    const actions = article.querySelector('.community-post__actions') as HTMLElement;
    expect(within(actions).getByRole('button', { name: 'Like · 2' })).toBeTruthy();
    expect(
      within(actions)
        .getByRole('link', { name: /Comment/ })
        .getAttribute('href'),
    ).toBe(`/community/posts/${ID(1)}`);
    expect(within(actions).getByRole('button', { name: /Share/ })).toBeTruthy();
    expect(within(article).getByRole('button', { name: 'Post actions' })).toBeTruthy();
  });

  it('a live post says it is live, then that it ended', () => {
    renderAs(
      <PostCard
        post={post({ kind: 'live', liveState: 'live', liveSessionId: ID(5) })}
        onChange={() => undefined}
        onRemoved={() => undefined}
      />,
    );
    const live = screen.getByRole('link', { name: /Live now/ });
    expect(live.classList.contains('community-post__live--on')).toBe(true);
    cleanup();
    renderAs(
      <PostCard
        post={post({ kind: 'live', liveState: 'ended', liveSessionId: ID(5) })}
        onChange={() => undefined}
        onRemoved={() => undefined}
      />,
    );
    expect(screen.getByRole('link', { name: /Live ended/ })).toBeTruthy();
  });

  it('long text is clamped to 5 lines (class), and the detail page shows it all', () => {
    renderAs(<PostCard post={post()} onChange={() => undefined} onRemoved={() => undefined} />);
    expect(document.querySelector('.community-post__text--clamped')).toBeTruthy();
    cleanup();
    renderAs(
      <PostCard post={post()} detail onChange={() => undefined} onRemoved={() => undefined} />,
    );
    expect(document.querySelector('.community-post__text--clamped')).toBeNull();
  });
});

describe('feed-style times', () => {
  const now = Date.parse('2026-12-01T12:00:00Z');
  it('relative in the last week, then the date (Thai and English)', () => {
    expect(relativeTime('2026-12-01T11:55:00Z', 'en-GB', now)).toMatch(/5 min/);
    expect(relativeTime('2026-12-01T11:59:40Z', 'en-GB', now)).toMatch(/now/);
    expect(relativeTime('2026-12-01T09:00:00Z', 'th-TH', now)).toMatch(/3 ชม/);
    expect(relativeTime('2026-11-20T09:00:00Z', 'en-GB', now)).toMatch(/2026/);
    expect(relativeTime('nope', 'en-GB', now)).toBe('—');
  });
});

describe('feed page', () => {
  it('loading shows placeholder cards; an empty feed offers to write the first post', async () => {
    let resolve: (v: unknown) => void = () => undefined;
    request.mockImplementation((_m: string, path: string) =>
      path === '/posts' ? new Promise((r) => (resolve = r)) : Promise.resolve({ items: [] }),
    );
    const user = userEvent.setup();
    renderAs(<FeedPage />);
    expect(screen.getByRole('status', { name: 'Loading posts' })).toBeTruthy();
    resolve({ items: [] });
    const write = await screen.findByRole('button', { name: 'Write the first post' });
    await user.click(write);
    expect(screen.getByRole('dialog').classList.contains('ds-modal--sheet')).toBe(true);
  });

  it('side menu (feed, groups, my profile, saved posts) and people to follow from the feed', async () => {
    request.mockImplementation((_m: string, path: string) =>
      Promise.resolve(
        path === '/posts'
          ? {
              items: [
                post(),
                post({ id: ID(2), author: { id: ID(8), displayName: 'Malee' } }),
                post({ id: ID(3), author: { id: 'u1', displayName: 'Tester' } }),
              ],
            }
          : { items: [] },
      ),
    );
    renderAs(<FeedPage />, { route: '/community' });
    const menu = screen.getByRole('navigation', { name: 'Community menu' });
    expect(
      within(menu)
        .getAllByRole('link')
        .map((a) => a.textContent?.trim()),
    ).toEqual(['📰 Feed', '👥 Groups', '🙂 My profile', '🔖 Saved posts']);
    expect(within(menu).getByRole('link', { name: /Feed/ }).getAttribute('aria-current')).toBe(
      'page',
    );
    const people = await screen.findByRole('region', { name: 'People to follow' });
    // Authors in the feed, without me (the signed-in tester is u1).
    expect(
      within(people)
        .getAllByRole('link')
        .map((a) => a.getAttribute('aria-label')),
    ).toEqual(['View Somchai’s profile', 'View Malee’s profile']);
  });

  it('every step of the community tour points at something the feed shows (not inside the popup)', async () => {
    renderAs(<FeedPage />, { route: '/community' });
    await screen.findByRole('button', { name: 'Write the first post' });
    for (const step of tourById('community')!.steps)
      expect(document.querySelector(`[data-tour="${step.anchor}"]`), step.anchor).not.toBeNull();
  });

  it('no visible "Community" heading; no left column: search and shortcuts are one row above the stories', async () => {
    renderAs(<FeedPage />, { route: '/community' });
    const h1 = screen.getByRole('heading', { level: 1, name: 'Community' });
    expect(h1.classList.contains('ds-sr-only')).toBe(true);
    expect(document.title).toBe('Community · FARM+');
    expect(document.querySelector('.community-feed__left')).toBeNull();
    const main = document.querySelector('.community-feed__main') as HTMLElement;
    const top = main.querySelector('.community-feed__top') as HTMLElement;
    expect(within(top).getByRole('search')).toBeTruthy();
    expect(within(top).getByRole('searchbox', { name: 'Search posts or #hashtags' })).toBeTruthy();
    // Enter searches: no separate "Search" button.
    expect(within(top).queryByRole('button', { name: 'Search' })).toBeNull();
    expect(
      within(top)
        .getAllByRole('link')
        .map((a) => a.textContent?.trim()),
    ).toEqual(['📰 Feed', '👥 Groups', '🙂 My profile', '🔖 Saved posts']);
    expect(within(top).getByRole('link', { name: /Feed/ }).getAttribute('aria-current')).toBe(
      'page',
    );
    // The row comes before the stories.
    const stories = main.querySelector('.community-stories, [aria-label="Stories"]');
    if (stories)
      expect(top.compareDocumentPosition(stories) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('the community page uses the same container as the home page (site container, not the reading width)', async () => {
    renderAs(
      <Routes>
        <Route path="/community/*" element={<CommunityApp />} />
      </Routes>,
      { route: '/community' },
    );
    const container = document.querySelector('main#main > .site-container') as HTMLElement;
    expect(container).toBeTruthy();
    expect(container.querySelector('.community-feed')).toBeTruthy();
    expect(document.querySelector('main#main .ds-container')).toBeNull();
  });

  it('"Saved posts" opens the feed on the saved scope, from the address', async () => {
    renderAs(<FeedPage />, { route: '/community?scope=saved' });
    await screen.findByRole('navigation', { name: 'Community menu' });
    expect(request).toHaveBeenCalledWith(
      'GET',
      '/posts',
      expect.objectContaining({ query: expect.objectContaining({ scope: 'saved' }) }),
    );
    expect(screen.getByRole('link', { name: /Saved posts/ }).getAttribute('aria-current')).toBe(
      'page',
    );
  });

  it('in Thai, the new parts are Thai', async () => {
    setLocale('th');
    renderAs(<FeedPage />);
    const menu = screen.getByRole('navigation', { name: 'เมนูชุมชน' });
    expect(within(menu).getByRole('link', { name: /กลุ่ม/ })).toBeTruthy();
    expect(await screen.findByRole('button', { name: 'เขียนโพสต์แรก' })).toBeTruthy();
    const row = document.querySelector('.community-composer-launcher__actions') as HTMLElement;
    expect(row.textContent).not.toMatch(/[A-Za-z]/);
  });
});

describe('community bar (phones)', () => {
  it('title · search · messages; search goes to the feed with the words or the hashtag', async () => {
    const user = userEvent.setup();
    renderAs(
      <>
        <CommunityTabs />
        <Where />
      </>,
      { route: '/videos' },
    );
    expect(screen.getByRole('link', { name: 'Community' }).getAttribute('href')).toBe('/community');
    expect(screen.getByRole('link', { name: 'Messages' }).getAttribute('href')).toBe('/messages');
    await user.click(screen.getByRole('button', { name: 'Search' }));
    await user.type(screen.getByRole('searchbox', { name: 'Search' }), 'buffalo{Enter}');
    expect(screen.getByTestId('where').textContent).toBe('/community?q=buffalo');
    await user.click(screen.getByRole('button', { name: 'Search' }));
    await user.type(screen.getByRole('searchbox', { name: 'Search' }), '#Rice{Enter}');
    expect(screen.getByTestId('where').textContent).toBe('/community?hashtag=rice');
  });

  it('is not shown while watching a live stream (full screen), but is on the live list and host pages', () => {
    for (const [route, shown] of [
      ['/live/abc123', false],
      ['/live', true],
      ['/live/host', true],
    ] as const) {
      renderAs(
        <Routes>
          <Route path="*" element={<CommunityTabs />} />
        </Routes>,
        { route },
      );
      expect(Boolean(document.querySelector('.site-community-chrome')), route).toBe(shown);
      cleanup();
    }
  });
});
