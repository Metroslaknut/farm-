import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PostDTO, UserSearchResult } from '@farmplus/shared-types';

const request = vi.hoisted(() => vi.fn());
const inbox = vi.hoisted(() => ({
  counts: { notifications: 0, messages: 0, byCategory: {} },
  client: null,
  state: 'offline' as const,
  refresh: vi.fn(),
}));
vi.mock('../src/api', () => ({ api: { request } }));
vi.mock('../src/lib/inbox', () => ({ useInbox: () => inbox }));

import { ChatPanel } from '../src/pages/community/ChatPanel';
import { PostCard } from '../src/pages/community/PostCard';
import ProfilePage from '../src/pages/community/ProfilePage';
import { setLocale } from '../src/i18n';
import { renderAs } from './helpers';

/** Friends (mutual follows), find people, search chats and friends (community fix prompt round 2, task 7). */
const ID = (n: number) => String(n).padStart(24, '0');
const conv = (n: number, name: string, preview: string) => ({
  id: ID(n),
  kind: 'direct',
  farmId: '',
  farmName: '',
  counterpartId: ID(50 + n),
  myRole: 'buyer',
  counterpartName: name,
  subject: null,
  lastMessage: { preview, at: '2026-12-11T03:00:00.000Z', side: 'seller' },
  unread: 0,
  blocked: null,
  createdAt: '2026-12-10T03:00:00.000Z',
});
const person = (n: number, over: Partial<UserSearchResult> = {}): UserSearchResult => ({
  id: ID(n),
  displayName: `Somchai ${n}`,
  avatarUrl: null,
  farmName: null,
  province: null,
  relationship: 'none',
  ...over,
});

function Where() {
  const { pathname } = useLocation();
  return <output data-testid="where">{pathname}</output>;
}

let searchResults: UserSearchResult[] = [];
beforeEach(() => {
  request.mockReset();
  searchResults = [];
  request.mockImplementation(async (method: string, path: string) => {
    if (method === 'GET' && path === '/conversations')
      return {
        items: [conv(1, 'Malee', 'see you at the market'), conv(2, 'Somsak', 'calf is healthy')],
      };
    if (method === 'GET' && path === '/users/me/friends')
      return {
        items: [
          { id: ID(70), displayName: 'Malee', avatarUrl: null },
          { id: ID(71), displayName: 'Prasit', avatarUrl: null },
        ],
      };
    if (method === 'GET' && path === '/users/me/friend-requests')
      return {
        items: [{ user: { id: ID(80), displayName: 'Anan' }, requestedAt: '2026-12-11T01:00:00Z' }],
        total: 1,
      };
    if (method === 'GET' && path === '/users/search') return { items: searchResults };
    if (method === 'POST' && path === '/conversations/direct')
      return { conversation: conv(9, 'Somchai 3', '') };
    return {};
  });
});
afterEach(() => {
  cleanup();
  setLocale('en');
});

const typeSearch = async (user: ReturnType<typeof userEvent.setup>, name: string, text: string) => {
  await user.type(screen.getByRole('searchbox', { name }), text);
};

