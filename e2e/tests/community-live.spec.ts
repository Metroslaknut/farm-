import { expect, test, type Page } from '@playwright/test';
import { closeDb, grantRoles, register, signIn } from '../helpers';

/**
 * Going live from the community on a phone: Chrome's fake camera and microphone, and a stub WebRTC connection (the
 * mock video provider has no real WHIP server). Every camera track the page opens is recorded, so the test can prove
 * the camera is off after closing the popup and after ending the stream.
 */
test.use({
  viewport: { width: 375, height: 812 },
  isMobile: true,
  hasTouch: true,
  permissions: ['camera', 'microphone'],
  launchOptions: {
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
  },
});
test.afterAll(closeDb);

const shots = process.env['SCREENSHOT_DIR'];

async function stubLiveConnection(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __tracks: MediaStreamTrack[] };
    w.__tracks = [];
    const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      const stream = await real(constraints);
      w.__tracks.push(...stream.getTracks());
      return stream;
    };
    class StubPeer {
      iceGatheringState = 'complete';
      localDescription: { type: string; sdp: string } | null = null;
      private senders: { track: MediaStreamTrack; replaceTrack: () => Promise<void> }[] = [];
      addTrack(track: MediaStreamTrack) {
        this.senders.push({ track, replaceTrack: async () => undefined });
      }
      getSenders() {
        return this.senders;
      }
      async createOffer() {
        return { type: 'offer', sdp: 'v=0' };
      }
      async setLocalDescription(d: { type: string; sdp: string }) {
        this.localDescription = d;
      }
      async setRemoteDescription() {}
      addEventListener() {}
      close() {}
    }
    (window as unknown as { RTCPeerConnection: unknown }).RTCPeerConnection = StubPeer;
  });
  // The mock video provider's WHIP endpoint (https://mock.invalid/<id>/webRTC/publish).
  await page.route('https://mock.invalid/**', (route) =>
    route.fulfill({ status: 201, contentType: 'application/sdp', body: 'v=0' }),
  );
}

const liveTracks = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as { __tracks: MediaStreamTrack[] }).__tracks.map((t) => t.readyState),
  );

test('a seller goes live from the community popup and ends it; the camera is off afterwards', async ({
  page,
  request,
}) => {
  const host = await register(request, 'Live Host');
  await grantRoles(host.id, ['seller']);
  await stubLiveConnection(page);
  await signIn(page, host, '/community');

  // Opening and cancelling the popup turns the camera off again.
  await page
    .getByRole('button', { name: /Go live/ })
    .first()
    .click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Your camera')).toBeVisible();
  // Chrome's fake camera takes a few seconds to start.
  await expect.poll(() => liveTracks(page), { timeout: 20_000 }).toContain('live');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect.poll(async () => (await liveTracks(page)).every((s) => s === 'ended')).toBe(true);

  // Again, this time going live: preview, mute, title, "Go live".
  await page
    .getByRole('button', { name: /Go live/ })
    .first()
    .click();
  await expect(dialog.getByLabel('Your camera')).toBeVisible();
  await dialog.getByRole('button', { name: 'Mute' }).click({ timeout: 20_000 });
  await expect(dialog.getByRole('button', { name: 'Unmute' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await dialog.getByLabel('Title').fill('Morning milking');
  if (shots) await page.screenshot({ path: `${shots}/live-setup-375.png` });
  await dialog.getByRole('button', { name: 'Go live', exact: true }).click();

  // The host screen: full screen, on air, time running.
  await expect(page).toHaveURL(/\/live\/host$/);
  const air = page.locator('.live-host-air--on');
  await expect(air).toBeVisible();
  expect(await air.boundingBox()).toEqual({ x: 0, y: 0, width: 375, height: 812 });
  await expect(air.getByRole('timer')).toHaveText(/^\d+:\d\d$/);
  await expect(air.getByText('Morning milking')).toBeVisible();
  if (shots) await page.screenshot({ path: `${shots}/live-host-375.png` });

  // End, with a confirmation.
  // Muted in the popup: still muted on air.
  await expect(air.getByRole('button', { name: 'Unmute' })).toHaveAttribute('aria-pressed', 'true');
  await air.getByRole('button', { name: 'End stream' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'End stream' }).click();
  await expect(air).toHaveCount(0);
  await expect.poll(async () => (await liveTracks(page)).every((s) => s === 'ended')).toBe(true);
});

test('someone who may not host is told why, and the camera is never asked for', async ({
  page,
  request,
}) => {
  const member = await register(request, 'Not A Host');
  await stubLiveConnection(page);
  await signIn(page, member, '/community');
  await page
    .getByRole('button', { name: /Go live/ })
    .first()
    .click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('link', { name: /farm-owner/ })).toBeVisible();
  await expect(dialog.getByRole('link', { name: /seller/i })).toBeVisible();
  expect(await liveTracks(page)).toEqual([]);
});

test('a video is checked before uploading, uploads with progress, and is posted to the feed', async ({
  page,
  request,
}) => {
  const author = await register(request, 'Video Poster');
  await signIn(page, author, '/community');
  await page.getByRole('button', { name: 'Open post composer' }).click();
  const dialog = page.getByRole('dialog');
  const input = page.locator('input[type=file][accept="video/*"]');

  // Not a video the platform takes: refused before anything is sent.
  await input.setInputFiles({
    name: 'notes.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('hi'),
  });
  await expect(dialog.getByRole('alert')).toBeVisible();
  await expect(dialog.locator('.community-composer__item')).toHaveCount(0);

  // A small MP4: uploads (mock provider), then the post goes out with it.
  await input.setInputFiles({
    name: 'calf.mp4',
    mimeType: 'video/mp4',
    buffer: Buffer.alloc(2048, 1),
  });
  await expect(dialog.locator('.community-composer__item')).toHaveCount(1);
  await expect(dialog.getByText(/Video is processing|Ready to post/)).toBeVisible({
    timeout: 20_000,
  });
  const text = `New calf video ${Date.now()}`;
  await dialog.getByLabel('Share with the community').fill(text);
  await dialog.getByRole('button', { name: 'Post', exact: true }).click();
  const post = page.locator('.community-post', { hasText: text });
  await expect(post).toBeVisible();
  await expect(post.locator('video')).toHaveCount(1);
});
