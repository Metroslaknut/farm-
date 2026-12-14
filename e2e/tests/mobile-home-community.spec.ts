import { randomBytes } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { closeDb, register, signIn } from '../helpers';

/**
 * Home page on a phone = the web home page (no community feed), with a "Community" tab in the middle of the bottom bar
 * and a small community card. Desktop keeps the same home page and has no bottom bar.
 * Set SCREENSHOT_DIR to also save screenshots for the PR report.
 */
const shots = process.env['SCREENSHOT_DIR'];
test.afterAll(closeDb);

test.describe('phone (375 × 812)', () => {
  test.use({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });

  test('home is the web home page; the Community tab opens the community', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    // Search (header) and the categories are on the first screen. The shop is public, so a visitor gets the real shop
    // categories (the platform areas are only a fallback when there are none).
    await expect(page.getByRole('searchbox')).toBeInViewport();
    const cats = /^(Product categories|Browse by category)$/;
    await expect(page.getByRole('heading', { name: cats })).toBeInViewport();
    await expect(
      page.getByRole('region', { name: cats }).getByRole('link').first(),
    ).toBeInViewport();
    await expect(page.locator('.community-composer')).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'FARM+ community' })).toBeVisible();
    const width = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(width).toBeLessThanOrEqual(375);
    if (shots) await page.screenshot({ path: `${shots}/home-375.png`, fullPage: true });

    const bar = page.locator('.site-mobile-tabs');
    await expect(bar.getByRole('link')).toHaveText([
      'Home',
      'Livestock market',
      'Community',
      // A visitor has no notifications, so the fourth tab is the shop (staging QA 2026-12-10 Q7).
      'Shop',
    ]);
    await bar.getByRole('link', { name: 'Community' }).click();
    await expect(page).toHaveURL(/\/community$/);
    await expect(bar.getByRole('link', { name: 'Community' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    const sections = page.getByRole('navigation', { name: 'Community sections' });
    await expect(sections).toBeVisible();
    await expect(sections.getByRole('link', { name: 'Feed' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    if (shots) await page.screenshot({ path: `${shots}/community-375.png` });
  });
});

test.describe('desktop (1280 × 800)', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test('home has no bottom bar, community card or section tabs', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.locator('.site-mobile-tabs')).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'FARM+ community' })).toHaveCount(0);
    if (shots) await page.screenshot({ path: `${shots}/home-1280.png` });
    await page.goto('/community');
    await expect(page.getByRole('navigation', { name: 'Community sections' })).toBeHidden();
  });
});

test.describe('community, phone (375 × 812)', () => {
  test.use({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });

  test('full width with its own bar; the post popup fills the screen; the post shows in the feed', async ({
    page,
    request,
  }) => {
    const author = await register(request, 'Phone Poster');
    await signIn(page, author, '/community');
    // The site's top bars are hidden here; the community bar and the bottom tab bar stay.
    await expect(page.locator('.site-topbar')).toBeHidden();
    await expect(page.locator('.site-footer')).toBeHidden();
    await expect(page.locator('.site-community-bar')).toBeVisible();
    await expect(page.locator('.site-mobile-tabs')).toBeVisible();
    const card = await page.locator('.community-composer-launcher').boundingBox();
    expect(card?.width).toBe(375);
    const sizes = await page
      .locator('.community-composer-launcher__actions > button')
      .evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().width)));
    expect(new Set(sizes).size).toBe(1);
    if (shots) await page.screenshot({ path: `${shots}/community-feed-375.png` });

    await page.getByRole('button', { name: 'Open post composer' }).click();
    const dialog = page.getByRole('dialog');
    const box = await dialog.boundingBox();
    expect([box?.x, box?.y, box?.width, box?.height]).toEqual([0, 0, 375, 812]);
    await expect(dialog.getByText('0/2000')).toHaveCount(1);
    const text = `From the phone ${randomBytes(3).toString('hex')}`;
    await dialog.getByLabel('Share with the community').fill(text);
    // The Post button sits in the popup's header on phones.
    const post = dialog.getByRole('button', { name: 'Post', exact: true });
    const postBox = await post.boundingBox();
    expect(postBox!.y).toBeLessThan(80);
    if (shots) await page.screenshot({ path: `${shots}/community-composer-375.png` });
    await post.click();
    await expect(page.locator('.community-post').getByText(text)).toBeVisible();
    const width = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(width).toBeLessThanOrEqual(375);
  });
});

test.describe('community, desktop (1440 × 900)', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('two columns: the feed fills the width, a fixed right column; search and shortcuts above the stories', async ({
    page,
    request,
  }) => {
    const author = await register(request, 'Desk Poster');
    await signIn(page, author, '/community');
    const top = page.locator('.community-feed__top');
    await expect(top.getByRole('navigation', { name: 'Community menu' })).toBeVisible();
    await expect(top.getByRole('searchbox')).toBeVisible();
    await expect(page.locator('.site-community-chrome')).toBeHidden();
    // No left column, no "Show" / "Order" filters (fix prompt 2026-12-11, tasks 2–4).
    await expect(page.locator('.community-feed__left')).toHaveCount(0);
    await expect(page.getByLabel('Show', { exact: true })).toHaveCount(0);
    const columns = await page
      .locator('.community-feed')
      .evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').map(parseFloat));
    expect(columns).toHaveLength(2);
    // The chat panel: clamp(360px, 28vw, 440px) → 403px at 1440 (fix prompt round 2, task 3).
    expect(columns[1]).toBeGreaterThanOrEqual(400);
    expect(columns[1]).toBeLessThanOrEqual(406);
    // Exactly as tall as the screen below the header, before and after scrolling the feed.
    const fits = async () =>
      page.evaluate(() => {
        const header = document.querySelector('header.site-header')!.getBoundingClientRect();
        const right = document.querySelector('.community-feed__right')!.getBoundingClientRect();
        // `+ 0` turns -0 into 0: a sub-pixel scroll offset rounds to -0, and toEqual tells them apart.
        return [
          Math.round(right.top - header.bottom) + 0,
          Math.round(right.bottom - innerHeight) + 0,
        ];
      });
    expect(await fits()).toEqual([0, 0]);
    await page.mouse.wheel(0, 600);
    await expect.poll(fits).toEqual([0, 0]);
    const main = await page.locator('.community-feed__main').boundingBox();
    expect(main!.width).toBeGreaterThan(columns[1]! * 2);
    await page.getByRole('button', { name: 'Open post composer' }).click();
    const box = await page.getByRole('dialog').boundingBox();
    expect(box!.width).toBeLessThanOrEqual(500);
    await page.keyboard.press('Escape');
    if (shots) await page.screenshot({ path: `${shots}/community-1440.png` });
  });
});

test.describe('community, tablet (1024 × 768)', () => {
  test.use({ viewport: { width: 1024, height: 768 } });

  test('one column: the feed uses the width', async ({ page, request }) => {
    const author = await register(request, 'Tablet Poster');
    await signIn(page, author, '/community');
    await expect(page.locator('.community-feed__top')).toBeVisible();
    const columns = await page
      .locator('.community-feed')
      .evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').length);
    expect(columns).toBe(1);
    await expect(page.locator('.community-feed__right')).toBeHidden();
    const width = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(width).toBeLessThanOrEqual(1024);
    if (shots) await page.screenshot({ path: `${shots}/community-1024.png` });
  });
});
