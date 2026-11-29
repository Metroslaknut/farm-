import { Schema, model, type Types } from 'mongoose';

export interface LiveViewerAttrs {
  _id: Types.ObjectId;
  liveSessionId: Types.ObjectId;
  userId: Types.ObjectId;
  joinedAt: Date;
  lastSeenAt: Date;
}

const schema = new Schema<LiveViewerAttrs>(
  {
    liveSessionId: { type: Schema.Types.ObjectId, required: true, ref: 'LiveSession' },
    userId: { type: Schema.Types.ObjectId, required: true, ref: 'User' },
    joinedAt: { type: Date, default: Date.now },
    lastSeenAt: { type: Date, default: Date.now },
  },
  { collection: 'live_viewers' },
);

schema.index({ liveSessionId: 1, userId: 1 }, { unique: true });
schema.index({ liveSessionId: 1, lastSeenAt: -1 });

export const LiveViewer = model<LiveViewerAttrs>('LiveViewer', schema);
