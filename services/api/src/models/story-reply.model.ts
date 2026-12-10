import { Schema, model, type Types } from 'mongoose';

export interface StoryReplyAttrs {
  _id: Types.ObjectId;
  storyId: Types.ObjectId;
  authorId: Types.ObjectId;
  senderId: Types.ObjectId;
  body: string;
  createdAt: Date;
}

const schema = new Schema<StoryReplyAttrs>(
  {
    storyId: { type: Schema.Types.ObjectId, required: true, ref: 'Story' },
    authorId: { type: Schema.Types.ObjectId, required: true, ref: 'User' },
    senderId: { type: Schema.Types.ObjectId, required: true, ref: 'User' },
    body: { type: String, required: true, maxlength: 500 },
    createdAt: { type: Date, default: Date.now },
  },
  { collection: 'story_replies' },
);

schema.index({ storyId: 1, createdAt: -1 });

export const StoryReply = model<StoryReplyAttrs>('StoryReply', schema);
