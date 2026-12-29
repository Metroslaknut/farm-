import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { currentStep, totpAt } from '../../services/api/src/lib/totp';
import { authed, closeDb, grantRoles, PASSWORD, register, type User } from '../helpers';
import { languageState } from '../language';

/** Two-step verification is for administrators only: everybody else signs in with the password alone. */
test.use({ storageState: languageState('th') });
test.afterAll(closeDb);

const api = () => process.env['E2E_API']!;
const CODE = /รหัสจากแอปยืนยันตัวตนหรือรหัสกู้คืน/;
const VERIFY = { name: 'ยืนยัน', exact: true };

/** E2E_SHOTS=<folder> keeps pictures of the two steps for a review. */
async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env['E2E_SHOTS'];
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: join(dir, `${name}.png`) });
}

async function firstStep(page: Page, user: User): Promise<void> {
  await page.getByLabel('อีเมลหรือเบอร์โทรศัพท์').fill(user.email);
  await page.getByLabel(/^รหัสผ่าน/).fill(PASSWORD);
  await page.getByRole('button', { name: 'เข้าสู่ระบบ', exact: true }).last().click();
}

for (const width of [375, 1280])
  test.describe(`${width}px`, () => {
    test.use({ viewport: { width, height: 800 } });

    test('an ordinary user signs in without a code', async ({ page, request }) => {
      const user = await register(request, 'Ordinary User');
      await page.goto('/farms/sign-in');
      await expect(page.getByLabel(/^รหัสผ่าน/)).toBeVisible();
      await expect(page.getByLabel(CODE)).toHaveCount(0);
      await shot(page, `sign-in-user-${width}`);
      await firstStep(page, user);
      await expect(page).toHaveURL(/\/farms(\/new)?\/?$/);
    });

    for (const [path, home] of [
      ['/farms/sign-in', /\/farms(\/new)?\/?$/],
      ['/admin/login', /\/admin\/users$/],
    ] as const)
      test(`an administrator gives a code at ${path}`, async ({ page, request }) => {
        const admin = await register(request, 'Support Admin');
        await grantRoles(admin.id, ['support']);
        const setup = await request.post(`${api()}/api/v1/auth/mfa/setup`, authed(admin));
        const secret = (await setup.json()).secret as string;
        const enabled = await request.post(`${api()}/api/v1/auth/mfa/enable`, {
          ...authed(admin),
          data: { code: totpAt(secret, currentStep()) },
        });
        expect(enabled.status(), await enabled.text()).toBe(200);
        const [recovery] = (await enabled.json()).recoveryCodes as string[];

        await page.goto(path);
        await firstStep(page, admin);
        const code = page.getByLabel(CODE);
        await expect(code).toBeFocused();
        await expect(page.getByRole('heading', { name: 'ยืนยันตัวตนผู้ดูแลระบบ' })).toBeVisible();
        await shot(page, `code-step-${path.split('/')[1]}-${width}`);
        // Touch targets matter on the phone; the desktop keeps the site's usual control height.
        const targets = [
          code,
          page.getByRole('button', VERIFY),
          page.getByRole('button', { name: 'ย้อนกลับ' }),
        ];
        if (width === 375)
          for (const target of targets)
            expect((await target.boundingBox())!.height).toBeGreaterThanOrEqual(44);
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
        ).toBeLessThanOrEqual(0);

        // A wrong code is explained at the box; the password is not asked for again.
        await code.fill('000000');
        await page.keyboard.press('Enter');
        await expect(page.getByText('รหัสยืนยันไม่ถูกต้อง')).toBeVisible();
        await expect(code).toBeFocused();
        await shot(page, `code-step-wrong-${path.split('/')[1]}-${width}`);
        await code.fill(recovery!);
        await page.keyboard.press('Enter');
        await expect(page).toHaveURL(home);
        await page.goto('/admin/users');
        await expect(page).toHaveURL(/\/admin\/users$/);
      });
  });
