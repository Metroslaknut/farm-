import { Schema, model, type HydratedDocument, type Types } from 'mongoose';
import { GROUP_VISIBILITIES, type GroupVisibility } from '@farmplus/shared-types';

export interface GroupAttrs {
  _id: Types.ObjectId;
  ownerId: Types.ObjectId;
  name: string;
  description: string;
  rules: string[];
  visibility: GroupVisibility;
  requirePostApproval: boolean;
  status: 'active' | 'archived';
  memberCount: number;
  createdAt: Date;
  updatedAt: Date;
}

const schema = new Schema<GroupAttrs>(
  {
    ownerId: { type: Schema.Types.ObjectId, required: true, ref: 'User' },
    name: { type: String, required: true, trim: true, minlength: 3, maxlength: 80 },
    description: { type: String, default: '', maxlength: 500 },
    rules: { type: [{ type: String, trim: true, maxlength: 200 }], default: [] },
    visibility: { type: String, enum: GROUP_VISIBILITIES, default: 'public' },
    requirePostApproval: { type: Boolean, default: false },
    status: { type: String, enum: ['active', 'archived'], default: 'active' },
    memberCount: { type: Number, min: 1, default: 1 },
  },
  { timestamps: true, collection: 'community_groups' },
);

schema.index({ status: 1, visibility: 1, createdAt: -1, _id: -1 });
schema.index({ ownerId: 1, status: 1, createdAt: -1 });
schema.index({ name: 1, status: 1 });

export type GroupDoc = HydratedDocument<GroupAttrs>;
export const Group = model<GroupAttrs>('Group', schema);
