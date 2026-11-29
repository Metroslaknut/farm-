import { Types } from 'mongoose';
import type {
  CursorPage,
  GroupDTO,
  GroupMemberDTO,
  GroupMemberRole,
  GroupMemberState,
  GroupPage,
} from '@farmplus/shared-types';
import type {
  CreateGroupInput,
  GroupListQuery,
  GroupMemberQuery,
  UpdateGroupInput,
} from '@farmplus/validation';
import type { Actor } from '../../context';
import { conflict, forbidden, notFound } from '../../lib/errors';
import { Group, GroupMember, Post, User } from '../../models';
import { recordAudit } from '../../services/audit.service';
import { activeGroup, canViewGroup, groupMember, requireGroupModerator } from './group-access';
import { authorsById, decodeCursor, encodeCursor, isDuplicateKey } from './shared';
import { toPostDTOs } from './posts.service';

const escapeRegex = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

async function audited(
  actor: Actor,
  action: string,
  targetType: 'group' | 'group_member' | 'post',
  targetId: Types.ObjectId,
): Promise<void> {
  await recordAudit({
    actorId: actor.userId,
    action,
    targetType,
    targetId,
    ip: actor.ip,
  });
}

async function groupDTOs(
  actor: Actor | null,
  groups: Awaited<ReturnType<typeof Group.find>>,
): Promise<GroupDTO[]> {
  if (!groups.length) return [];
  const ids = groups.map((group) => group._id);
  const [owners, memberships] = await Promise.all([
    authorsById(groups.map((group) => group.ownerId)),
    actor
      ? GroupMember.find({ groupId: { $in: ids }, userId: actor.userId }).select(
          'groupId role state',
        )
      : Promise.resolve([]),
  ]);
  const membershipByGroup = new Map(memberships.map((member) => [String(member.groupId), member]));
  return groups.map((group) => {
    const member = membershipByGroup.get(String(group._id));
    const active = member?.state === 'active';
    const role = active ? (member.role as GroupMemberRole) : null;
    return {
      id: String(group._id),
      name: group.name,
      description: group.description,
      rules: group.rules,
      visibility: group.visibility,
      requirePostApproval: group.requirePostApproval,
      memberCount: group.memberCount,
      owner: owners.get(String(group.ownerId)) ?? {
        id: String(group.ownerId),
        displayName: 'Former member',
      },
      createdAt: group.createdAt.toISOString(),
      updatedAt: group.updatedAt.toISOString(),
      viewer: {
        member: active,
        state: (member?.state as GroupMemberState | undefined) ?? null,
        role,
        canModerate: role === 'owner' || role === 'moderator',
      },
    };
  });
}

export async function listGroups(
  actor: Actor | null,
  query: GroupListQuery,
): Promise<GroupPage<GroupDTO>> {
  const filters: Record<string, unknown>[] = [{ status: 'active' }];
  if (query.scope === 'mine') {
    if (!actor) throw forbidden('Sign in to see your groups', 'AUTH_REQUIRED');
    const memberships = await GroupMember.find({ userId: actor.userId }).select('groupId').lean();
    filters.push({ _id: { $in: memberships.map((member) => member.groupId) } });
  } else {
    filters.push({ visibility: 'public' });
  }
  if (query.q) filters.push({ name: { $regex: escapeRegex(query.q), $options: 'i' } });
  const cursor = decodeCursor(query.cursor);
  if (cursor) {
    filters.push({
      $or: [
        { createdAt: { $lt: new Date(cursor.k) } },
        { createdAt: new Date(cursor.k), _id: { $lt: cursor.id } },
      ],
    });
  }
  const rows = await Group.find({ $and: filters })
    .sort({ createdAt: -1, _id: -1 })
    .limit(query.limit + 1);
  const page = rows.slice(0, query.limit);
  const last = page.at(-1);
  const nextCursor =
    rows.length > query.limit && last
      ? encodeCursor(last.createdAt.getTime(), last._id)
      : undefined;
  return {
    items: await groupDTOs(actor, page),
    ...(nextCursor ? { nextCursor } : {}),
  };
}

export async function getGroup(actor: Actor | null, id: Types.ObjectId): Promise<GroupDTO> {
  const { group } = await canViewGroup(actor, id);
  return (await groupDTOs(actor, [group]))[0]!;
}

export async function createGroup(actor: Actor, input: CreateGroupInput): Promise<GroupDTO> {
  const group = await Group.create({ ...input, ownerId: actor.userId, memberCount: 1 });
  try {
    await GroupMember.create({
      groupId: group._id,
      userId: actor.userId,
      role: 'owner',
      state: 'active',
    });
  } catch (error) {
    await Group.deleteOne({ _id: group._id }).catch(() => undefined);
    throw error;
  }
  await audited(actor, 'group.created', 'group', group._id);
  return (await groupDTOs(actor, [group]))[0]!;
}

