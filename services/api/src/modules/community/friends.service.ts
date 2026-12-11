import { Types } from 'mongoose';
import type {
  FriendRelationship,
  FriendRequestDTO,
  UserSearchResult,
} from '@farmplus/shared-types';
import { escapeRegex } from '@farmplus/shared-utils';
import type { Actor } from '../../context';
import { HttpError } from '../../lib/errors';
import { ChatBlock, Conversation, Farm, FarmMember, Follow, User } from '../../models';

/**
 * Friends are mutual follows (decided 2026-12-11; follow stays what feeds use). This file adds what the chat panel's
 * "Friends" tab needs around that: finding people, the people who follow you and wait for a follow back ("friend
 * requests", which you may decline: the request disappears, their follow stays), and the relationship of each person.
 */

const SEARCH_LIMIT = 20;
const SEARCH_CANDIDATES = 40;
const SEARCH_MAX_TIME_MS = 2000;
const REQUESTS_SCANNED = 500;
const REQUESTS_SHOWN = 50;

const oid = (id: string | Types.ObjectId) => new Types.ObjectId(String(id));

/** Relationship of the caller with each of `ids`. */
export async function relationships(
  me: string,
  ids: Types.ObjectId[],
): Promise<Map<string, FriendRelationship>> {
  const [mine, theirs] = await Promise.all([
    Follow.find({ followerId: me, followeeId: { $in: ids } })
      .select('followeeId')
      .lean(),
    Follow.find({ followerId: { $in: ids }, followeeId: me })
      .select('followerId')
      .lean(),
  ]);
  const iFollow = new Set(mine.map((f) => String(f.followeeId)));
  const followsMe = new Set(theirs.map((f) => String(f.followerId)));
  return new Map(
    ids.map((id) => {
      const key = String(id);
      const out = iFollow.has(key);
      const back = followsMe.has(key);
      return [key, out && back ? 'friend' : out ? 'requested' : back ? 'incoming' : 'none'];
    }),
  );
}

/** People the caller blocked, or who blocked the caller, in a person-to-person chat: they never find each other. */
async function blockedPeers(me: string): Promise<Set<string>> {
  const convs = await Conversation.find({
    kind: 'direct',
    $or: [{ buyerId: me }, { peerId: oid(me) }],
  })
    .select('_id buyerId peerId')
    .lean();
  if (!convs.length) return new Set();
  const blocks = await ChatBlock.find({ farmId: { $in: convs.map((c) => c._id) } })
    .select('farmId')
    .lean();
  const blocked = new Set(blocks.map((b) => String(b.farmId)));
  return new Set(
    convs
      .filter((c) => blocked.has(String(c._id)))
      .map((c) => (String(c.buyerId) === me ? String(c.peerId) : String(c.buyerId))),
  );
}

/** Bounded like the post search: an unanchored match may not run for long. */
async function bounded<T>(query: { maxTimeMS: (ms: number) => Promise<T> | T }): Promise<T> {
  try {
    return await query.maxTimeMS(SEARCH_MAX_TIME_MS);
  } catch (error) {
    if ((error as { code?: unknown }).code === 50)
      throw new HttpError(503, 'TIMEOUT', 'Search took too long, try a more specific term');
    throw error;
  }
}

/**
 * "Add friend" search by display name or by the name of a farm they own (case-insensitive, Thai or Latin, at least 2
 * characters — checked by the schema). Never by e-mail or phone, and only public fields come back. Active accounts
 * only; not yourself; not people on either side of a chat block.
 */
