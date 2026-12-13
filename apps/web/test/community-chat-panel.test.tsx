import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const request = vi.hoisted(() => vi.fn());
const inbox = vi.hoisted(() => ({
  counts: { notifications: 0, messages: 3, byCategory: {} },
  client: null,
  state: 'offline' as const,
  refresh: vi.fn(),
}));
vi.mock('../src/api', () => ({ api: { request } }));
vi.mock('../src/lib/inbox', () => ({ useInbox: () => inbox }));

import { ChatPanel } from '../src/pages/community/ChatPanel';
import FeedPage from '../src/pages/community/FeedPage';
import { setLocale } from '../src/i18n';
import { renderAs } from './helpers';

/** Community chat panel (fix prompt 2026-12-11, task 1). */
const ID = (n: number) => String(n).padStart(24, '0');
const conv = (n: number, over: object = {}) => ({
  id: ID(n),
  kind: 'direct',
  farmId: '',
  farmName: '',
  counterpartId: ID(50 + n),
  myRole: 'buyer',
  counterpartName: `Friend ${n}`,
  subject: null,
  lastMessage: { preview: `hello ${n}`, at: '2026-12-11T03:00:00.000Z', side: 'seller' },
  unread: 0,
  blocked: null,
  createdAt: '2026-12-10T03:00:00.000Z',
  ...over,
});

beforeEach(() => {
  request.mockReset();
  inbox.refresh.mockReset();
  inbox.counts.messages = 3;
  request.mockImplementation(async (m: string, path: string) => {
    if (m === 'GET' && path === '/conversations')
      return { items: [conv(1, { unread: 3 }), conv(2)] };
    if (m === 'GET' && path === '/users/me/friends')
      return { items: [{ id: ID(70), displayName: 'Malee', avatarUrl: null }] };
    if (m === 'POST' && path === '/conversations/direct')
      return { conversation: conv(9, { counterpartName: 'Malee', lastMessage: null }) };
    const match = /^\/conversations\/(\w+)(\/messages|\/read)?$/.exec(path);
    if (match?.[2] === '/messages') return { items: [], hasMore: false };
    if (match?.[2] === '/read') return { updated: 3 };
    if (match) return { conversation: conv(Number(match[1]) % 100) };
    return { items: [] };
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  setLocale('en');
});

describe('chat panel', () => {
  it('signed out: an invitation to sign in instead of the lists', () => {
    renderAs(<ChatPanel />, { status: 'anonymous' });
    expect(screen.getByRole('link', { name: 'Sign in' }).getAttribute('href')).toBe(
      '/farms/sign-in',
    );
    expect(request).not.toHaveBeenCalled();
  });

  it('Chats: the unread badge (same number as the header), unread rows marked, newest first', async () => {
    renderAs(<ChatPanel />);
    const chats = screen.getByRole('tab', { name: /Chats/ });
    expect(within(chats).getByLabelText('3 unread messages').textContent).toBe('3');
    const list = await screen.findByRole('list', { name: 'Chats' });
    const rows = within(list).getAllByRole('button');
    expect(rows.map((r) => r.querySelector('.chat-panel__name')?.textContent)).toEqual([
      'Friend 1',
      'Friend 2',
    ]);
    expect(rows[0]!.getAttribute('data-unread')).toBe('true');
    expect(rows[1]!.getAttribute('data-unread')).toBe('false');
    expect(within(rows[0]!).getByText('hello 1')).toBeTruthy();
  });

  it('opening a conversation marks it read and refreshes the counters at once', async () => {
    renderAs(<ChatPanel />);
    await userEvent.click(await screen.findByRole('button', { name: /Friend 1/ }));
    expect(await screen.findByRole('log')).toBeTruthy();
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith('POST', `/conversations/${ID(1)}/read`, { body: {} }),
    );
    await waitFor(() => expect(inbox.refresh).toHaveBeenCalled());
    // Enter sends; the box is there.
    expect(screen.getByRole('textbox', { name: 'Write a message' })).toBeTruthy();
  });

  it('"see all" opens the full chat page on the conversation open in the panel', async () => {
    renderAs(<ChatPanel />);
    const all = await screen.findByRole('link', { name: /all/i });
    expect(all.getAttribute('href')).toBe('/farms/messages');
    await userEvent.click(await screen.findByRole('button', { name: /Friend 1/ }));
    await screen.findByRole('log');
    expect(all.getAttribute('href')).toBe(`/farms/messages/${ID(1)}`);
  });

  it('Friends: 💬 opens (or starts) the chat with that person', async () => {
    renderAs(<ChatPanel />);
    await userEvent.click(screen.getByRole('tab', { name: 'Friends' }));
    const list = await screen.findByRole('list', { name: 'Friends' });
    expect(within(list).getByRole('link', { name: /Malee/ }).getAttribute('href')).toBe(
      `/community/users/${ID(70)}`,
    );
    await userEvent.click(within(list).getByRole('button', { name: 'Chat with Malee' }));
    expect(request).toHaveBeenCalledWith('POST', '/conversations/direct', {
      body: { userId: ID(70) },
    });
    expect(await screen.findByRole('log')).toBeTruthy();
  });

  it('is in the feed’s right column at 1200px and up only', async () => {
    const width = (wide: boolean) =>
      vi.stubGlobal('matchMedia', (query: string) => ({
        matches: wide && query === '(min-width: 1200px)',
        media: query,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      }));
    width(true);
    renderAs(<FeedPage />, { route: '/community' });
    expect(await screen.findByRole('region', { name: 'Chat' })).toBeTruthy();
    expect(document.querySelector('.community-feed__right .chat-panel')).not.toBeNull();
    cleanup();
    width(false);
    renderAs(<FeedPage />, { route: '/community' });
    expect(document.querySelector('.chat-panel')).toBeNull();
  });
});
