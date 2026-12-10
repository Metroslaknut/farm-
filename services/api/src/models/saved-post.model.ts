import { Schema, model, type Types } from 'mongoose';

export interface SavedPostAttrs {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  postId: Types.ObjectId;
  createdAt: Date;
}

const schema = new Schema<SavedPostAttrs>(
  {
    userId: { type: Schema.Types.ObjectId, required: true, ref: 'User' },
    postId: { type: Schema.Types.ObjectId, required: true, ref: 'Post' },
    createdAt: { type: Date, default: Date.now },
  },
  { collection: 'saved_posts' },
);

schema.index({ userId: 1, postId: 1 }, { unique: true });
schema.index({ userId: 1, createdAt: -1, _id: -1 });

export const SavedPost = model<SavedPostAttrs>('SavedPost', schema);
