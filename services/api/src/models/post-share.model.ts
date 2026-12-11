import { Schema, model, type Types } from 'mongoose';
import { SHARE_PLATFORMS, type SharePlatform } from '@farmplus/shared-types';

/**
 * One row per (post, user, platform, UTC day) a signed-in user shared a post from the share sheet. The unique index is
 * the anti-inflation rule: sharing the same post to the same place again that day adds nothing to `shareCount`.
 * Guests' shares are not recorded or counted.
 */
export interface PostShareAttrs {
  _id: Types.ObjectId;
  postId: Types.ObjectId;
  userId: Types.ObjectId;
  platform: SharePlatform;
  /** UTC calendar day, `YYYY-MM-DD`. */
  day: string;
  createdAt: Date;
}

const schema = new Schema<PostShareAttrs>(
  {
    postId: { type: Schema.Types.ObjectId, required: true, ref: 'Post' },
    userId: { type: Schema.Types.ObjectId, required: true, ref: 'User' },
    platform: { type: String, enum: SHARE_PLATFORMS, required: true },
    day: { type: String, required: true },
    createdAt: { type: Date, default: Date.now },
  },
  { collection: 'post_shares' },
);

schema.index({ postId: 1, userId: 1, platform: 1, day: 1 }, { unique: true });

export const PostShare = model<PostShareAttrs>('PostShare', schema);
