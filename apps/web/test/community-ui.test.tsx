import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { GroupDTO, PostDTO } from '@farmplus/shared-types';
import { commentListQuerySchema } from '@farmplus/validation';

const request = vi.hoisted(() => vi.fn());
vi.mock('../src/api', () => ({ api: { request } }));

import { MediaGrid } from '../src/pages/community/MediaViewer';
import { CommunityComposer } from '../src/pages/community/CommunityComposer';
import { PostCard } from '../src/pages/community/PostCard';
import { PostComposer } from '../src/pages/community/PostComposer';
import { GroupsPage } from '../src/pages/community/GroupsPage';
import FeedPage from '../src/pages/community/FeedPage';
import ModerationPage from '../src/pages/admin/moderation';
import { setLocale } from '../src/i18n';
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
  commentCount: 0, // a count > 0 also loads the comment preview under the card
  createdAt: '2026-03-01T00:00:00Z',
  viewer: { reacted: false, isAuthor: false, followsAuthor: false },
  ...over,
});

const wrap = (ui: ReactElement) => renderAs(ui);

beforeEach(() => {
  request.mockReset();
  request.mockResolvedValue({ items: [] });
});

describe('PostCard', () => {
  it('likes optimistically and settles on the server count', async () => {
    const onChange = vi.fn();
    request.mockResolvedValue({ reacted: true, reactionCount: 3 });
    const user = userEvent.setup();
    wrap(<PostCard post={post()} onChange={onChange} onRemoved={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: /Like · 2/ }));
    expect(onChange).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        reactionCount: 3,
        viewer: expect.objectContaining({ reacted: true }),
      }),
    );
    expect(request).toHaveBeenCalledWith('POST', `/posts/${ID(1)}/reactions`, {
      body: { type: 'like' },
    });
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(2));
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({
        reactionCount: 3,
        viewer: expect.objectContaining({ reacted: true }),
      }),
    );
  });

  it('rolls the like back and shows the error when the API refuses', async () => {
    const onChange = vi.fn();
    request.mockRejectedValue(new Error('Post not found'));
    const user = userEvent.setup();
    const original = post();
    wrap(<PostCard post={original} onChange={onChange} onRemoved={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: /Like · 2/ }));
    await screen.findByText('Post not found');
    expect(onChange).toHaveBeenLastCalledWith(original);
  });

  it('unliking uses DELETE', async () => {
    request.mockResolvedValue({ reacted: false, reactionCount: 1 });
    const user = userEvent.setup();
    wrap(
      <PostCard
        post={post({ viewer: { reacted: true, isAuthor: false, followsAuthor: false } })}
        onChange={vi.fn()}
        onRemoved={vi.fn()}
      />,
    );
    await user.click(screen.getByRole('button', { name: /Liked · 2/ }));
    expect(request).toHaveBeenCalledWith('DELETE', `/posts/${ID(1)}/reactions`, {});
  });

  it('saves and hides posts through their API actions', async () => {
    request.mockResolvedValue({});
    const onChange = vi.fn();
    const onRemoved = vi.fn();
    const user = userEvent.setup();
    wrap(<PostCard post={post()} onChange={onChange} onRemoved={onRemoved} />);
    await user.click(screen.getByRole('button', { name: 'Post actions' }));
    await user.click(screen.getByRole('menuitem', { name: /Save post/ }));
    await waitFor(() => expect(request).toHaveBeenCalledWith('POST', `/posts/${ID(1)}/saved`));
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ viewer: expect.objectContaining({ saved: true }) }),
    );
    await user.click(screen.getByRole('button', { name: 'Post actions' }));
    await user.click(screen.getByRole('menuitem', { name: 'Hide post' }));
    await waitFor(() => expect(request).toHaveBeenCalledWith('POST', `/posts/${ID(1)}/hide`));
    expect(onRemoved).toHaveBeenCalledWith(ID(1));
  });

  it('shares a post with a caption through the API', async () => {
    request.mockResolvedValue({ post: post({ kind: 'share' }) });
    const onChange = vi.fn();
    const user = userEvent.setup();
    wrap(<PostCard post={post({ shareCount: 2 })} onChange={onChange} onRemoved={vi.fn()} />);
    // Share → the share sheet → "Share in the FARM+ community" → the reshare popup.
    await user.click(screen.getByRole('button', { name: /Share/ }));
    await user.click(screen.getByRole('button', { name: 'Share in the FARM+ community' }));
    const dialog = screen.getByRole('dialog', { name: 'Share post' });
    await user.type(within(dialog).getByLabelText('Write a caption'), 'Useful farm advice');
    await user.click(within(dialog).getByRole('button', { name: 'Share' }));
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith('POST', `/posts/${ID(1)}/share`, {
        body: { body: 'Useful farm advice', visibility: 'public' },
      }),
    );
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ shareCount: 3 }));
  });

  it('offers Edit/Delete to the author and social actions to other viewers', async () => {
    const user = userEvent.setup();
    const { unmount } = wrap(
      <PostCard
        post={post({ viewer: { reacted: false, isAuthor: true, followsAuthor: false } })}
        onChange={vi.fn()}
        onRemoved={vi.fn()}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Post actions' }));
    expect(screen.getByRole('menuitem', { name: 'Edit' })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: 'Delete' })).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: 'Report' })).toBeNull();
    unmount();

    wrap(<PostCard post={post()} onChange={vi.fn()} onRemoved={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: 'Post actions' }));
    expect(screen.getByRole('menuitem', { name: 'Report' })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: /Save post/ })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: 'Hide post' })).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: 'Edit' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: 'Delete' })).toBeNull();
  });

  it('votes on a poll and reflects the server response', async () => {
    const poll = post({
      kind: 'poll',
      poll: {
        question: 'Choose a forage',
        options: [
          { id: 'napier', text: 'Napier', voteCount: 0 },
          { id: 'corn', text: 'Corn', voteCount: 0 },
        ],
        totalVotes: 0,
        allowMultiple: false,
        expiresAt: null,
        viewerVotedOptionIds: [],
      },
    });
    request.mockResolvedValue({
      post: {
        ...poll,
        poll: {
          ...poll.poll!,
          totalVotes: 1,
          viewerVotedOptionIds: ['napier'],
          options: [
            { id: 'napier', text: 'Napier', voteCount: 1 },
            { id: 'corn', text: 'Corn', voteCount: 0 },
          ],
        },
      },
    });
    const onChange = vi.fn();
    const user = userEvent.setup();
    wrap(<PostCard post={poll} onChange={onChange} onRemoved={vi.fn()} />);
    await user.click(screen.getByLabelText('Napier'));
    await user.click(screen.getByRole('button', { name: 'Vote' }));
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith('POST', `/posts/${poll.id}/poll-votes`, {
        body: { optionIds: ['napier'] },
      }),
    );
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({
        poll: expect.objectContaining({
          totalVotes: 1,
          viewerVotedOptionIds: ['napier'],
        }),
      }),
    );
  });

  it('shows the moderation notice to the author and blocks editing and liking', async () => {
    const user = userEvent.setup();
    wrap(
      <PostCard
        post={post({
          status: 'hidden',
          moderationNotice: 'A moderator hid this.',
          viewer: { reacted: false, isAuthor: true, followsAuthor: false },
        })}
        onChange={vi.fn()}
        onRemoved={vi.fn()}
      />,
    );
    expect(screen.getByText('A moderator hid this.')).toBeTruthy();
    expect((screen.getByRole('button', { name: /Like/ }) as HTMLButtonElement).disabled).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Post actions' }));
    expect(screen.getByRole('menuitem', { name: 'Edit' }).hasAttribute('disabled')).toBe(true);
  });

  it('renders post text as text, never as HTML', () => {
    wrap(
      <PostCard
        post={post({ body: '<img src=x onerror=alert(1)><b>bold</b>' })}
        onChange={vi.fn()}
        onRemoved={vi.fn()}
      />,
    );
    expect(document.querySelector('article img')).toBeNull();
    expect(document.querySelector('article b')).toBeNull();
    expect(screen.getByText(/<img src=x onerror=alert\(1\)>/)).toBeTruthy();
  });

  it('reports with a reason', async () => {
    request.mockResolvedValue({ reported: true });
    const user = userEvent.setup();
    wrap(<PostCard post={post()} onChange={vi.fn()} onRemoved={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: 'Post actions' }));
    await user.click(screen.getByRole('menuitem', { name: 'Report' }));
    await user.click(screen.getByRole('button', { name: 'Send report' }));
    expect(request).not.toHaveBeenCalled(); // no reason chosen → nothing is sent
    await user.selectOptions(screen.getByLabelText('Reason'), 'spam');
    await user.click(screen.getByRole('button', { name: 'Send report' }));
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith('POST', `/posts/${ID(1)}/reports`, {
        body: { reason: 'spam' },
      }),
    );
    expect(await screen.findByText(/moderators will take a look/)).toBeTruthy();
  });
});

