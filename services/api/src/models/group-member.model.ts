import { Schema, model, type HydratedDocument, type Types } from 'mongoose';
import {
  GROUP_MEMBER_ROLES,
  GROUP_MEMBER_STATES,
  type GroupMemberRole,
  type GroupMemberState,
} from '@farmplus/shared-types';

export interface GroupMemberAttrs {
  _id: Types.ObjectId;
  groupId: Types.ObjectId;
  userId: Types.ObjectId;
  role: GroupMemberRole;
  state: GroupMemberState;
  joinedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const schema = new Schema<GroupMemberAttrs>(
  {
    groupId: { type: Schema.Types.ObjectId, required: true, ref: 'Group' },
    userId: { type: Schema.Types.ObjectId, required: true, ref: 'User' },
    role: { type: String, enum: GROUP_MEMBER_ROLES, default: 'member' },
    state: { type: String, enum: GROUP_MEMBER_STATES, default: 'pending' },
    joinedAt: { type: Date, default: Date.now },
  },
  { timestamps: true, collection: 'community_group_members' },
);

schema.index({ groupId: 1, userId: 1 }, { unique: true });
schema.index({ groupId: 1, state: 1, createdAt: 1, _id: 1 });
schema.index({ userId: 1, state: 1, createdAt: -1 });

export type GroupMemberDoc = HydratedDocument<GroupMemberAttrs>;
export const GroupMember = model<GroupMemberAttrs>('GroupMember', schema);
