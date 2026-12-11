import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Farm, FarmMember, Follow, Notification, User } from '../src/models';
import { createUser, startHarness, type Session, type TestHarness } from './helpers';

/** Friends = mutual follows: search, friend requests, decline, notifications (community fix prompt round 2, task 7). */
let h: TestHarness;
const API = '/api/v1';

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h.stop();
});

const get = (s: Session, path: string) => request(h.app).get(`${API}${path}`).set(s.auth);
const send = (method: 'post' | 'delete', s: Session, path: string, body?: object) =>
  request(h.app)[method](`${API}${path}`).set(s.auth).send(body);
const named = async (displayName: string) => {
  const s = await createUser(h.app);
  await User.updateOne({ _id: s.id }, { displayName });
  return s;
};
type Found = { id: string; relationship: string; [key: string]: unknown };
const search = async (s: Session, q: string): Promise<{ items: Found[] }> =>
  (await get(s, `/users/search?q=${encodeURIComponent(q)}`)).body;

describe('add-friend search', () => {
  it('finds people by name (Thai too) or by a farm they own, with public fields and the relationship', async () => {
    const tag = `ทดสอบ${Date.now()}`;
    const me = await named(`ผู้ค้น ${tag}`);
    const somchai = await named(`สมชาย ${tag}`);
    const farmer = await named('Owner Without Matching Name');
    const farm = await Farm.create({
      name: `ฟาร์มวัว ${tag}`,
      createdBy: farmer.id,
      location: { province: 'เชียงใหม่', address: 'secret street 1' },
    });
    await FarmMember.create({ farmId: farm._id, userId: farmer.id, role: 'owner' });

    const res = await search(me, tag);
    const ids = res.items.map((i: { id: string }) => i.id);
    expect(ids).toEqual(expect.arrayContaining([somchai.id, farmer.id]));
    expect(ids).not.toContain(me.id); // never yourself
    const byFarm = res.items.find((i: { id: string }) => i.id === farmer.id);
    expect(byFarm).toMatchObject({
      farmName: `ฟาร์มวัว ${tag}`,
      province: 'เชียงใหม่',
      relationship: 'none',
    });
    // Public fields only.
    for (const item of res.items)
      expect(Object.keys(item).sort()).toEqual(
        ['avatarUrl', 'displayName', 'farmName', 'id', 'province', 'relationship'].sort(),
      );
    expect(JSON.stringify(res)).not.toMatch(/@|secret street|email|phone/);
  });

  it('never matches e-mail or phone, needs 2 characters and escapes regex characters', async () => {
    const me = await createUser(h.app);
    const other = await createUser(h.app);
    expect((await search(me, other.email)).items).toEqual([]);
    expect((await get(me, '/users/search?q=a')).status).toBe(400);
    expect((await get(me, '/users/search')).status).toBe(400);
    expect((await get(me, `/users/search?q=${encodeURIComponent('.*')}`)).status).toBe(200);
    expect((await search(me, '.*')).items).toEqual([]);
    expect((await request(h.app).get(`${API}/users/search?q=test`)).status).toBe(401);
  });

  it('leaves out suspended people and both sides of a chat block', async () => {
    const tag = `blk${Date.now()}`;
    const a = await named(`A ${tag}`);
    const b = await named(`B ${tag}`);
    const banned = await named(`C ${tag}`);
    await User.updateOne({ _id: banned.id }, { status: 'suspended' });
    // A and B become friends, chat, and A blocks B.
    await send('post', a, `/users/${b.id}/follow`);
    await send('post', b, `/users/${a.id}/follow`);
    const conv = await send('post', a, '/conversations/direct', { userId: b.id });
    expect(conv.status, JSON.stringify(conv.body)).toBeLessThan(300);
    expect((await search(a, tag)).items.map((i: { id: string }) => i.id)).toEqual([b.id]);
    expect(
      (await send('post', a, `/conversations/${conv.body.conversation.id}/block`)).status,
    ).toBeLessThan(300);
    expect((await search(a, tag)).items).toEqual([]);
    expect((await search(b, tag)).items.map((i: { id: string }) => i.id)).not.toContain(a.id);
  });
});

describe('friend requests (mutual follows)', () => {
  it('follow → request with a notification → follow back = friends, both notified the right way', async () => {
    const tag = `fr${Date.now()}`;
    const a = await named(`A ${tag}`);
    const b = await named(`B ${tag}`);
    expect((await search(a, `B ${tag}`)).items[0]?.relationship).toBe('none');

    await send('post', a, `/users/${b.id}/follow`);
    expect((await search(a, `B ${tag}`)).items[0]?.relationship).toBe('requested');
    expect((await search(b, `A ${tag}`)).items[0]?.relationship).toBe('incoming');
    const requests = (await get(b, '/users/me/friend-requests')).body;
    expect(requests.total).toBe(1);
    expect(requests.items[0].user).toEqual({ id: a.id, displayName: `A ${tag}`, avatarUrl: null });
    expect(await Notification.exists({ userId: b.id, type: 'social.follower_new' })).toBeTruthy();
    expect((await get(b, `/users/${a.id}/profile`)).body).toMatchObject({
      isFollowing: false,
      followsYou: true,
    });

    // Accept = follow back.
    await send('post', b, `/users/${a.id}/follow`);
    expect((await search(a, `B ${tag}`)).items[0]?.relationship).toBe('friend');
    expect((await get(b, '/users/me/friend-requests')).body.total).toBe(0);
    expect(
      await Notification.exists({ userId: a.id, type: 'social.friend_accepted' }),
    ).toBeTruthy();
    expect(
      (await get(a, '/users/me/friends')).body.items.map((f: { id: string }) => f.id),
    ).toContain(b.id);
    expect(
      (await get(b, '/users/me/friends')).body.items.map((f: { id: string }) => f.id),
    ).toContain(a.id);
    // Friends can start a chat.
    expect((await send('post', a, '/conversations/direct', { userId: b.id })).status).toBeLessThan(
      300,
    );

    // Unfriend = unfollow: no longer friends.
    await send('delete', a, `/users/${b.id}/follow`);
    expect((await search(a, `B ${tag}`)).items[0]?.relationship).toBe('incoming');
  });

  it('decline hides the request (their follow stays); following twice creates no second request; not yourself', async () => {
    const a = await createUser(h.app);
    const b = await createUser(h.app);
    await send('post', a, `/users/${b.id}/follow`);
    await send('post', a, `/users/${b.id}/follow`);
    expect(await Follow.countDocuments({ followerId: a.id, followeeId: b.id })).toBe(1);
    expect((await get(b, '/users/me/friend-requests')).body.total).toBe(1);

    expect((await send('post', b, `/users/me/friend-requests/${a.id}/decline`)).status).toBe(204);
    expect((await send('post', b, `/users/me/friend-requests/${a.id}/decline`)).status).toBe(204);
    expect((await get(b, '/users/me/friend-requests')).body).toEqual({ items: [], total: 0 });
    expect(await Follow.exists({ followerId: a.id, followeeId: b.id })).toBeTruthy();

    // Declining only touches follows OF the caller: B cannot decline A's follow of someone else.
    const c = await createUser(h.app);
    await send('post', a, `/users/${c.id}/follow`);
    await send('post', b, `/users/me/friend-requests/${a.id}/decline`);
    expect((await get(c, '/users/me/friend-requests')).body.total).toBe(1);

    expect((await send('post', a, `/users/${a.id}/follow`)).status).toBe(400);
  });
});