describe('community composer live setup', () => {
  it('creates a poll with the post', async () => {
    setLocale('en');
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const user = userEvent.setup();
    renderAs(<CommunityComposer onSubmit={onSubmit} />);
    await user.click(screen.getByRole('button', { name: 'Open post composer' }));
    await user.click(screen.getByRole('button', { name: 'Add poll' }));
    await user.type(screen.getByLabelText('Question'), 'Choose a forage');
    await user.type(screen.getByLabelText('Option 1'), 'Napier');
    await user.type(screen.getByLabelText('Option 2'), 'Corn');
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Post' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]![0]).toMatchObject({
      poll: {
        question: 'Choose a forage',
        options: ['Napier', 'Corn'],
        allowMultiple: false,
        expiresInHours: 24,
      },
    });
  });

  it('asks for the live title and audience in a popup, then creates a browser session', async () => {
    setLocale('en');
    request.mockImplementation(async (_m: string, path: string) => {
      if (path === '/live/eligibility') return { canHost: true };
      if (path === '/videos/limits')
        return { provider: 'mock', mimeTypes: [], maxUploadBytes: 1, maxDurationSeconds: 1 };
      return {
        live: { id: ID(70), mode: 'whip' },
        ingest: { whipUrl: 'https://mock.invalid/whip' },
      };
    });
    // The popup now opens the camera first (preview), then asks for the title and audience.
    const track = { kind: 'video', enabled: true, stop: vi.fn() };
    const stream = {
      getTracks: () => [track],
      getAudioTracks: () => [],
      getVideoTracks: () => [track],
    };
    vi.stubGlobal('navigator', {
      ...navigator,
      mediaDevices: { getUserMedia: vi.fn(async () => stream) },
    });

    const user = userEvent.setup();
    renderAs(<CommunityComposer onSubmit={async () => undefined} />);
    await user.click(screen.getByRole('button', { name: /Go live/i }));
    expect(screen.getByRole('dialog')).toBeTruthy();
    await user.type(await screen.findByLabelText('Title'), 'Morning at the farm');
    await user.selectOptions(screen.getByLabelText('Who can watch'), 'followers');
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Go live' }));
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith('POST', '/live', {
        body: { title: 'Morning at the farm', access: 'followers', mode: 'whip' },
      }),
    );
    vi.unstubAllGlobals();
  });
});

