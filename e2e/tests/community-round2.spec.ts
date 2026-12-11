import { randomBytes } from 'node:crypto';
import { expect, test, type APIRequestContext } from '@playwright/test';
import { authed, closeDb, newSession, register, signIn } from '../helpers';

/**
 * Community fix prompt round 2 (2026-12-11), acceptance journeys in a real browser: save a post and unsave it, open a
 * shared link as a guest, the phone share sheet, and becoming friends (mutual follows) through search, a friend
 * request with its notification, and a chat.
 */
const api = () => process.env['E2E_API']!;
test.afterAll(closeDb);

const tag = () => randomBytes(3).toString('hex');
async function publicPost(
  request: APIRequestContext,
  token: { headers: Record<string, string> },
  body: string,
) {
  const res = await request.post(`${api()}/api/v1/posts`, { ...token, data: { body } });
  expect(res.status(), await res.text()).toBe(201);
  return (await res.json()).post as { id: string };
}

test.describe('desktop (1440 × 900)', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('save a post → it is under "Saved" → unsave → it is gone', async ({ page, request }) => {
    const author = await register(request, 'Save Author');
    const body = `Saved journey ${tag()}`;
    await publicPost(request, authed(author), body);
    const reader = await register(request, 'Save Reader');
    await signIn(page, reader, '/community');

    const card = page.getByRole('article').filter({ hasText: body });
    await card.getByRole('button', { name: 'Post actions' }).click();
    await page.getByRole('menuitem', { name: '🔖 Save post' }).click();
    const notice = card.getByRole('status');
    await expect(notice).toContainText('Saved');
    await notice.getByRole('link', { name: 'View saved' }).click();
    await expect(page).toHaveURL(/\/community\?scope=saved$/);

    const saved = page.getByRole('article').filter({ hasText: body });
    await expect(saved).toBeVisible();
    await saved.getByRole('button', { name: 'Post actions' }).click();
    await page.getByRole('menuitem', { name: '🔖 Unsave' }).click();
    await expect(saved).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'No saved posts yet' })).toBeVisible();
  });

  test('a shared link opens for a guest; a followers-only post asks to sign in', async ({
    browser,
    request,
  }) => {
    const author = await register(request, 'Link Author');
    const body = `Shared link ${tag()}`;
    const post = await publicPost(request, authed(author), body);
    const hidden = await request.post(`${api()}/api/v1/posts`, {
      ...authed(author),
      data: { body: `Followers only ${tag()}`, visibility: 'followers' },
    });
    const hiddenId = (await hidden.json()).post.id as string;

    const guest = await newSession(browser);
    await guest.page.goto(`/community/posts/${post.id}?utm_source=line&utm_medium=social`);
    await expect(guest.page.getByRole('article').filter({ hasText: body })).toBeVisible();
    await guest.page.goto(`/community/posts/${hiddenId}`);
    await expect(
      guest.page.getByRole('heading', { name: 'Sign in to see this post' }),
    ).toBeVisible();
    await expect(guest.page.getByText('Followers only')).toHaveCount(0);
    await guest.context.close();
  });

  test('A finds B → adds B → B is notified → accepts → both are friends → A chats with B', async ({
    page,
    browser,
    request,
  }) => {
    const t = tag();
    const a = await register(request, `Friend Ann ${t}`);
    const b = await register(request, `Friend Ben ${t}`);

    // A: Friends tab → Add friend → search → Add friend.
    await signIn(page, a, '/community');
    const panel = page.getByRole('region', { name: 'Chat' });
    await panel.getByRole('tab', { name: /Friends/ }).click();
    await panel.getByRole('button', { name: /Add friend/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Add friends' });
    await dialog.getByRole('searchbox', { name: /Name or farm name/ }).fill(`Ben ${t}`);
    const row = dialog.getByRole('listitem').filter({ hasText: `Friend Ben ${t}` });
    await row.getByRole('button', { name: /Add friend/ }).click();
    await expect(row.getByRole('button', { name: 'Cancel request' })).toBeVisible();
    await page.keyboard.press('Escape');

    // B is notified and sees the request with a badge; Accept.
    const notes = await request.get(`${api()}/api/v1/notifications`, authed(b));
    expect(JSON.stringify(await notes.json())).toContain('social.follower_new');
    const ben = await newSession(browser);
    await ben.page.setViewportSize({ width: 1440, height: 900 });
    await signIn(ben.page, b, '/community');
    const benPanel = ben.page.getByRole('region', { name: 'Chat' });
    const friendsTab = benPanel.getByRole('tab', { name: /Friends/ });
    await expect(friendsTab.getByLabel('1 friend requests')).toBeVisible();
    await friendsTab.click();
    const requests = benPanel.getByRole('region', { name: 'Friend requests' });
    await requests.getByRole('button', { name: 'Accept' }).click();
    await expect(requests).toHaveCount(0);
    await expect(
      benPanel.getByRole('list', { name: 'Friends' }).getByText(`Friend Ann ${t}`),
    ).toBeVisible();

    // A is told they are friends now, sees B among friends and opens the chat with 💬.
    const aNotes = await request.get(`${api()}/api/v1/notifications`, authed(a));
    expect(JSON.stringify(await aNotes.json())).toContain('social.friend_accepted');
    await page.reload();
    await panel.getByRole('tab', { name: /Friends/ }).click();
    await panel.getByRole('button', { name: `Chat with Friend Ben ${t}` }).click();
    await expect(panel.getByRole('textbox', { name: 'Write a message' })).toBeVisible();
    await ben.context.close();
  });
});

test.describe('phone (375 × 812)', () => {
  test.use({ viewport: { width: 375, height: 812 }, hasTouch: true });

  test('the Live button is in the shortcut row, the share sheet is a bottom sheet, no footer', async ({
    page,
    request,
  }) => {
    const author = await register(request, 'Phone Author');
    const body = `Phone share ${tag()}`;
    await publicPost(request, authed(author), body);
    const reader = await register(request, 'Phone Reader');
    await signIn(page, reader, '/community');
    await expect(
      page
        .getByRole('navigation', { name: 'Community menu' })
        .getByRole('button', { name: /Go live/ }),
    ).toBeVisible();
    await expect(page.locator('footer.site-footer')).toHaveCount(0);

    const card = page.getByRole('article').filter({ hasText: body });
    await card.getByRole('button', { name: /Share$/ }).click();
    const sheet = page.getByRole('dialog', { name: 'Share post' });
    await expect(sheet.getByRole('link', { name: /Facebook/ })).toBeVisible();
    const box = await sheet.boundingBox();
    expect(Math.round(box!.y + box!.height)).toBe(812);
    expect(Math.round(box!.width)).toBe(375);
    const scrolls = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
    expect(scrolls).toBe(false);
  });
});
