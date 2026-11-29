import { Schema, model, type Types } from 'mongoose';

export interface LiveCommentAttrs {
  _id: Types.ObjectId;
  liveSessionId: Types.ObjectId;
  authorId: Types.ObjectId;
  body: string;
  createdAt: Date;
}

const schema = new Schema<LiveCommentAttrs>(
  {
    liveSessionId: { type: Schema.Types.ObjectId, required: true, ref: 'LiveSession' },
    authorId: { type: Schema.Types.ObjectId, required: true, ref: 'User' },
    body: { type: String, required: true, maxlength: 300 },
    createdAt: { type: Date, default: Date.now },
  },
  { collection: 'live_comments' },
);

schema.index({ liveSessionId: 1, createdAt: -1, _id: -1 });

export const LiveComment = model<LiveCommentAttrs>('LiveComment', schema);