export async function updateGroup(
  actor: Actor,
  id: Types.ObjectId,
  input: UpdateGroupInput,
): Promise<GroupDTO> {
  const { group, member } = await requireGroupModerator(actor, id);
  if (member.role !== 'owner')
    throw forbidden('Only the group owner can change group settings', 'GROUP_FORBIDDEN');
  Object.assign(group, input);
  await group.save();
  await audited(actor, 'group.updated', 'group', id);
  return (await groupDTOs(actor, [group]))[0]!;
}

export async function archiveGroup(actor: Actor, id: Types.ObjectId): Promise<void> {
  const { group, member } = await requireGroupModerator(actor, id);
  if (member.role !== 'owner')
    throw forbidden('Only the group owner can archive it', 'GROUP_FORBIDDEN');
  group.status = 'archived';
  await group.save();
  await audited(actor, 'group.archived', 'group', id);
}

export async function joinGroup(actor: Actor, id: Types.ObjectId): Promise<GroupDTO> {
  const group = await activeGroup(id);
  const state = group.visibility === 'public' ? 'active' : 'pending';
  let member = await GroupMember.findOne({ groupId: id, userId: actor.userId });
  if (member) {
    if (member.state === 'active' || member.state === 'pending')
      return (await groupDTOs(actor, [group]))[0]!;
    member.state = state;
    member.role = 'member';
    member.joinedAt = new Date();
    await member.save();
    if (state === 'active') await Group.updateOne({ _id: id }, { $inc: { memberCount: 1 } });
  } else {
    try {
      member = await GroupMember.create({
        groupId: id,
        userId: actor.userId,
        role: 'member',
        state,
      });
      if (state === 'active') await Group.updateOne({ _id: id }, { $inc: { memberCount: 1 } });
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
      member = await GroupMember.findOne({ groupId: id, userId: actor.userId });
      if (!member) throw error;
    }
  }
  await audited(
    actor,
    state === 'active' ? 'group.joined' : 'group.join_requested',
    'group_member',
    member._id,
  );
  const refreshed = await activeGroup(id);
  return (await groupDTOs(actor, [refreshed]))[0]!;
}

export async function leaveGroup(actor: Actor, id: Types.ObjectId): Promise<void> {
  const group = await activeGroup(id);
  const member = await GroupMember.findOne({ groupId: id, userId: actor.userId, state: 'active' });
  if (!member) return;
  if (member.role === 'owner')
    throw conflict(
      'Transfer ownership or archive the group before leaving',
      'GROUP_OWNER_CANNOT_LEAVE',
    );
  await GroupMember.deleteOne({ _id: member._id });
  await Group.updateOne({ _id: group._id, memberCount: { $gt: 1 } }, { $inc: { memberCount: -1 } });
  await audited(actor, 'group.left', 'group_member', member._id);
}

export async function listMembers(
  actor: Actor,
  id: Types.ObjectId,
  query: GroupMemberQuery,
): Promise<CursorPage<GroupMemberDTO>> {
  const group = await activeGroup(id);
  const member = await groupMember(actor, id);
  if (query.state === 'pending' && (!member || !['owner', 'moderator'].includes(member.role)))
    throw notFound('Group not found');
  if (group.visibility === 'private' && !member) throw notFound('Group not found');
  const filter: Record<string, unknown> = { groupId: id, state: query.state };
  const cursor = decodeCursor(query.cursor);
  if (cursor) filter._id = { $gt: cursor.id };
  const rows = await GroupMember.find(filter)
    .sort({ _id: 1 })
    .limit(query.limit + 1);
  const page = rows.slice(0, query.limit);
  const authors = await authorsById(page.map((item) => item.userId));
  const last = page.at(-1);
  const nextCursor =
    rows.length > query.limit && last
      ? encodeCursor(last.createdAt.getTime(), last._id)
      : undefined;
  return {
    items: page.map((item) => ({
      user: authors.get(String(item.userId)) ?? {
        id: String(item.userId),
        displayName: 'Former member',
      },
      role: item.role,
      state: item.state,
      joinedAt: item.joinedAt.toISOString(),
    })),
    ...(nextCursor ? { nextCursor } : {}),
  };
}

export async function reviewMembership(
  actor: Actor,
  id: Types.ObjectId,
  userId: Types.ObjectId,
  decision: 'approve' | 'reject',
): Promise<GroupDTO> {
  await requireGroupModerator(actor, id);
  const member = await GroupMember.findOne({ groupId: id, userId, state: 'pending' });
  if (!member) throw notFound('Membership request not found');
  member.state = decision === 'approve' ? 'active' : 'rejected';
  if (decision === 'approve') member.joinedAt = new Date();
  await member.save();
  if (decision === 'approve') await Group.updateOne({ _id: id }, { $inc: { memberCount: 1 } });
  await audited(actor, `group.membership_${decision}d`, 'group_member', member._id);
  return getGroup(actor, id);
}

