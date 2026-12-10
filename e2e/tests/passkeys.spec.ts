import { expect, test, type Page } from '@playwright/test';
import { closeDb, register, signIn } from '../helpers';

/**
 * Passkeys on the web with Chrome's virtual authenticator (a platform authenticator that holds discoverable
 * credentials and verifies the user, like Face ID / Touch ID): add one in account settings, sign out, sign in with it.
 */
test.afterAll(closeDb);

async function virtualAuthenticator(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  return {
    credentials: async () =>
      (await cdp.send('WebAuthn.getCredentials', { authenticatorId })).credentials,
  };
}

test('add a passkey in account settings, then sign in with it (no password)', async ({
  page,
  request,
}) => {
  const user = await register(request, 'Passkey User');
  const authenticator = await virtualAuthenticator(page);
  await signIn(page, user, '/farms/settings');

  const card = page
    .getByRole('region', { name: 'Passkeys' })
    .or(page.locator('.ds-card', { hasText: 'Passkeys' }));
  await expect(card.getByText('No passkeys yet.')).toBeVisible();
  await card.getByRole('button', { name: 'Add a passkey' }).click();
  await expect(card.getByText(/Passkey added/)).toBeVisible();
  await expect(card.getByText(/Chrome/)).toBeVisible();
  expect(await authenticator.credentials()).toHaveLength(1);

  // Sign out, then back in with the passkey only.
  await page.evaluate(() => sessionStorage.clear());
  await page.context().clearCookies();
  await page.goto('/farms/sign-in');
  await page.reload();
  await page.getByRole('button', { name: /Sign in with a passkey/ }).click();
  await expect(page).toHaveURL(/\/farms(\/new|\/[a-f0-9]{24})?\/?$/);
  await page.goto('/farms/settings');
  await expect(
    page.locator('.ds-card', { hasText: 'Passkeys' }).getByText(/last used/),
  ).toBeVisible();
});
