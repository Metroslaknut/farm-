import { expect, test } from '@playwright/test';
import { randomBytes } from 'node:crypto';
import { PASSWORD, closeDb, register, sellerWithListing } from '../helpers';

/**
 * Fix prompt 2026-12-02, task 1: signed out, the marketplace shows the listings of every seller; making an offer asks
 * the visitor to sign in and brings them back to the same listing.
 */
test.afterAll(closeDb);

test('a visitor browses listings of several sellers, is asked to sign in to make an offer, and comes back', async ({
  page,
  request,
}) => {
  const tag = randomBytes(3).toString('hex');
  const a = await sellerWithListing(request, `E2E Public A ${tag}`);
  const b = await sellerWithListing(request, `E2E Public B ${tag}`);
  const buyer = await register(request, 'Public Buyer');

  await page.goto(`/market?q=${tag}`);
  await expect(page).toHaveURL(/\/market\?q=/); // not sent to the sign-in page
  await expect(page.getByRole('link', { name: a.title })).toBeVisible();
  await expect(page.getByRole('link', { name: b.title })).toBeVisible();

  await page.getByRole('link', { name: a.title }).click();
  await expect(page).toHaveURL(new RegExp(`/market/listing/${a.listingId}$`));
  await expect(page.getByRole('heading', { level: 1, name: a.title })).toBeVisible();
  await expect(page).toHaveTitle(`${a.title} · FARM+`);

  await page.getByLabel(/Your offer/).fill('45000');
  await page.getByRole('button', { name: 'Send offer' }).click();
  const dialog = page.getByRole('dialog', { name: 'Sign in to continue' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('link', { name: 'Sign in', exact: true }).click();

  await page.getByLabel('Email or phone').fill(buyer.email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  // Back on the same listing, signed in: the offer can be sent now.
  await expect(page).toHaveURL(new RegExp(`/market/listing/${a.listingId}$`));
  await page.getByLabel(/Your offer/).fill('45000');
  await page.getByRole('button', { name: 'Send offer' }).click();
  await expect(page).toHaveURL(/\/market\/offers\/[a-f0-9]{24}$/);
});

test('public shop and market fit mobile and desktop viewports without rendering a mobile footer', async ({
  page,
}) => {
  const shots = process.env['SCREENSHOT_DIR'];
  for (const viewport of [
    { width: 375, height: 812 },
    { width: 1280, height: 800 },
  ]) {
    await page.setViewportSize(viewport);
    for (const route of ['/shop', '/market']) {
      await page.goto(route);
      await expect(page.locator('.site-footer')).toHaveCount(viewport.width < 768 ? 0 : 1);
      const { documentWidth, overflowElements } = await page.evaluate(() => ({
        documentWidth: document.documentElement.scrollWidth,
        overflowElements: [...document.querySelectorAll('body *')]
          .map((element) => {
            const rect = element.getBoundingClientRect();
            return {
              tag: element.tagName.toLowerCase(),
              className: typeof element.className === 'string' ? element.className : '',
              width: Math.round(rect.width),
              right: Math.round(rect.right),
            };
          })
          .filter((element) => element.right > window.innerWidth + 1)
          .slice(0, 8),
      }));
      expect(
        documentWidth,
        `${route} overflows at ${viewport.width}px: ${JSON.stringify(overflowElements)}`,
      ).toBeLessThanOrEqual(viewport.width);
      if (viewport.width === 375) {
        const scroller = page.locator('.horizontal-scroller__viewport:visible').first();
        await expect(scroller).toBeVisible();
        await expect(scroller).toHaveCSS('overflow-x', 'auto');
        await expect(scroller).toHaveCSS('scroll-snap-type', 'x mandatory');
      }
      if (shots)
        await page.screenshot({
          path: `${shots}/${route.slice(1)}-${viewport.width}.png`,
          fullPage: true,
        });
    }
  }
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/');
  await expect(page.getByRole('region', { name: 'FARM+ community' })).toBeVisible();
  const homepageWidth = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(homepageWidth).toBeLessThanOrEqual(375);
  if (shots)
    await page.screenshot({
      path: `${shots}/home-${375}.png`,
      fullPage: true,
    });
});
