import { Schema, model, type Types } from 'mongoose';

export interface StoryViewAttrs {
  _id: Types.ObjectId;
  storyId: Types.ObjectId;
  userId: Types.ObjectId;
  viewedAt: Date;
}

const schema = new Schema<StoryViewAttrs>(
  {
    storyId: { type: Schema.Types.ObjectId, required: true, ref: 'Story' },
    userId: { type: Schema.Types.ObjectId, required: true, ref: 'User' },
    viewedAt: { type: Date, default: Date.now },
  },
  { collection: 'story_views' },
);

schema.index({ storyId: 1, userId: 1 }, { unique: true });
schema.index({ storyId: 1, viewedAt: -1 });

export const StoryView = model<StoryViewAttrs>('StoryView', schema);