export async function searchUsers(actor: Actor, q: string): Promise<{ items: UserSearchResult[] }> {
  const me = actor.userId;
  const match = { $regex: escapeRegex(q.trim()), $options: 'i' };
  const [byName, farms, blocked] = await Promise.all([
    bounded(
      User.find({ displayName: match, status: 'active', _id: { $ne: oid(me) } })
        .select('_id')
        .limit(SEARCH_CANDIDATES)
        .lean(),
    ),
    bounded(
      Farm.find({ name: match, status: 'active' }).select('_id').limit(SEARCH_CANDIDATES).lean(),
    ),
    blockedPeers(me),
  ]);
  const farmOwners = farms.length
    ? await FarmMember.find({ farmId: { $in: farms.map((f) => f._id) }, role: 'owner' })
        .select('userId')
        .lean()
    : [];
  // Name matches first, then farm matches; each person once.
  const ordered = [
    ...new Set([...byName.map((u) => String(u._id)), ...farmOwners.map((m) => String(m.userId))]),
  ].filter((id) => id !== me && !blocked.has(id));
  if (!ordered.length) return { items: [] };

  const users = await User.find({ _id: { $in: ordered.map(oid) }, status: 'active' })
    .select('displayName avatarUrl')
    .lean();
  const byId = new Map(users.map((u) => [String(u._id), u]));
  const people = ordered.filter((id) => byId.has(id)).slice(0, SEARCH_LIMIT);

  // One farm each (the oldest they own) for "name · farm, province".
  const owned = await FarmMember.find({ userId: { $in: people.map(oid) }, role: 'owner' })
    .sort({ _id: 1 })
    .select('userId farmId')
    .lean();
  const ownedFarms = await Farm.find({ _id: { $in: owned.map((m) => m.farmId) }, status: 'active' })
    .select('name location')
    .lean();
  const farmById = new Map(ownedFarms.map((f) => [String(f._id), f]));
  const farmOf = new Map<string, (typeof ownedFarms)[number]>();
  for (const m of owned) {
    const farm = farmById.get(String(m.farmId));
    if (farm && !farmOf.has(String(m.userId))) farmOf.set(String(m.userId), farm);
  }

  const rel = await relationships(me, people.map(oid));
  return {
    items: people.map((id) => {
      const u = byId.get(id)!;
      const farm = farmOf.get(id);
      const province = (farm?.location as { province?: unknown } | undefined)?.province;
      return {
        id,
        displayName: u.displayName,
        avatarUrl: u.avatarUrl ?? null,
        farmName: farm?.name ?? null,
        province: typeof province === 'string' && province ? province : null,
        relationship: rel.get(id) ?? 'none',
      };
    }),
  };
}

/**
 * Friend requests: people who follow the caller and are not followed back, newest first, unless the caller declined
 * them. Active accounts only, not across a chat block.
 */
export async function listFriendRequests(
  actor: Actor,
): Promise<{ items: FriendRequestDTO[]; total: number }> {
  const me = actor.userId;
  const followers = await Follow.find({ followeeId: me, declinedAt: null })
    .sort({ createdAt: -1, _id: -1 })
    .limit(REQUESTS_SCANNED)
    .select('followerId createdAt')
    .lean();
  if (!followers.length) return { items: [], total: 0 };
  const [back, blocked] = await Promise.all([
    Follow.find({ followerId: me, followeeId: { $in: followers.map((f) => f.followerId) } })
      .select('followeeId')
      .lean(),
    blockedPeers(me),
  ]);
  const followedBack = new Set(back.map((f) => String(f.followeeId)));
  const waiting = followers.filter(
    (f) => !followedBack.has(String(f.followerId)) && !blocked.has(String(f.followerId)),
  );
  const users = await User.find({
    _id: { $in: waiting.map((f) => f.followerId) },
    status: 'active',
  })
    .select('displayName avatarUrl')
    .lean();
  const byId = new Map(users.map((u) => [String(u._id), u]));
  const pending = waiting.filter((f) => byId.has(String(f.followerId)));
  return {
    total: pending.length,
    items: pending.slice(0, REQUESTS_SHOWN).map((f) => {
      const u = byId.get(String(f.followerId))!;
      return {
        user: { id: String(u._id), displayName: u.displayName, avatarUrl: u.avatarUrl ?? null },
        requestedAt: f.createdAt.toISOString(),
      };
    }),
  };
}

/** Decline: the request leaves the list; their follow is untouched. Idempotent; unknown requests are a no-op. */
export async function declineFriendRequest(actor: Actor, userId: Types.ObjectId): Promise<void> {
  await Follow.updateOne(
    { followerId: userId, followeeId: actor.userId, declinedAt: null },
    { $set: { declinedAt: new Date() } },
  );
}
