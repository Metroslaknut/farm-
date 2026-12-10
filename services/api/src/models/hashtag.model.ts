import { Schema, model, type Types } from 'mongoose';

export interface HashtagAttrs {
  _id: Types.ObjectId;
  tag: string;
  postCount: number;
  lastUsedAt: Date;
}

const schema = new Schema<HashtagAttrs>(
  {
    tag: { type: String, required: true, lowercase: true, trim: true, maxlength: 60 },
    postCount: { type: Number, default: 0, min: 0 },
    lastUsedAt: { type: Date, default: Date.now },
  },
  { collection: 'hashtags' },
);

schema.index({ tag: 1 }, { unique: true });
schema.index({ postCount: -1, lastUsedAt: -1 });

export const Hashtag = model<HashtagAttrs>('Hashtag', schema);
