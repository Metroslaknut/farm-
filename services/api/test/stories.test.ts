import request from 'supertest';
import { Types } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Media, Notification, Story } from '../src/models';
import { createUser, startHarness, type Session, type TestHarness } from './helpers';

const API = '/api/v1';
const IMAGE = 'https://cdn.example.test/stories/one.jpg';
let h: TestHarness;
let alice: Session;
let bob: Session;

beforeAll(async () => {
  h = await startHarness({ MEDIA_ALLOWED_HOSTS: 'cdn.example.test' });
  alice = await createUser(h.app);
  bob = await createUser(h.app);
});

afterAll(async () => {
  await h.stop();
});

const createStory = async (session: Session, visibility = 'public') => {
  const res = await request(h.app)
    .post(`${API}/stories`)
    .set(session.auth)
    .send({ visibility, items: [{ kind: 'image', url: IMAGE }] });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.story as {
    id: string;
    expiresAt: string;
    items: unknown[];
    viewer: Record<string, unknown>;
  };
};

describe('stories', () => {
  it('creates persistent 24-hour stories and exposes only public stories to guests', async () => {
    const story = await createStory(alice);
    expect(Date.parse(story.expiresAt)).toBeGreaterThan(Date.now() + 23 * 60 * 60_000);
    expect(Date.parse(story.expiresAt)).toBeLessThan(Date.now() + 25 * 60 * 60_000);
    expect(story.items[0]).toMatchObject({ kind: 'image', url: IMAGE, stickers: [] });
    expect(story.viewer).toMatchObject({ viewed: false, isAuthor: true, reacted: false });

    const publicFeed = await request(h.app).get(`${API}/stories/public`);
    expect(publicFeed.status).toBe(200);
    expect(publicFeed.body.items.map((item: { id: string }) => item.id)).toContain(story.id);
    expect(JSON.stringify(publicFeed.body)).not.toContain(alice.email);

    const privateStory = await createStory(alice, 'private');
    const guestFeed = await request(h.app).get(`${API}/stories/public`);
    expect(guestFeed.body.items.map((item: { id: string }) => item.id)).not.toContain(
      privateStory.id,
    );
    expect(
      (await request(h.app).get(`${API}/stories/${privateStory.id}`).set(bob.auth)).status,
    ).toBe(404);
  });

  it('records one view per person, changes reactions without inflating counts, and limits viewer lists to the author', async () => {
    const story = await createStory(alice);
    const firstView = await request(h.app).post(`${API}/stories/${story.id}/views`).set(bob.auth);
    const repeatedView = await request(h.app)
      .post(`${API}/stories/${story.id}/views`)
      .set(bob.auth);
    expect(firstView.body).toEqual({ viewed: true, viewCount: 1 });
    expect(repeatedView.body).toEqual({ viewed: false, viewCount: 1 });

    const reacted = await request(h.app)
      .post(`${API}/stories/${story.id}/reactions`)
      .set(bob.auth)
      .send({ type: 'love' });
    const changed = await request(h.app)
      .post(`${API}/stories/${story.id}/reactions`)
      .set(bob.auth)
      .send({ type: 'wow' });
    expect(reacted.body).toMatchObject({ reacted: true, type: 'love', reactionCount: 1 });
    expect(changed.body).toMatchObject({ reacted: true, type: 'wow', reactionCount: 1 });

    expect(
      (await request(h.app).get(`${API}/stories/${story.id}/viewers`).set(bob.auth)).status,
    ).toBe(404);
    const viewers = await request(h.app).get(`${API}/stories/${story.id}/viewers`).set(alice.auth);
    expect(viewers.body.items[0]).toMatchObject({ id: bob.id, name: expect.any(String) });
  });

  it('notifies the story owner of replies and rejects expired stories', async () => {
    const story = await createStory(alice);
    const reply = await request(h.app)
      .post(`${API}/stories/${story.id}/replies`)
      .set(bob.auth)
      .send({ body: 'Beautiful photo!' });
    expect(reply.status).toBe(201);
    expect(reply.body.reply).toMatchObject({ body: 'Beautiful photo!' });
    expect(
      await Notification.exists({ userId: alice.id, type: 'social.story_replied' }),
    ).toBeTruthy();

    await Story.updateOne({ _id: story.id }, { $set: { expiresAt: new Date(Date.now() - 1) } });
    const remaining = await request(h.app).get(`${API}/stories/public`);
    expect(remaining.body.items.map((item: { id: string }) => item.id)).not.toContain(story.id);
    expect((await request(h.app).get(`${API}/stories/${story.id}`).set(bob.auth)).status).toBe(404);
  });

  it('signs each story video once and re-uses the URL across feed requests', async () => {
    const mediaId = new Types.ObjectId();
    await Media.create({
      _id: mediaId,
      ownerId: alice.id,
      title: 'Story video',
      status: 'published',
      processing: { state: 'ready', updatedAt: new Date() },
      provider: 'mock',
      providerAssetId: `cached-story-${mediaId}`,
      declared: { filename: 'story.mp4', mimeType: 'video/mp4', sizeBytes: 1024 },
      uploadExpiresAt: new Date(Date.now() + 60_000),
    });
    const story = await Story.create({
      authorId: alice.id,
      items: [
        { kind: 'video', mediaId, durationSeconds: 5 },
        { kind: 'video', mediaId, durationSeconds: 5 },
      ],
      visibility: 'public',
      expiresAt: new Date(Date.now() + 60 * 60_000),
    });
    const sign = vi.spyOn(h.video, 'signedPlayback');
    try {
      const urls = new Set<string>();
      for (const path of ['/stories/public', '/stories', '/stories/public']) {
        const feed = await request(h.app).get(`${API}${path}`).set(bob.auth);
        expect(feed.status).toBe(200);
        const mine = feed.body.items.find((item: { id: string }) => item.id === String(story._id));
        for (const item of mine.items as { url: string }[]) urls.add(item.url);
      }
      expect(urls.size).toBe(1);
      expect(sign).toHaveBeenCalledTimes(1);
    } finally {
      sign.mockRestore();
    }
  });

  it('omits stories whose video is missing or unavailable without failing either feed', async () => {
    const missingMediaId = new Types.ObjectId();
    const hiddenMediaId = new Types.ObjectId();
    await Media.create({
      _id: hiddenMediaId,
      ownerId: alice.id,
      title: 'Hidden story video',
      status: 'hidden',
      processing: { state: 'ready', updatedAt: new Date() },
      provider: 'mock',
      providerAssetId: `hidden-story-${hiddenMediaId}`,
      declared: { filename: 'hidden.mp4', mimeType: 'video/mp4', sizeBytes: 1024 },
      uploadExpiresAt: new Date(Date.now() + 60_000),
    });
    const brokenStories = await Promise.all(
      [missingMediaId, hiddenMediaId].map(async (mediaId) => {
        const story = await Story.create({
          authorId: alice.id,
          items: [{ kind: 'video', mediaId, durationSeconds: 5 }],
          visibility: 'public',
          expiresAt: new Date(Date.now() + 60 * 60_000),
        });
        return String(story._id);
      }),
    );
    const validStory = await createStory(alice);

    for (const path of ['/stories/public', '/stories']) {
      const feed = await request(h.app).get(`${API}${path}`).set(alice.auth);
      expect(feed.status).toBe(200);
      const ids = feed.body.items.map((item: { id: string }) => item.id);
      expect(ids).toContain(validStory.id);
      for (const brokenId of brokenStories) expect(ids).not.toContain(brokenId);
    }

    for (const brokenId of brokenStories) {
      expect((await request(h.app).get(`${API}/stories/${brokenId}`).set(alice.auth)).status).toBe(
        404,
      );
    }
  });
});