export async function setMemberRole(
  actor: Actor,
  id: Types.ObjectId,
  userId: Types.ObjectId,
  role: Exclude<GroupMemberRole, 'owner'>,
): Promise<void> {
  const { group, member: actorMember } = await requireGroupModerator(actor, id);
  if (actorMember.role !== 'owner')
    throw forbidden('Only the group owner can change moderator roles', 'GROUP_FORBIDDEN');
  const target = await GroupMember.findOne({ groupId: id, userId, state: 'active' });
  if (!target || target.role === 'owner') throw notFound('Group member not found');
  target.role = role;
  await target.save();
  await audited(actor, 'group.member_role_changed', 'group_member', target._id);
  void group;
}

export async function removeMember(
  actor: Actor,
  id: Types.ObjectId,
  userId: Types.ObjectId,
): Promise<void> {
  const { member: actorMember } = await requireGroupModerator(actor, id);
  const target = await GroupMember.findOne({ groupId: id, userId, state: 'active' });
  if (!target || target.role === 'owner') throw notFound('Group member not found');
  if (actorMember.role !== 'owner' && target.role === 'moderator')
    throw forbidden('Only the group owner can remove a moderator', 'GROUP_FORBIDDEN');
  await GroupMember.deleteOne({ _id: target._id });
  await Group.updateOne({ _id: id, memberCount: { $gt: 1 } }, { $inc: { memberCount: -1 } });
  await audited(actor, 'group.member_removed', 'group_member', target._id);
}

export async function listGroupPosts(
  actor: Actor | null,
  id: Types.ObjectId,
  limit: number,
  rawCursor?: string,
): Promise<CursorPage<Awaited<ReturnType<typeof toPostDTOs>>[number]>> {
  const { group, member } = await canViewGroup(actor, id);
  if (group.visibility === 'private' && member?.state !== 'active')
    throw notFound('Group not found');
  const cursor = decodeCursor(rawCursor);
  const filters: Record<string, unknown>[] = [
    { groupId: id, groupPostState: 'approved', status: 'published', publicationState: 'published' },
  ];
  if (actor && member) {
    filters[0] = {
      $or: [
        filters[0],
        { groupId: id, authorId: actor.userId, groupPostState: { $in: ['pending', 'rejected'] } },
      ],
    };
  }
  if (cursor) {
    filters.push({
      $or: [
        { createdAt: { $lt: new Date(cursor.k) } },
        { createdAt: new Date(cursor.k), _id: { $lt: cursor.id } },
      ],
    });
  }
  const rows = await Post.find({ $and: filters })
    .sort({ createdAt: -1, _id: -1 })
    .limit(limit + 1);
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  const nextCursor =
    rows.length > limit && last ? encodeCursor(last.createdAt.getTime(), last._id) : undefined;
  return { items: await toPostDTOs(actor, page), ...(nextCursor ? { nextCursor } : {}) };
}

export async function listPendingGroupPosts(
  actor: Actor,
  id: Types.ObjectId,
  limit: number,
  rawCursor?: string,
): Promise<CursorPage<Awaited<ReturnType<typeof toPostDTOs>>[number]>> {
  await requireGroupModerator(actor, id);
  const cursor = decodeCursor(rawCursor);
  const filter: Record<string, unknown> = {
    groupId: id,
    groupPostState: 'pending',
    status: 'published',
  };
  if (cursor)
    filter.$or = [
      { createdAt: { $lt: new Date(cursor.k) } },
      { createdAt: new Date(cursor.k), _id: { $lt: cursor.id } },
    ];
  const rows = await Post.find(filter)
    .sort({ createdAt: -1, _id: -1 })
    .limit(limit + 1);
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  const nextCursor =
    rows.length > limit && last ? encodeCursor(last.createdAt.getTime(), last._id) : undefined;
  return { items: await toPostDTOs(actor, page), ...(nextCursor ? { nextCursor } : {}) };
}

export async function reviewGroupPost(
  actor: Actor,
  id: Types.ObjectId,
  postId: Types.ObjectId,
  decision: 'approve' | 'reject',
): Promise<void> {
  await requireGroupModerator(actor, id);
  const post = await Post.findOne({ _id: postId, groupId: id, groupPostState: 'pending' });
  if (!post) throw notFound('Pending group post not found');
  post.groupPostState = decision === 'approve' ? 'approved' : 'rejected';
  await post.save();
  await audited(actor, `group.post_${decision}d`, 'post', post._id);
}
