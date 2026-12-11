import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiClientError } from '@farmplus/api-client';
import type { PostDTO } from '@farmplus/shared-types';

const request = vi.hoisted(() => vi.fn());
vi.mock('../src/api', () => ({ api: { request } }));

import PostDetailPage from '../src/pages/community/PostDetailPage';
import { PostCard } from '../src/pages/community/PostCard';
import { platformShareUrl, postShareUrl } from '../src/lib/share';
import { setLocale } from '../src/i18n';
import { renderAs } from './helpers';

/** Share sheet and the shared link's page (community fix prompt round 2, task 6). */
const ID = (n: number) => String(n).padStart(24, '0');
const post = (over: Partial<PostDTO> = {}): PostDTO => ({
  id: ID(1),
  author: { id: ID(9), displayName: 'Somchai' },
  body: 'Calf born today',
  media: [{ id: 'm1', kind: 'image', url: '/api/v1/community-photos/a.jpg' }],
  visibility: 'public',
  status: 'published',
  reactionCount: 0,
  commentCount: 0,
  shareCount: 4,
  createdAt: '2026-03-01T00:00:00Z',
  viewer: { reacted: false, isAuthor: false, followsAuthor: false },
  ...over,
});
const origin = window.location.origin;
const link = (platform: string) =>
  `${origin}/community/posts/${ID(1)}?utm_source=${platform}&utm_medium=social`;

