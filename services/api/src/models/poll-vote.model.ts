import { Schema, model, type Types } from 'mongoose';

export interface PollVoteAttrs {
  _id: Types.ObjectId;
  postId: Types.ObjectId;
  userId: Types.ObjectId;
  optionId?: string;
  optionIds: string[];
  createdAt: Date;
}

const schema = new Schema<PollVoteAttrs>(
  {
    postId: { type: Schema.Types.ObjectId, required: true, ref: 'Post' },
    userId: { type: Schema.Types.ObjectId, required: true, ref: 'User' },
    optionId: { type: String },
    optionIds: { type: [String], required: true, validate: (ids: string[]) => ids.length > 0 },
    createdAt: { type: Date, default: Date.now },
  },
  { collection: 'poll_votes' },
);

schema.index({ postId: 1, userId: 1, optionId: 1 }, { unique: true });
schema.index({ postId: 1, userId: 1 }, { unique: true, name: 'poll_ballot_once' });

export const PollVote = model<PollVoteAttrs>('PollVote', schema);
