import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AnimalPhoto } from '../src/models';
import { runMediaCleanup } from '../src/modules/media/cleanup.service';
import { startHarness, type TestHarness } from './helpers';
import { API } from './orders-helpers';
import { PRODUCT, createShopWorld, type ShopWorld } from './shop-fixtures';

/**
 * Shop product photos from the seller's device: the browser uploads an 800 px and a 400 px copy; the product saves
 * them as `url` / `thumbUrl`. Uploads belong to the farm, stay temporary until a product claims them, and unclaimed or
 * released uploads are deleted by the media cleanup.
 */
let h: TestHarness;
let w: ShopWorld;
beforeAll(async () => {
  // A host allowlist is set, so the test also proves uploaded photos do not need to be on it.
  h = await startHarness({ MEDIA_ALLOWED_HOSTS: 'cdn.example.test' });
  w = await createShopWorld(h);
});
afterAll(async () => {
  await h.stop();
});

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 1)]);
const WEBP = Buffer.concat([
  Buffer.from('RIFF'),
  Buffer.from([0x20, 0, 0, 0]),
  Buffer.from('WEBP'),
  Buffer.alloc(32, 2),
]);
type Seller = Awaited<ReturnType<ShopWorld['seller']>>;
const upload = (s: Seller, bytes: Buffer, who = s.user) =>
  request(h.app)
    .post(`${API}/farms/${s.farmId}/products/photos`)
    .set(who.auth)
    .set('content-type', 'application/octet-stream')
    .send(bytes);
const uploaded = async (s: Seller, bytes = WEBP) => {
  const res = await upload(s, bytes);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.url as string;
};
const keyOf = (url: string) => url.split('/').pop()!;

describe('upload', () => {
  it('stores the image under the farm as a temporary upload and serves it', async () => {
    const s = await w.seller();
    const res = await upload(s, JPEG);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body).toEqual({
      url: expect.stringMatching(/^\/api\/v1\/animal-photos\/[0-9a-f]{48}$/),
      mimeType: 'image/jpeg',
    });
    const doc = await AnimalPhoto.findOne({ key: keyOf(res.body.url) });
    expect(String(doc?.farmId)).toBe(s.farmId);
    expect(doc?.productId).toBeNull();
    expect(doc?.productExpiresAt?.getTime()).toBeGreaterThan(Date.now());
    const served = await request(h.app).get(res.body.url);
    expect(served.status).toBe(200);
    expect(served.headers['content-type']).toBe('image/jpeg');
  });

  it('refuses what is not a JPEG/PNG/WebP image, an empty body, and people who may not sell for the farm', async () => {
    const s = await w.seller();
    expect((await upload(s, Buffer.from('<svg></svg>'))).status).toBe(415);
    expect((await upload(s, Buffer.alloc(0))).status).toBe(400);
    const stranger = await w.seller('Other farm');
    expect((await upload(s, JPEG, stranger.user)).status).toBe(404);
    const viewer = await w.buyer();
    await w.addFarmMember(h.app, s.user, s.farmId, viewer, 'viewer');
    expect((await upload(s, JPEG, viewer)).status).toBe(403);
    expect(
      (await request(h.app).post(`${API}/farms/${s.farmId}/products/photos`).send(JPEG)).status,
    ).toBe(401);
  });
});

describe('saving a product with uploaded photos', () => {
  it('keeps url + thumbUrl, claims both uploads, and needs no allowed host for them', async () => {
    const s = await w.seller();
    const [big, small] = [await uploaded(s), await uploaded(s)];
    const p = await w.create(s, { photos: [{ url: big, thumbUrl: small, caption: 'Bag' }] });
    expect(p.photos).toEqual([{ url: big, thumbUrl: small, caption: 'Bag' }]);
    for (const url of [big, small]) {
      const doc = await AnimalPhoto.findOne({ key: keyOf(url) });
      expect(String(doc?.productId)).toBe(p.id);
      expect(doc?.productExpiresAt ?? null).toBeNull();
    }
    // Links still go through the allowlist.
    const link = await w.call('post', s.user, `/farms/${s.farmId}/products`, {
      ...PRODUCT,
      photos: [{ url: 'https://elsewhere.test/a.jpg' }],
    });
    expect(link.status).toBe(400);
  });

  it("another farm's upload, another product's photo, or a made-up key cannot be used", async () => {
    const s = await w.seller();
    const other = await w.seller('Other farm');
    const theirs = await uploaded(other);
    const r1 = await w.call('post', s.user, `/farms/${s.farmId}/products`, {
      ...PRODUCT,
      photos: [{ url: theirs }],
    });
    expect(r1.status).toBe(404);
    const mine = await uploaded(s);
    await w.create(s, { photos: [{ url: mine }] });
    const r2 = await w.call('post', s.user, `/farms/${s.farmId}/products`, {
      ...PRODUCT,
      photos: [{ url: mine }],
    });
    expect(r2.status).toBe(404); // already claimed by the first product
    const r3 = await w.call('post', s.user, `/farms/${s.farmId}/products`, {
      ...PRODUCT,
      photos: [{ url: `/api/v1/animal-photos/${'a'.repeat(48)}` }],
    });
    expect(r3.status).toBe(404);
    const r4 = await w.call('post', s.user, `/farms/${s.farmId}/products`, {
      ...PRODUCT,
      photos: [{ url: mine, thumbUrl: 'http://insecure.test/a.jpg' }],
    });
    expect(r4.status).toBe(400);
  });

  it('an edit that drops a photo releases it; the cleanup deletes released and never-used uploads only', async () => {
    const s = await w.seller();
    const [keep, drop, never] = [await uploaded(s), await uploaded(s), await uploaded(s)];
    const p = await w.create(s, { photos: [{ url: keep }, { url: drop }] });
    const edit = await w.call('patch', s.user, `/farms/${s.farmId}/products/${p.id}`, {
      photos: [{ url: keep }],
    });
    expect(edit.status, JSON.stringify(edit.body)).toBe(200);
    expect((await AnimalPhoto.findOne({ key: keyOf(drop) }))?.productId ?? null).toBeNull();
    // `never` expires after a day; run the cleanup as if a day had passed.
    const later = new Date(Date.now() + 25 * 60 * 60_000);
    const report = await runMediaCleanup({ env: h.env, video: h.video }, later);
    expect(report.productPhotosDeleted).toBeGreaterThanOrEqual(2);
    expect(await AnimalPhoto.exists({ key: keyOf(drop) })).toBeNull();
    expect(await AnimalPhoto.exists({ key: keyOf(never) })).toBeNull();
    expect(await AnimalPhoto.exists({ key: keyOf(keep) })).not.toBeNull();
  });
});
