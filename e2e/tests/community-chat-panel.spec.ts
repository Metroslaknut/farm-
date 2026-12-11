import { expect, test } from '@playwright/test';
import { authed, closeDb, newSession, register, signIn } from '../helpers';

/**
 * Community chat panel (fix prompt 2026-12-11, task 1): A messages friend B from the panel; B sees the unread badge
 * without reloading, opens the chat and the badge clears.
 */
const api = () => process.env['E2E_API']!;
test.afterAll(closeDb);
test.use({ viewport: { width: 1440, height: 900 } });

test('a friend’s message raises the badge live; opening the chat clears it', async ({
  page,
  browser,
  request,
}) => {
  const a = await register(request, 'Chat Ann');
  const b = await register(request, 'Chat Ben');
  for (const [from, to] of [
    [a, b],
    [b, a],
  ] as const)
    expect((await request.post(`${api()}/api/v1/users/${to.id}/follow`, authed(from))).ok()).toBe(
      true,
    );

  // B waits on the community page.
  const ben = await newSession(browser);
  await ben.page.setViewportSize({ width: 1440, height: 900 });
  await signIn(ben.page, b, '/community');
  const benPanel = ben.page.getByRole('region', { name: 'Chat' });
  await expect(benPanel.getByRole('tab', { name: /Chats/ })).toBeVisible();
  await expect(benPanel.getByLabel(/unread messages/)).toHaveCount(0);

  // A opens B from Friends and sends a message (Enter sends).
  await signIn(page, a, '/community');
  const panel = page.getByRole('region', { name: 'Chat' });
  await panel.getByRole('tab', { name: 'Friends' }).click();
  await panel.getByRole('button', { name: 'Chat with Chat Ben' }).click();
  const box = panel.getByRole('textbox', { name: 'Write a message' });
  await box.fill('Hello Ben, are the calves well?');
  await box.press('Enter');
  await expect(panel.getByRole('log')).toContainText('Hello Ben, are the calves well?');

  // B: badge on the Chats tab and on the header's message icon, without a reload.
  const badge = benPanel.getByRole('tab', { name: /Chats/ }).getByLabel('1 unread messages');
  await expect(badge).toBeVisible({ timeout: 15_000 });
  await expect(ben.page.getByRole('link', { name: 'Messages, 1 unread' })).toBeVisible();
  await benPanel.getByRole('button', { name: /Chat Ann/ }).click();
  await expect(benPanel.getByRole('log')).toContainText('Hello Ben, are the calves well?');
  await expect(badge).toHaveCount(0);
  await expect(ben.page.getByRole('link', { name: 'Messages, 0 unread' })).toBeVisible();
  await ben.context.close();
});
