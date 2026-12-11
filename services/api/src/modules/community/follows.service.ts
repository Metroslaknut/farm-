import type { Types } from 'mongoose';
import type { FollowResult, PublicAuthor, UserProfileDTO } from '@farmplus/shared-types';
import type { Actor } from '../../context';
import { badRequest, notFound } from '../../lib/errors';
import { Follow, Media, Post, User } from '../../models';
import { recordAudit } from '../../services/audit.service';
import { notify } from '../notifications/service';
import { hub } from '../realtime/hub';
import { isDuplicateKey } from './shared';

async function activeUser(id: Types.ObjectId) {
  const user = await User.findById(id).select('displayName avatarUrl status createdAt');
  // Suspended/unknown accounts have no public profile and cannot be followed.
  if (!user || user.status !== 'active') throw notFound('User not found');
  return user;
}

const followerCount = (id: Types.ObjectId) => Follow.countDocuments({ followeeId: id });

export async function follow(actor: Actor, targetId: Types.ObjectId): Promise<FollowResult> {
  if (String(targetId) === actor.userId)
    throw badRequest('You cannot follow yourself', 'CANNOT_FOLLOW_SELF');
  await activeUser(targetId);
  try {
    const res = await Follow.updateOne(
      { followerId: actor.userId, followeeId: targetId },
      { $setOnInsert: { createdAt: new Date() } },
      { upsert: true },
    );
    if (res.upsertedCount === 1) {
      await recordAudit({
        actorId: actor.userId,
        action: 'user.followed',
        targetType: 'user',
        targetId,
        ip: actor.ip,
      });
      // They already follow the caller: this follow back makes them friends (a request accepted).
      const accepted = await Follow.exists({ followerId: targetId, followeeId: actor.userId });
      const who =
        (await User.findById(actor.userId).select('displayName'))?.displayName ?? 'Someone';
      const link = `/community/users/${actor.userId}`;
      if (accepted)
        await notify({
          to: [targetId],
          exclude: [actor.userId],
          type: 'social.friend_accepted',
          params: { who, link },
          eventKey: `friend:${actor.userId}:${targetId}`,
        });
      else
        await notify({
          to: [targetId],
          exclude: [actor.userId],
          type: 'social.follower_new',
          params: { who, link },
          eventKey: `follow:${actor.userId}:${targetId}`,
        });
    }
  } catch (error) {
    if (!isDuplicateKey(error)) throw error;
  }
  return { following: true, followerCount: await followerCount(targetId) };
}

export async function unfollow(actor: Actor, targetId: Types.ObjectId): Promise<FollowResult> {
  const res = await Follow.deleteOne({ followerId: actor.userId, followeeId: targetId });
  if (res.deletedCount === 1)
    await recordAudit({
      actorId: actor.userId,
      action: 'user.unfollowed',
      targetType: 'user',
      targetId,
      ip: actor.ip,
    });
  if (res.deletedCount === 1) await hub.revalidateUser(actor.userId);
  return { following: false, followerCount: await followerCount(targetId) };
}

const MAX_FRIENDS = 200;

/**
 * "Friends" for the community chat panel: people the caller follows who follow back (mutual follows), active
 * accounts only, by name. Only the public author card (id, name, avatar) — never contact details.
 */
export async function listFriends(actor: Actor): Promise<{ items: PublicAuthor[] }> {
  const following = await Follow.find({ followerId: actor.userId })
    .sort({ _id: -1 })
    .limit(2000)
    .select('followeeId')
    .lean();
  if (following.length === 0) return { items: [] };
  const back = await Follow.find({
    followerId: { $in: following.map((f) => f.followeeId) },
    followeeId: actor.userId,
  })
    .select('followerId')
    .lean();
  const users = await User.find({ _id: { $in: back.map((b) => b.followerId) }, status: 'active' })
    .sort({ displayName: 1, _id: 1 })
    .limit(MAX_FRIENDS)
    .select('displayName avatarUrl');
  return {
    items: users.map((u) => ({
      id: String(u._id),
      displayName: u.displayName,
      avatarUrl: u.avatarUrl ?? null,
    })),
  };
}

export async function profileOf(actor: Actor, id: Types.ObjectId): Promise<UserProfileDTO> {
  const user = await activeUser(id);
  const [followers, following, posts, videos, isFollowing, followsYou] = await Promise.all([
    followerCount(id),
    Follow.countDocuments({ followerId: id }),
    // Only what anyone may see: the profile must not leak how many private / followers-only posts exist.
    Post.countDocuments({
      authorId: id,
      groupId: null,
      status: 'published',
      visibility: 'public',
    }),
    Media.countDocuments({
      ownerId: id,
      status: 'published',
      visibility: 'public',
      'processing.state': 'ready',
    }),
    Follow.exists({ followerId: actor.userId, followeeId: id }),
    Follow.exists({ followerId: id, followeeId: actor.userId }),
  ]);
  return {
    id: String(user._id),
    displayName: user.displayName,
    avatarUrl: user.avatarUrl ?? null,
    joinedAt: user.createdAt.toISOString(),
    postCount: posts,
    videoCount: videos,
    followerCount: followers,
    followingCount: following,
    isSelf: String(user._id) === actor.userId,
    isFollowing: Boolean(isFollowing),
    followsYou: Boolean(followsYou),
  };
}
