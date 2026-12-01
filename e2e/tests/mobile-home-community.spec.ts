import { expect, test } from '@playwright/test';

/**
 * Home page on a phone = the web home page (no community feed), with a "Community" tab in the middle of the bottom bar
 * and a small community card. Desktop keeps the same home page and has no bottom bar.
 * Set SCREENSHOT_DIR to also save screenshots for the PR report.
 */
const shots = process.env['SCREENSHOT_DIR'];

test.describe('phone (375 × 812)', () => {
  test.use({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });

  test('home is the web home page; the Community tab opens the community', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    // Search (header) and the categories, including the livestock market, are on the first screen.
    await expect(page.getByRole('searchbox')).toBeInViewport();
    await expect(page.getByRole('heading', { name: 'Browse by category' })).toBeInViewport();
    await expect(
      page
        .getByRole('region', { name: 'Browse by category' })
        .getByRole('link', { name: /Livestock market/ }),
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
      'Notifications',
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