beforeEach(() => {
  request.mockReset();
  request.mockImplementation(async (method: string, path: string) => {
    if (method === 'POST' && path.endsWith('/shares')) return { counted: true, shareCount: 5 };
    if (method === 'GET' && path === '/conversations')
      return {
        items: [
          { id: ID(30), counterpartName: 'Malee', blocked: null },
          { id: ID(31), counterpartName: 'Blocked person', blocked: 'me' },
        ],
      };
    return { items: [] };
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  setLocale('en');
});

const openSheet = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(screen.getByRole('button', { name: /Share$/ }));
  return screen.findByRole('dialog', { name: 'Share post' });
};

describe('share links', () => {
  it('builds the networks’ own share URLs, with utm tags on the post link', () => {
    expect(postShareUrl(ID(1), 'facebook', 'https://farm.test')).toBe(
      `https://farm.test/community/posts/${ID(1)}?utm_source=facebook&utm_medium=social`,
    );
    expect(postShareUrl(ID(1), undefined, 'https://farm.test')).toBe(
      `https://farm.test/community/posts/${ID(1)}`,
    );
    const url = 'https://farm.test/community/posts/1?utm_source=x&utm_medium=social';
    const u = encodeURIComponent(url);
    expect(platformShareUrl('facebook', url)).toBe(
      `https://www.facebook.com/sharer/sharer.php?u=${u}`,
    );
    expect(platformShareUrl('line', url)).toBe(
      `https://social-plugins.line.me/lineit/share?url=${u}`,
    );
    expect(platformShareUrl('x', url, 'ลูกวัว & co')).toBe(
      `https://twitter.com/intent/tweet?url=${u}&text=${encodeURIComponent('ลูกวัว & co')}`,
    );
    expect(platformShareUrl('whatsapp', url)).toBe(`https://wa.me/?text=${u}`);
    expect(platformShareUrl('messenger', url)).toBe(`fb-messenger://share?link=${u}`);
  });
});

describe('the share sheet', () => {
  it('lists FARM+, chat, the networks and copy link; network links open safely in a new window', async () => {
    const user = userEvent.setup();
    renderAs(<PostCard post={post()} onChange={vi.fn()} onRemoved={vi.fn()} />);
    const sheet = await openSheet(user);
    for (const name of [
      'Share in the FARM+ community',
      'Send in chat',
      'Instagram',
      'TikTok',
      'Copy link',
    ])
      expect(within(sheet).getByRole('button', { name })).toBeTruthy();
    const fb = within(sheet).getByRole('link', { name: /Facebook/ });
    expect(fb.getAttribute('href')).toBe(
      platformShareUrl('facebook', link('facebook'), 'Calf born today'),
    );
    expect(fb.getAttribute('target')).toBe('_blank');
    expect(fb.getAttribute('rel')).toBe('noopener noreferrer');
    expect(within(sheet).getByRole('link', { name: /LINE/ }).getAttribute('href')).toContain(
      encodeURIComponent(link('line')),
    );
    expect(within(sheet).getByRole('link', { name: /^X/ })).toBeTruthy();
    expect(within(sheet).getByRole('link', { name: /WhatsApp/ })).toBeTruthy();
    // Messenger's app link only on touch screens.
    expect(within(sheet).queryByRole('link', { name: /Messenger/ })).toBeNull();
  });

  it('signed in: a share is reported and the count follows the answer', async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    renderAs(<PostCard post={post()} onChange={onChange} onRemoved={vi.fn()} />);
    const sheet = await openSheet(user);
    const fb = within(sheet).getByRole('link', { name: /Facebook/ });
    fb.addEventListener('click', (e) => e.preventDefault()); // no navigation in jsdom
    await user.click(fb);
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith('POST', `/posts/${ID(1)}/shares`, {
        body: { platform: 'facebook' },
      }),
    );
    await waitFor(() =>
      expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ shareCount: 5 })),
    );
  });

  it('copy link: the tagged link on the clipboard, "Link copied"', async () => {
    const user = userEvent.setup(); // installs its own clipboard: spy on it after
    const writeText = vi.spyOn(navigator.clipboard, 'writeText');
    renderAs(<PostCard post={post()} onChange={vi.fn()} onRemoved={vi.fn()} />);
    const sheet = await openSheet(user);
    await user.click(within(sheet).getByRole('button', { name: 'Copy link' }));
    expect(writeText).toHaveBeenCalledWith(link('copy'));
    expect(within(sheet).getByRole('status').textContent).toBe('Link copied');
  });

  it('Instagram with the system share sheet: navigator.share gets the link (and the photo when files are allowed)', async () => {
    const share = vi.fn(async () => undefined);
    const canShare = vi.fn(() => true);
    vi.stubGlobal('navigator', { ...navigator, share, canShare });
    vi.stubGlobal(
      'fetch',
      // A plain answer with a DOM Blob: Node's own Response.blob() gives a Blob that jsdom's File may not accept.
      vi.fn(async () => ({ ok: true, blob: async () => new Blob(['x'], { type: 'image/jpeg' }) })),
    );
    const user = userEvent.setup();
    renderAs(<PostCard post={post()} onChange={vi.fn()} onRemoved={vi.fn()} />);
    const sheet = await openSheet(user);
    await user.click(within(sheet).getByRole('button', { name: 'Instagram' }));
    await waitFor(() => expect(share).toHaveBeenCalled());
    const data = (share.mock.calls[0] as unknown as [ShareData])[0];
    expect(data.url).toBe(link('instagram'));
    expect(data.files?.[0]?.type).toBe('image/jpeg');
    expect(request).toHaveBeenCalledWith('POST', `/posts/${ID(1)}/shares`, {
      body: { platform: 'instagram' },
    });
  });

  it('TikTok without a system share sheet (desktop): copy link + download, with instructions', async () => {
    const user = userEvent.setup();
    renderAs(<PostCard post={post()} onChange={vi.fn()} onRemoved={vi.fn()} />);
    const sheet = await openSheet(user);
    await user.click(within(sheet).getByRole('button', { name: 'TikTok' }));
    expect(within(sheet).getByText(/Open the TikTok app/)).toBeTruthy();
    expect(within(sheet).getByRole('button', { name: 'Copy link' })).toBeTruthy();
    const download = within(sheet).getByRole('link', { name: 'Download photo/video' });
    expect(download.getAttribute('href')).toBe('/api/v1/community-photos/a.jpg');
    expect(download.hasAttribute('download')).toBe(true);
  });

  it('"Send in chat": pick a conversation (blocked ones left out) and the link is sent as a message', async () => {
    const user = userEvent.setup();
    renderAs(<PostCard post={post()} onChange={vi.fn()} onRemoved={vi.fn()} />);
    const sheet = await openSheet(user);
    await user.click(within(sheet).getByRole('button', { name: 'Send in chat' }));
    const row = (await within(sheet).findByText('Malee')).closest('li') as HTMLElement;
    expect(within(sheet).queryByText('Blocked person')).toBeNull();
    await user.click(within(row).getByRole('button', { name: 'Send in chat' }));
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith('POST', `/conversations/${ID(30)}/messages`, {
        body: { body: `Calf born today\n${link('chat')}` },
      }),
    );
    expect(within(sheet).getByRole('status').textContent).toBe('Sent to Malee');
  });

  it('"Share in the FARM+ community" opens the reshare popup', async () => {
    const user = userEvent.setup();
    renderAs(<PostCard post={post()} onChange={vi.fn()} onRemoved={vi.fn()} />);
    const sheet = await openSheet(user);
    await user.click(within(sheet).getByRole('button', { name: 'Share in the FARM+ community' }));
    expect(await screen.findByRole('textbox', { name: 'Write a caption' })).toBeTruthy();
  });

  it('guests: networks and copy link work but nothing is reported; FARM+ and chat ask to sign in', async () => {
    const onLoginRequired = vi.fn();
    const user = userEvent.setup();
    renderAs(
      <PostCard
        post={post()}
        onChange={vi.fn()}
        onRemoved={vi.fn()}
        readOnly
        onLoginRequired={onLoginRequired}
      />,
      { status: 'anonymous' },
    );
    let sheet = await openSheet(user);
    const fb = within(sheet).getByRole('link', { name: /Facebook/ });
    fb.addEventListener('click', (e) => e.preventDefault());
    await user.click(fb);
    await user.click(within(sheet).getByRole('button', { name: 'Send in chat' }));
    expect(onLoginRequired).toHaveBeenCalledTimes(1);
    sheet = await openSheet(user);
    await user.click(within(sheet).getByRole('button', { name: 'Share in the FARM+ community' }));
    expect(onLoginRequired).toHaveBeenCalledTimes(2);
    expect(request).not.toHaveBeenCalledWith(
      'POST',
      expect.stringContaining('/shares'),
      expect.anything(),
    );
  });

  it('in Thai', async () => {
    setLocale('th');
    const user = userEvent.setup();
    renderAs(<PostCard post={post()} onChange={vi.fn()} onRemoved={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: /แชร์$/ }));
    const sheet = await screen.findByRole('dialog', { name: 'แชร์โพสต์' });
    expect(within(sheet).getByRole('button', { name: 'แชร์ในชุมชน FARM+' })).toBeTruthy();
    expect(within(sheet).getByRole('button', { name: 'ส่งในแชท' })).toBeTruthy();
  });
});

