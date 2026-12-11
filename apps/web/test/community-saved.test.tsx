import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PostDTO } from '@farmplus/shared-types';

const request = vi.hoisted(() => vi.fn());
vi.mock('../src/api', () => ({ api: { request } }));

import FeedPage from '../src/pages/community/FeedPage';
import { PostCard } from '../src/pages/community/PostCard';
import { setLocale } from '../src/i18n';
import { renderAs } from './helpers';

/** Saved posts (community fix prompt round 2, task 5). */
const ID = (n: number) => String(n).padStart(24, '0');
const post = (over: Partial<PostDTO> = {}): PostDTO => ({
  id: ID(1),
  author: { id: ID(9), displayName: 'Somchai' },
  body: 'Calf born today',
  media: [],
  visibility: 'public',
  status: 'published',
  reactionCount: 0,
  commentCount: 0,
  shareCount: 0,
  createdAt: '2026-03-01T00:00:00Z',
  viewer: { reacted: false, isAuthor: false, followsAuthor: false, saved: false },
  ...over,
});

beforeEach(() => {
  request.mockReset();
  request.mockResolvedValue({ items: [] });
  sessionStorage.clear();
});
afterEach(() => {
  cleanup();
  setLocale('en');
});

const openMenu = async (user: ReturnType<typeof userEvent.setup>) =>
  user.click(screen.getByRole('button', { name: 'Post actions' }));

describe('save from the ⋯ menu', () => {
  it('is optimistic and says "Saved · View saved"', async () => {
    let resolve: (v: unknown) => void = () => undefined;
    request.mockImplementation(() => new Promise((r) => (resolve = r)));
    const onChange = vi.fn();
    const user = userEvent.setup();
    renderAs(<PostCard post={post()} onChange={onChange} onRemoved={vi.fn()} />);
    await openMenu(user);
    await user.click(screen.getByRole('menuitem', { name: '🔖 Save post' }));
    // Before the API answers: the card already shows the saved state and the notice.
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ viewer: expect.objectContaining({ saved: true }) }),
    );
    const notice = screen.getByRole('status');
    expect(notice.textContent).toContain('Saved');
    expect(within(notice).getByRole('link', { name: 'View saved' }).getAttribute('href')).toBe(
      '/community?scope=saved',
    );
    resolve({ saved: true });
    await waitFor(() => expect(request).toHaveBeenCalledWith('POST', `/posts/${ID(1)}/saved`));
  });

  it('a failure puts the card back and shows why', async () => {
    request.mockRejectedValue(new Error('Network down'));
    const onChange = vi.fn();
    const user = userEvent.setup();
    renderAs(<PostCard post={post()} onChange={onChange} onRemoved={vi.fn()} />);
    await openMenu(user);
    await user.click(screen.getByRole('menuitem', { name: '🔖 Save post' }));
    await waitFor(() =>
      expect(onChange).toHaveBeenLastCalledWith(
        expect.objectContaining({ viewer: expect.objectContaining({ saved: false }) }),
      ),
    );
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.getByRole('alert')).toBeTruthy();
  });

  it('your own posts can be saved too; a saved post offers "Unsave"', async () => {
    const user = userEvent.setup();
    renderAs(
      <PostCard
        post={post({
          viewer: { reacted: false, isAuthor: true, followsAuthor: false, saved: true },
        })}
        onChange={vi.fn()}
        onRemoved={vi.fn()}
      />,
    );
    await openMenu(user);
    expect(screen.getByRole('menuitem', { name: '🔖 Unsave' })).toBeTruthy();
  });

  it('in Thai: บันทึกโพสต์ / ยกเลิกการบันทึก', async () => {
    setLocale('th');
    const user = userEvent.setup();
    renderAs(<PostCard post={post()} onChange={vi.fn()} onRemoved={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: 'ตัวเลือกโพสต์' }));
    expect(screen.getByRole('menuitem', { name: '🔖 บันทึกโพสต์' })).toBeTruthy();
  });
});

describe('the saved page', () => {
  it('uses the same post cards; "Unsave" takes the post off the list', async () => {
    request.mockImplementation(async (method: string, path: string) =>
      method === 'GET' && path === '/posts'
        ? {
            items: [
              post({
                viewer: { reacted: false, isAuthor: false, followsAuthor: false, saved: true },
              }),
            ],
          }
        : { saved: false, items: [] },
    );
    const user = userEvent.setup();
    renderAs(<FeedPage />, { route: '/community?scope=saved' });
    const card = await screen.findByRole('article', { name: /Somchai/ });
    await user.click(within(card).getByRole('button', { name: 'Post actions' }));
    await user.click(screen.getByRole('menuitem', { name: '🔖 Unsave' }));
    await waitFor(() => expect(screen.queryByRole('article', { name: /Somchai/ })).toBeNull());
    expect(request).toHaveBeenCalledWith('DELETE', `/posts/${ID(1)}/saved`);
    // Nothing left: the saved-posts empty state, not "write the first post".
    expect(screen.getByRole('heading', { name: 'No saved posts yet' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Write the first post' })).toBeNull();
  });
});

describe('guests', () => {
  it('"Save post" asks to sign in, and the post is saved once they are back signed in', async () => {
    request.mockImplementation(async (method: string, path: string) =>
      method === 'GET' && path === '/posts/public' ? { items: [post()] } : { items: [] },
    );
    const user = userEvent.setup();
    renderAs(<FeedPage />, { route: '/community', status: 'anonymous' });
    const card = await screen.findByRole('article', { name: /Somchai/ });
    await user.click(within(card).getByRole('button', { name: 'Post actions' }));
    await user.click(screen.getByRole('menuitem', { name: '🔖 Save post' }));
    expect(await screen.findByRole('dialog')).toBeTruthy();
    expect(request).not.toHaveBeenCalledWith('POST', `/posts/${ID(1)}/saved`);
    cleanup();

    // Signed in again (the sign-in page brings them back to /community).
    request.mockImplementation(async (method: string, path: string) => {
      if (method === 'GET' && path === '/posts') return { items: [post()] };
      if (method === 'GET' && path === `/posts/${ID(1)}`)
        return {
          post: post({
            viewer: { reacted: false, isAuthor: false, followsAuthor: false, saved: true },
          }),
        };
      return { saved: true, items: [] };
    });
    renderAs(<FeedPage />, { route: '/community' });
    await waitFor(() => expect(request).toHaveBeenCalledWith('POST', `/posts/${ID(1)}/saved`));
    const viewSaved = await screen.findByRole('link', { name: 'View saved' });
    expect(viewSaved.closest('[role="status"]')?.textContent).toContain('Saved');
    // Once only.
    expect(sessionStorage.getItem('farmplus.pendingSave')).toBeNull();
  });
});