describe('chat panel search', () => {
  it('Chats: filters by name or last message, marks the match, says when nothing matches', async () => {
    const user = userEvent.setup();
    renderAs(<ChatPanel />);
    await screen.findByRole('button', { name: /Malee/ });
    await typeSearch(user, 'Search chats', 'calf');
    await waitFor(() => expect(screen.queryByRole('button', { name: /Malee/ })).toBeNull());
    const row = screen.getByRole('button', { name: /Somsak/ });
    expect(row.querySelector('mark')?.textContent).toBe('calf');
    await user.clear(screen.getByRole('searchbox', { name: 'Search chats' }));
    await typeSearch(user, 'Search chats', 'MAL');
    await waitFor(() => expect(screen.queryByRole('button', { name: /Somsak/ })).toBeNull());
    expect(screen.getByRole('button', { name: /Malee/ }).querySelector('mark')?.textContent).toBe(
      'Mal',
    );
    await typeSearch(user, 'Search chats', 'zzz');
    expect(await screen.findByText('No match for "MALzzz"')).toBeTruthy();
  });

  it('Friends: the same box searches friends', async () => {
    const user = userEvent.setup();
    renderAs(<ChatPanel />);
    await user.click(await screen.findByRole('tab', { name: /Friends/ }));
    const list = await screen.findByRole('list', { name: 'Friends' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
    await typeSearch(user, 'Search friends', 'pra');
    await waitFor(() => expect(within(list).getAllByRole('listitem')).toHaveLength(1));
    expect(within(list).getByText('Pra').tagName).toBe('MARK');
  });
});

describe('friend requests in the Friends tab', () => {
  it('a badge with the count; Accept follows back, Decline hides it', async () => {
    const user = userEvent.setup();
    renderAs(<ChatPanel />);
    const tab = await screen.findByRole('tab', { name: /Friends/ });
    await waitFor(() => expect(within(tab).getByLabelText('1 friend requests')).toBeTruthy());
    await user.click(tab);
    const requests = await screen.findByRole('region', { name: 'Friend requests' });
    await user.click(within(requests).getByRole('button', { name: 'Accept' }));
    await waitFor(() => expect(request).toHaveBeenCalledWith('POST', `/users/${ID(80)}/follow`));
    await user.click(within(requests).getByRole('button', { name: 'Decline' }));
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith('POST', `/users/me/friend-requests/${ID(80)}/decline`),
    );
  });
});

describe('Add friend (find people)', () => {
  it('searches after 2 characters and shows the right button for each relationship', async () => {
    searchResults = [
      person(1, { farmName: 'Green Farm', province: 'Chiang Mai' }),
      person(2, { relationship: 'requested' }),
      person(3, { relationship: 'friend' }),
      person(4, { relationship: 'incoming' }),
    ];
    const user = userEvent.setup();
    renderAs(
      <>
        <ChatPanel />
        <Where />
      </>,
    );
    await user.click(await screen.findByRole('tab', { name: /Friends/ }));
    await user.click(screen.getByRole('button', { name: /Add friend/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Add friends' });
    await user.type(within(dialog).getByRole('searchbox', { name: /Name or farm name/ }), 'S');
    await new Promise((r) => setTimeout(r, 400));
    expect(request).not.toHaveBeenCalledWith('GET', '/users/search', expect.anything());
    await user.type(within(dialog).getByRole('searchbox', { name: /Name or farm name/ }), 'om');
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith('GET', '/users/search', { query: { q: 'Som' } }),
    );
    const list = await within(dialog).findByRole('list', { name: 'Add friends' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows[0]!.textContent).toContain('Green Farm · Chiang Mai');
    expect(within(rows[0]!).getByRole('button', { name: /Add friend/ })).toBeTruthy();
    expect(within(rows[1]!).getByRole('button', { name: 'Cancel request' })).toBeTruthy();
    expect(within(rows[2]!).getByText(/Friends/)).toBeTruthy();
    expect(within(rows[3]!).getByRole('button', { name: 'Accept' })).toBeTruthy();

    // Add friend = follow; the button becomes "Cancel request".
    await user.click(within(rows[0]!).getByRole('button', { name: /Add friend/ }));
    await waitFor(() => expect(request).toHaveBeenCalledWith('POST', `/users/${ID(1)}/follow`));
    expect(await within(rows[0]!).findByRole('button', { name: 'Cancel request' })).toBeTruthy();
    // A friend: 💬 opens the chat.
    await user.click(within(rows[2]!).getByRole('button', { name: 'Message Somchai 3' }));
    await waitFor(() =>
      expect(screen.getByTestId('where').textContent).toBe(`/farms/messages/${ID(9)}`),
    );
  });
});

describe('profile and post menu', () => {
  const profile = (over: object) => ({
    id: ID(5),
    displayName: 'Wichai',
    joinedAt: '2026-01-01T00:00:00Z',
    postCount: 0,
    videoCount: 0,
    followerCount: 3,
    followingCount: 1,
    isSelf: false,
    isFollowing: false,
    followsYou: false,
    ...over,
  });
  const renderProfile = (over: object) => {
    request.mockImplementation(async (method: string, path: string) => {
      if (path === `/users/${ID(5)}/profile`) return profile(over);
      if (path === '/conversations/direct') return { conversation: conv(9, 'Wichai', '') };
      return { items: [] };
    });
    renderAs(
      <Routes>
        <Route path="/community/users/:id" element={<ProfilePage />} />
        <Route path="/farms/messages/:id" element={<Where />} />
      </Routes>,
      { route: `/community/users/${ID(5)}` },
    );
  };

  it('a stranger: "Add friend" follows and the count moves', async () => {
    const user = userEvent.setup();
    renderProfile({});
    await user.click(await screen.findByRole('button', { name: /Add friend/ }));
    await waitFor(() => expect(request).toHaveBeenCalledWith('POST', `/users/${ID(5)}/follow`));
    expect(await screen.findByRole('button', { name: 'Cancel request' })).toBeTruthy();
    expect(screen.getByText('4')).toBeTruthy();
  });

  it('they follow you: "Accept"; friends: Message + Unfriend', async () => {
    renderProfile({ followsYou: true });
    expect(await screen.findByRole('button', { name: 'Accept' })).toBeTruthy();
    cleanup();
    const user = userEvent.setup();
    renderProfile({ followsYou: true, isFollowing: true });
    expect(await screen.findByRole('button', { name: 'Unfriend' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Message Wichai' }));
    expect(await screen.findByTestId('where')).toBeTruthy();
  });

  it('the post ⋯ menu offers "Add friend" until you follow the author', async () => {
    const post = {
      id: ID(1),
      author: { id: ID(9), displayName: 'Somchai' },
      body: 'Calf',
      media: [],
      visibility: 'public',
      status: 'published',
      reactionCount: 0,
      commentCount: 0,
      shareCount: 0,
      createdAt: '2026-03-01T00:00:00Z',
      viewer: { reacted: false, isAuthor: false, followsAuthor: false },
    } as PostDTO;
    const onChange = vi.fn();
    const user = userEvent.setup();
    renderAs(<PostCard post={post} onChange={onChange} onRemoved={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: 'Post actions' }));
    await user.click(screen.getByRole('menuitem', { name: '👤 Add friend' }));
    await waitFor(() => expect(request).toHaveBeenCalledWith('POST', `/users/${ID(9)}/follow`));
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ viewer: expect.objectContaining({ followsAuthor: true }) }),
    );
    cleanup();
    renderAs(
      <PostCard
        post={{ ...post, viewer: { ...post.viewer, followsAuthor: true } }}
        onChange={vi.fn()}
        onRemoved={vi.fn()}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Post actions' }));
    expect(screen.queryByRole('menuitem', { name: '👤 Add friend' })).toBeNull();
  });

  it('in Thai', async () => {
    setLocale('th');
    renderProfile({});
    expect(await screen.findByRole('button', { name: /เพิ่มเพื่อน/ })).toBeTruthy();
  });
});