describe('the shared link’s page', () => {
  const at = (status?: 'anonymous') =>
    renderAs(
      <Routes>
        <Route path="/community/posts/:id" element={<PostDetailPage />} />
      </Routes>,
      { route: `/community/posts/${ID(1)}?utm_source=line&utm_medium=social`, status },
    );

  it('a guest sees a public post (public read) without signing in', async () => {
    request.mockImplementation(async (_m: string, path: string) =>
      path === `/posts/${ID(1)}/public` ? { post: post() } : { items: [] },
    );
    at('anonymous');
    expect(await screen.findByRole('article', { name: /Somchai/ })).toBeTruthy();
    expect(request).not.toHaveBeenCalledWith('GET', `/posts/${ID(1)}`, expect.anything());
  });

  it('a post that is not public asks a guest to sign in, showing nothing of it', async () => {
    request.mockImplementation(async (_m: string, path: string) => {
      if (path === `/posts/${ID(1)}/public`)
        throw new ApiClientError('Post not found', 404, { code: 'NOT_FOUND' });
      return { items: [] };
    });
    at('anonymous');
    expect(await screen.findByRole('heading', { name: 'Sign in to see this post' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Sign in' }).getAttribute('href')).toBe(
      '/farms/sign-in',
    );
    expect(screen.queryByRole('article')).toBeNull();
  });

  it('signed in: the normal read', async () => {
    request.mockImplementation(async (_m: string, path: string) =>
      path === `/posts/${ID(1)}` ? { post: post() } : { items: [] },
    );
    at();
    expect(await screen.findByRole('article', { name: /Somchai/ })).toBeTruthy();
  });
});
