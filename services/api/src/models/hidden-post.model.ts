import { Schema, model, type Types } from 'mongoose';

export interface HiddenPostAttrs {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  postId: Types.ObjectId;
  createdAt: Date;
}

const schema = new Schema<HiddenPostAttrs>(
  {
    userId: { type: Schema.Types.ObjectId, required: true, ref: 'User' },
    postId: { type: Schema.Types.ObjectId, required: true, ref: 'Post' },
    createdAt: { type: Date, default: Date.now },
  },
  { collection: 'hidden_posts' },
);

schema.index({ userId: 1, postId: 1 }, { unique: true });

export const HiddenPost = model<HiddenPostAttrs>('HiddenPost', schema);
