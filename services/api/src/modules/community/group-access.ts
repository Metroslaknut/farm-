import type { Types } from 'mongoose';
import type { Actor } from '../../context';
import { notFound, forbidden } from '../../lib/errors';
import { Group, GroupMember, type GroupDoc, type GroupMemberDoc } from '../../models';

export async function activeGroup(id: Types.ObjectId): Promise<GroupDoc> {
  const group = await Group.findOne({ _id: id, status: 'active' });
  if (!group) throw notFound('Group not found');
  return group;
}

export async function groupMember(
  actor: Actor,
  groupId: Types.ObjectId,
): Promise<GroupMemberDoc | null> {
  return GroupMember.findOne({ groupId, userId: actor.userId, state: 'active' });
}

export async function requireGroupMember(
  actor: Actor,
  groupId: Types.ObjectId,
): Promise<{ group: GroupDoc; member: GroupMemberDoc }> {
  const group = await activeGroup(groupId);
  const member = await groupMember(actor, groupId);
  if (!member) throw notFound('Group not found');
  return { group, member };
}

export async function requireGroupModerator(
  actor: Actor,
  groupId: Types.ObjectId,
): Promise<{ group: GroupDoc; member: GroupMemberDoc }> {
  const access = await requireGroupMember(actor, groupId);
  if (access.member.role !== 'owner' && access.member.role !== 'moderator')
    throw forbidden('Only group moderators can do this', 'GROUP_FORBIDDEN');
  return access;
}

export async function canViewGroup(
  actor: Actor | null,
  groupId: Types.ObjectId,
): Promise<{ group: GroupDoc; member: GroupMemberDoc | null }> {
  const group = await activeGroup(groupId);
  const member = actor
    ? await GroupMember.findOne({
        groupId,
        userId: actor.userId,
        state: { $in: ['active', 'pending'] },
      })
    : null;
  if (group.visibility === 'private' && !member) throw notFound('Group not found');
  return { group, member };
}
