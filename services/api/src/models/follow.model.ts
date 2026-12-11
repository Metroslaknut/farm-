import { Schema, model, type Types } from 'mongoose';

export interface FollowAttrs {
  _id: Types.ObjectId;
  followerId: Types.ObjectId;
  followeeId: Types.ObjectId;
  createdAt: Date;
  /** The followee declined it as a friend request (it leaves their requests; the follow itself stays). */
  declinedAt?: Date | null;
}

const schema = new Schema<FollowAttrs>(
  {
    followerId: { type: Schema.Types.ObjectId, required: true },
    followeeId: { type: Schema.Types.ObjectId, required: true },
    createdAt: { type: Date, default: Date.now },
    declinedAt: { type: Date, default: null },
  },
  { collection: 'follows' },
);
schema.index({ followerId: 1, followeeId: 1 }, { unique: true });
schema.index({ followeeId: 1, followerId: 1 });
// Friend requests: a person's followers, newest first.
schema.index({ followeeId: 1, createdAt: -1, _id: -1 });

export const Follow = model<FollowAttrs>('Follow', schema);
