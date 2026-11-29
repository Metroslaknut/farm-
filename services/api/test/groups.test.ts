import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Group, GroupMember, Post } from '../src/models';
import { createUser, startHarness, type Session, type TestHarness } from './helpers';

const API = '/api/v1';

let h: TestHarness;
let owner: Session;
let member: Session;
let outsider: Session;

beforeAll(async () => {
  h = await startHarness();
  [owner, member, outsider] = await Promise.all([
    createUser(h.app),
    createUser(h.app),
    createUser(h.app),
  ]);
});

afterAll(async () => {
  await h.stop();
});

const createGroup = async (
  session: Session,
  options: { visibility?: 'public' | 'private'; requirePostApproval?: boolean } = {},
) => {
  const response = await request(h.app)
    .post(`${API}/groups`)
    .set(session.auth)
    .send({
      name: `Livestock group ${Math.random().toString(36).slice(2, 8)}`,
      description: 'A place to share livestock knowledge.',
      rules: ['Be respectful'],
      ...options,
    });
  expect(response.status, JSON.stringify(response.body)).toBe(201);
  return response.body.group as {
    id: string;
    memberCount: number;
    viewer: { member: boolean; role: string | null };
    [key: string]: unknown;
  };
};

const join = (session: Session, groupId: string) =>
  request(h.app).post(`${API}/groups/${groupId}/join`).set(session.auth);

describe('community groups', () => {
  it('creates a public group, scopes group posts, and requires membership to interact', async () => {
    const group = await createGroup(owner);
    expect(group).toMatchObject({
      memberCount: 1,
      viewer: { member: true, role: 'owner' },
    });
    expect(
      await GroupMember.exists({ groupId: group.id, userId: owner.id, role: 'owner' }),
    ).toBeTruthy();

    const discovery = await request(h.app).get(`${API}/groups`);
    expect(discovery.status).toBe(200);
    expect(discovery.body.items.map((item: { id: string }) => item.id)).toContain(group.id);

    const created = await request(h.app)
      .post(`${API}/groups/${group.id}/posts`)
      .set(owner.auth)
      .send({ body: 'A group-only post' });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const postId = created.body.post.id as string;
    expect(created.body.post.group).toMatchObject({ id: group.id });
    expect(await Post.exists({ _id: postId, groupId: group.id })).toBeTruthy();

    const publicFeed = await request(h.app).get(`${API}/groups/${group.id}/posts`);
    expect(publicFeed.body.items.map((item: { id: string }) => item.id)).toContain(postId);
    const personalFeed = await request(h.app).get(`${API}/posts/public`);
    expect(personalFeed.body.items.map((item: { id: string }) => item.id)).not.toContain(postId);

    const outsiderRead = await request(h.app).get(`${API}/posts/${postId}`).set(outsider.auth);
    expect(outsiderRead.status).toBe(200);
    const outsiderReaction = await request(h.app)
      .post(`${API}/posts/${postId}/reactions`)
      .set(outsider.auth)
      .send({ type: 'like' });
    expect(outsiderReaction.status).toBe(404);

    const joined = await join(member, group.id);
    expect(joined.status).toBe(200);
    expect(joined.body.group.viewer).toMatchObject({ member: true, role: 'member' });
    expect((await Group.findById(group.id))?.memberCount).toBe(2);
    const memberReaction = await request(h.app)
      .post(`${API}/posts/${postId}/reactions`)
      .set(member.auth)
      .send({ type: 'like' });
    expect(memberReaction.status).toBe(200);

    expect(
      (await request(h.app).delete(`${API}/groups/${group.id}/membership`).set(owner.auth)).status,
    ).toBe(409);
    expect(
      (await request(h.app).delete(`${API}/groups/${group.id}/membership`).set(member.auth)).status,
    ).toBe(204);
    expect((await Group.findById(group.id))?.memberCount).toBe(1);
  });

  it('hides private group content until membership is approved', async () => {
    const group = await createGroup(owner, { visibility: 'private' });
    const requestJoin = await join(member, group.id);
    expect(requestJoin.status).toBe(200);
    expect(requestJoin.body.group.viewer).toMatchObject({ member: false, state: 'pending' });

    expect((await request(h.app).get(`${API}/groups/${group.id}`).set(member.auth)).status).toBe(
      200,
    );
    expect(
      (await request(h.app).get(`${API}/groups/${group.id}/posts`).set(member.auth)).status,
    ).toBe(404);
    expect((await request(h.app).get(`${API}/groups/${group.id}`).set(outsider.auth)).status).toBe(
      404,
    );

    const approve = await request(h.app)
      .post(`${API}/groups/${group.id}/members/${member.id}/approve`)
      .set(owner.auth);
    expect(approve.status).toBe(200);
    expect(approve.body.group.viewer).toMatchObject({ member: true, role: 'owner' });
    expect((await Group.findById(group.id))?.memberCount).toBe(2);
    expect(
      (await request(h.app).get(`${API}/groups/${group.id}/posts`).set(member.auth)).status,
    ).toBe(200);
  });

  it('keeps moderated group posts out of feeds until an owner approves them', async () => {
    const group = await createGroup(owner, { requirePostApproval: true });
    await join(member, group.id);
    const created = await request(h.app)
      .post(`${API}/groups/${group.id}/posts`)
      .set(member.auth)
      .send({ body: 'Needs moderator approval' });
    expect(created.status).toBe(201);
    const postId = created.body.post.id as string;
    expect(created.body.post.groupPostState).toBe('pending');
    expect((await Post.findById(postId))?.groupPostState).toBe('pending');

    const memberFeed = await request(h.app).get(`${API}/groups/${group.id}/posts`).set(member.auth);
    expect(memberFeed.body.items.map((post: { id: string }) => post.id)).toContain(postId);
    const outsiderFeed = await request(h.app).get(`${API}/groups/${group.id}/posts`);
    expect(outsiderFeed.body.items.map((post: { id: string }) => post.id)).not.toContain(postId);

    const pending = await request(h.app)
      .get(`${API}/groups/${group.id}/pending-posts`)
      .set(owner.auth);
    expect(pending.body.items.map((post: { id: string }) => post.id)).toContain(postId);
    expect(
      (
        await request(h.app)
          .post(`${API}/groups/${group.id}/posts/${postId}/approve`)
          .set(owner.auth)
      ).status,
    ).toBe(204);
    expect((await Post.findById(postId))?.groupPostState).toBe('approved');
    const visible = await request(h.app).get(`${API}/groups/${group.id}/posts`);
    expect(visible.body.items.map((post: { id: string }) => post.id)).toContain(postId);
  });

  it('does not let ordinary members approve requests or change group roles', async () => {
    const group = await createGroup(owner, { visibility: 'private' });
    await join(member, group.id);
    expect(
      (
        await request(h.app)
          .post(`${API}/groups/${group.id}/members/${member.id}/approve`)
          .set(owner.auth)
      ).status,
    ).toBe(200);
    await join(outsider, group.id);
    const denied = await request(h.app)
      .post(`${API}/groups/${group.id}/members/${outsider.id}/approve`)
      .set(member.auth);
    expect(denied.status).toBe(403);
    expect(
      await GroupMember.exists({ groupId: group.id, userId: outsider.id, state: 'pending' }),
    ).toBeTruthy();

    const archived = await request(h.app)
      .post(`${API}/groups/${group.id}/archive`)
      .set(member.auth);
    expect(archived.status).toBe(403);
    expect((await Group.findById(group.id))?.status).toBe('active');
  });
});