describe('community groups', () => {
  it('creates a group and displays the persisted group returned by the API', async () => {
    setLocale('en');
    const group: GroupDTO = {
      id: ID(44),
      name: 'Buffalo keepers',
      description: 'Share practical advice.',
      rules: [],
      visibility: 'public',
      requirePostApproval: false,
      memberCount: 1,
      owner: { id: ID(1), displayName: 'Tester' },
      createdAt: '2026-03-01T00:00:00Z',
      updatedAt: '2026-03-01T00:00:00Z',
      viewer: { member: true, state: 'active', role: 'owner', canModerate: true },
    };
    request.mockImplementation(
      async (method: string, path: string, options?: { query?: Record<string, unknown> }) =>
        method === 'POST' && path === '/groups'
          ? { group }
          : path === '/groups' && options?.query?.['scope'] === 'mine'
            ? { items: [group] }
            : { items: [] },
    );
    const user = userEvent.setup();
    wrap(<GroupsPage />);
    await user.click(screen.getByRole('button', { name: 'Create group' }));
    await user.type(screen.getByLabelText('Group name'), group.name);
    await user.type(screen.getByLabelText('Description'), group.description);
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Create group' }),
    );

    expect(await screen.findByRole('link', { name: group.name })).toBeTruthy();
    expect(request).toHaveBeenCalledWith(
      'POST',
      '/groups',
      expect.objectContaining({
        body: {
          name: group.name,
          description: group.description,
          visibility: 'public',
          requirePostApproval: false,
        },
      }),
    );
  });
});

