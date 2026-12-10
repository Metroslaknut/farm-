import { Schema, model, type Types } from 'mongoose';
import { REACTION_TYPES, type ReactionType } from '@farmplus/shared-types';

export interface StoryReactionAttrs {
  _id: Types.ObjectId;
  storyId: Types.ObjectId;
  userId: Types.ObjectId;
  type: ReactionType;
  createdAt: Date;
}

const schema = new Schema<StoryReactionAttrs>(
  {
    storyId: { type: Schema.Types.ObjectId, required: true, ref: 'Story' },
    userId: { type: Schema.Types.ObjectId, required: true, ref: 'User' },
    type: { type: String, enum: REACTION_TYPES, default: 'like' },
    createdAt: { type: Date, default: Date.now },
  },
  { collection: 'story_reactions' },
);

schema.index({ storyId: 1, userId: 1 }, { unique: true });
schema.index({ userId: 1, storyId: 1 });

export const StoryReaction = model<StoryReactionAttrs>('StoryReaction', schema);