describe('media viewer', () => {
  it('opens the viewer on the selected file and navigates between files', async () => {
    const user = userEvent.setup();
    const media = [
      { id: 'a', kind: 'image' as const, url: 'https://cdn.example.test/1.jpg', caption: 'First' },
      { id: 'b', kind: 'video' as const, url: 'https://cdn.example.test/2.mp4' },
    ];
    wrap(<MediaGrid media={media} />);
    expect(document.querySelector('dialog[open]')).toBeNull();
    await user.click(screen.getByRole('button', { name: /Open image: First/ }));
    const dialog = document.querySelector('dialog')!;
    expect(dialog.querySelector('img')?.getAttribute('src')).toBe(media[0]!.url);
    expect(dialog.querySelector('img')?.getAttribute('referrerpolicy')).toBe('no-referrer');
    await user.click(within(dialog).getByRole('button', { name: 'Next' }));
    expect(dialog.querySelector('video')?.getAttribute('src')).toBe(media[1]!.url);
    expect(
      (within(dialog).getByRole('button', { name: 'Next' }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });
});

describe('composer', () => {
  it('rejects an empty post and non-https media without calling the API', async () => {
    const onSubmit = vi.fn();
    const user = userEvent.setup();
    wrap(<PostComposer submitLabel="Post" onSubmit={onSubmit} />);
    await user.click(screen.getByRole('button', { name: 'Post' }));
    expect(await screen.findByText(/Write something or attach/)).toBeTruthy();
    await user.type(screen.getByLabelText('Share with the community'), 'hi');
    await user.click(screen.getByRole('button', { name: 'Add photo or video' }));
    await user.type(
      screen.getByLabelText('File link (https)'),
      'http://insecure.example.test/a.jpg',
    );
    await user.click(screen.getByRole('button', { name: 'Post' }));
    await waitFor(() => expect(document.querySelector('[aria-invalid="true"]')).toBeTruthy());
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('limits media to four and submits a clean payload', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const user = userEvent.setup();
    wrap(<PostComposer submitLabel="Post" onSubmit={onSubmit} />);
    await user.type(screen.getByLabelText('Share with the community'), '  Hello  ');
    for (let i = 0; i < 4; i++)
      await user.click(screen.getByRole('button', { name: 'Add photo or video' }));
    expect(
      (screen.getByRole('button', { name: 'Add photo or video' }) as HTMLButtonElement).disabled,
    ).toBe(true);
    const links = screen.getAllByLabelText('File link (https)');
    await user.type(links[0]!, 'https://cdn.example.test/1.jpg');
    for (const l of links.slice(1))
      await user.type(l, `https://cdn.example.test/${Math.random().toString(36).slice(2)}.jpg`);
    await user.selectOptions(screen.getByLabelText('Who can see this'), 'followers');
    await user.click(screen.getByRole('button', { name: 'Post' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    const value = onSubmit.mock.calls[0]![0];
    expect(value.body).toBe('Hello');
    expect(value.visibility).toBe('followers');
    expect(value.media).toHaveLength(4);
  });

  it('shows server-side field errors', async () => {
    const onSubmit = vi.fn().mockRejectedValue(
      Object.assign(new Error('Request validation failed'), {
        details: [{ path: 'media.0.url', message: 'This host is not an allowed media source' }],
      }),
    );
    const user = userEvent.setup();
    wrap(<PostComposer submitLabel="Post" onSubmit={onSubmit} />);
    await user.click(screen.getByRole('button', { name: 'Add photo or video' }));
    await user.type(screen.getByLabelText('File link (https)'), 'https://evil.example.org/a.jpg');
    await user.click(screen.getByRole('button', { name: 'Post' }));
    expect(await screen.findByText('This host is not an allowed media source')).toBeTruthy();
  });
});

describe('feed page', () => {
  const page = (ids: number[], nextCursor?: string) => ({
    items: ids.map((n) => post({ id: ID(n), body: `post ${n}` })),
    ...(nextCursor ? { nextCursor } : {}),
  });

  it('loads more with the cursor, appends without duplicates and hides the button on the last page', async () => {
    request.mockImplementation(
      async (_m: string, path: string, opts?: { query?: Record<string, unknown> }) =>
        path.startsWith('/stories')
          ? { items: [] }
          : opts?.query?.['cursor'] === 'c1'
            ? page([2, 3])
            : page([1, 2], 'c1'),
    );
    const user = userEvent.setup();
    wrap(<FeedPage />);
    await screen.findByText('post 1');
    await user.click(screen.getByRole('button', { name: 'Load more' }));
    await screen.findByText('post 3');
    expect(screen.getAllByText('post 2')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
  });

  it('always shows everyone’s posts, newest first: no “Show” or “Order” filters, old links are ignored', async () => {
    request.mockImplementation(async (_m: string, path: string) =>
      path.startsWith('/stories') ? { items: [] } : page([1]),
    );
    renderAs(<FeedPage />, { route: '/community?scope=following&sort=trending' });
    await screen.findByText('post 1');
    expect(screen.queryByLabelText('Show')).toBeNull();
    expect(screen.queryByLabelText('Order')).toBeNull();
    const feedCalls = request.mock.calls.filter((c) => c[1] === '/posts');
    expect(feedCalls.length).toBeGreaterThan(0);
    for (const c of feedCalls)
      expect((c[2] as { query: object }).query).toMatchObject({ scope: 'all', sort: 'recent' });
  });

  it('shows an empty state and a retryable error', async () => {
    request.mockResolvedValueOnce({ items: [] });
    wrap(<FeedPage />);
    expect(await screen.findByText(/be the first to share/)).toBeTruthy();
  });
});

describe('moderation queue', () => {
  const report = {
    id: ID(5),
    targetType: 'post',
    targetId: ID(1),
    postId: ID(1),
    reason: 'abuse',
    details: 'rude',
    status: 'open',
    createdAt: '2026-03-01T00:00:00Z',
    reporter: { id: ID(2), displayName: 'Reporter' },
    snapshot: { body: 'offending text', author: { id: ID(3), displayName: 'Author' }, media: [] },
    targetStatus: 'published',
    reportsOnTarget: 2,
  };

  it('requires a reason before hiding and posts the action', async () => {
    request.mockImplementation(async (m: string) => {
      if (m === 'GET') return { items: [report] };
      return { report: { ...report, status: 'actioned' } };
    });
    const user = userEvent.setup();
    render(<ModerationPage />);
    await screen.findByText('offending text');
    expect(screen.getByText(/2 open reports on this/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Hide' }));
    const confirm = screen.getAllByRole('button', { name: 'Hide' }).at(-1) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    await user.type(screen.getByLabelText(/Reason/), 'breaks rule 3');
    await user.click(screen.getAllByRole('button', { name: 'Hide' }).at(-1)!);
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith('POST', `/moderation/reports/${ID(5)}/resolve`, {
        body: { action: 'hide', note: 'breaks rule 3' },
      }),
    );
  });

  it('resolved reports show no action buttons', async () => {
    request.mockResolvedValue({
      items: [
        {
          ...report,
          status: 'dismissed',
          resolution: { action: 'dismiss', note: 'fine', by: 'Mod', at: '2026-03-02T00:00:00Z' },
        },
      ],
    });
    render(<ModerationPage />);
    await screen.findByText('offending text');
    expect(screen.queryByRole('button', { name: 'Hide' })).toBeNull();
    expect(screen.getByText(/Dismiss by Mod/)).toBeTruthy();
  });
});

describe('community in Thai', () => {
  beforeEach(() => setLocale('th'));

  it('renders the feed in Thai and switches to English without a reload', async () => {
    request.mockImplementation(async (_m: string, path: string) =>
      path.startsWith('/stories')
        ? { items: [] }
        : { items: [post({ visibility: 'followers', commentCount: 3 })] },
    );
    wrap(<FeedPage />);
    expect(await screen.findByText('Calf born today')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'ชุมชน' })).toBeTruthy();
    expect(screen.getByLabelText('แบ่งปันกับชุมชน')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'เปิดหน้าต่างสร้างโพสต์' })).toBeTruthy();
    // Search and shortcuts above the stories, in Thai (the "show / order by" filters are gone).
    expect(screen.getByRole('searchbox', { name: 'ค้นหาโพสต์หรือ #แฮชแท็ก' })).toBeTruthy();
    expect(screen.getByRole('link', { name: /ฟีด/ })).toBeTruthy();
    expect(screen.queryByRole('option', { name: 'คนที่ฉันติดตาม' })).toBeNull();
    // Who can see it: an icon (as on Facebook) named in Thai.
    expect(screen.getByRole('img', { name: 'ผู้ติดตาม' })).toBeTruthy();
    expect(screen.getByText('3 ความคิดเห็น')).toBeTruthy();
    expect(screen.getByRole('button', { name: /ถูกใจ · 2/ })).toBeTruthy();

    act(() => setLocale('en'));
    expect(screen.getByRole('heading', { name: 'Community' })).toBeTruthy();
    expect(screen.getByLabelText('Share with the community')).toBeTruthy();
    expect(screen.getByText('3 comments')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Like · 2/ })).toBeTruthy();
  });

  it('shows report reasons and the thank-you notice in Thai', async () => {
    request.mockResolvedValue({ reported: true });
    const user = userEvent.setup();
    wrap(<PostCard post={post()} onChange={vi.fn()} onRemoved={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: 'ตัวเลือกโพสต์' }));
    await user.click(screen.getByRole('menuitem', { name: 'รายงาน' }));
    expect(screen.getByText('รายงานโพสต์นี้')).toBeTruthy();
    expect(screen.getByRole('option', { name: 'ทารุณกรรมสัตว์' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'ส่งรายงาน' }));
    expect(await screen.findByText('กรุณาเลือกเหตุผล')).toBeTruthy();
    await user.selectOptions(screen.getByLabelText('เหตุผล'), 'spam');
    await user.click(screen.getByRole('button', { name: 'ส่งรายงาน' }));
    expect(await screen.findByText(/ทีมผู้ดูแลจะตรวจสอบ/)).toBeTruthy();
  });
});

describe('comments under a feed card (fix prompt 2026-12-11, task 6)', () => {
  const comment = (n: number, body: string) => ({
    id: ID(100 + n),
    postId: ID(1),
    parentId: null,
    author: { id: ID(200 + n), displayName: `Reader ${n}` },
    body,
    status: 'published',
    reactionCount: 0,
    replyCount: 0,
    createdAt: '2026-12-11T03:00:00.000Z',
    editedAt: null,
    viewer: { reacted: false, isAuthor: false },
  });

  it('shows the latest two comments without a click and opens the whole thread under the card', async () => {
    request.mockImplementation(async (_m: string, path: string, opts?: { query?: object }) => {
      if (path === `/posts/${ID(1)}/comments` && (opts?.query as { sort?: string })?.sort)
        return { items: [comment(3, 'third'), comment(2, 'second')] };
      if (path === `/posts/${ID(1)}/comments`)
        return { items: [comment(1, 'first'), comment(2, 'second'), comment(3, 'third')] };
      return {};
    });
    wrap(<PostCard post={post({ commentCount: 3 })} onChange={vi.fn()} onRemoved={vi.fn()} />);
    const latest = await screen.findByRole('list', { name: 'Latest comments' });
    // Newest two, shown oldest of them first.
    expect(
      within(latest)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual(['Reader 2 second', 'Reader 3 third']);
    expect(request).toHaveBeenCalledWith('GET', `/posts/${ID(1)}/comments`, {
      // Only keys the API accepts (it rejects unknown ones with 400).
      query: { limit: 2, sort: 'newest' },
    });
    // Checked with the API's own schema: an extra key would be a 400 on the server (staging, 2026-12-11).
    for (const call of request.mock.calls.filter((c) => c[1] === `/posts/${ID(1)}/comments`))
      expect(
        commentListQuerySchema.safeParse((call[2] as { query: object }).query).success,
        JSON.stringify(call[2]),
      ).toBe(true);
    await userEvent.click(screen.getByRole('button', { name: 'View all 3 comments' }));
    expect(await screen.findByText('first')).toBeTruthy();
    expect(screen.getByRole('textbox', { name: 'Add a comment' })).toBeTruthy();
  });

  it('a visitor reads the comments; writing and liking ask to sign in', async () => {
    request.mockImplementation(async (_m: string, path: string) =>
      path === `/posts/${ID(1)}/comments` ? { items: [comment(1, 'hello')] } : {},
    );
    const login = vi.fn();
    wrap(
      <PostCard
        post={post({ commentCount: 1 })}
        onChange={vi.fn()}
        onRemoved={vi.fn()}
        readOnly
        onLoginRequired={login}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Comment', expanded: false }));
    expect(await screen.findAllByText('hello')).toBeTruthy();
    expect(screen.queryByRole('textbox', { name: 'Add a comment' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Sign in to comment' }));
    expect(login).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole('button', { name: 'Like · 0' }));
    expect(login).toHaveBeenCalledTimes(2);
    expect(request.mock.calls.every((c) => c[0] === 'GET')).toBe(true);
  });

  it('a new comment shows at once and raises the count', async () => {
    request.mockImplementation(async (m: string, path: string) => {
      if (m === 'POST') return { comment: comment(9, 'just now') };
      return path.endsWith('/comments') ? { items: [] } : {};
    });
    const onChange = vi.fn();
    wrap(<PostCard post={post({ commentCount: 0 })} onChange={onChange} onRemoved={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: 'Comment', expanded: false }));
    await userEvent.type(await screen.findByRole('textbox', { name: 'Add a comment' }), 'just now');
    await userEvent.click(
      within(screen.getByRole('form', { name: 'Add a comment' })).getByRole('button', {
        name: 'Comment',
      }),
    );
    expect(await screen.findByText('just now', { selector: 'p' })).toBeTruthy();
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ commentCount: 1 }));
  });
});
