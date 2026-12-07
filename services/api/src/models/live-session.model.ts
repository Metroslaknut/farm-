import { Schema, model, type HydratedDocument, type Types } from 'mongoose';
import {
  CONTENT_STATUSES,
  LIVE_ACCESS,
  LIVE_RECORDING_STATUSES,
  LIVE_STATES,
  type ContentStatus,
  type LiveAccess,
  type LiveRecordingStatus,
  type LiveState,
} from '@farmplus/shared-types';
import { moderationDefinition, type ModerationEntryAttrs } from './post.model';

export const ACTIVE_LIVE_STATES: LiveState[] = ['created', 'scheduled', 'live', 'interrupted'];

export interface LiveSessionAttrs {
  _id: Types.ObjectId;
  hostId: Types.ObjectId;
  title: string;
  description?: string | null;
  thumbnailUrl?: string | null;
  thumbnailPhotoKey?: string | null;
  access: LiveAccess;
  mode: 'rtmps' | 'whip';
  state: LiveState;
  /** Moderation status. The stream key is NOT stored here: it is re-read from the provider for the host on request. */
  status: ContentStatus;
  provider: string;
  providerInputId: string;
  scheduledFor?: Date | null;
  startedAt?: Date | null;
  endedAt?: Date | null;
  endReason?: 'host' | 'moderator' | 'timeout' | 'provider' | null;
  lastDisconnectedAt?: Date | null;
  viewerCount: number;
  peakViewerCount: number;
  recordingStatus: LiveRecordingStatus;
  replayVideoId?: Types.ObjectId | null;
  moderation: ModerationEntryAttrs[];
  createdAt: Date;
  updatedAt: Date;
}

const schema = new Schema<LiveSessionAttrs>(
  {
    hostId: { type: Schema.Types.ObjectId, required: true, ref: 'User' },
    title: { type: String, required: true, maxlength: 120 },
    description: { type: String, default: null, maxlength: 500 },
    thumbnailUrl: { type: String, default: null },
    thumbnailPhotoKey: { type: String, default: null },
    access: { type: String, enum: LIVE_ACCESS, default: 'public' },
    mode: { type: String, enum: ['rtmps', 'whip'], default: 'rtmps' },
    state: { type: String, enum: LIVE_STATES, default: 'created' },
    status: { type: String, enum: CONTENT_STATUSES, default: 'published' },
    provider: { type: String, required: true },
    providerInputId: { type: String, required: true },
    scheduledFor: { type: Date, default: null },
    startedAt: { type: Date, default: null },
    endedAt: { type: Date, default: null },
    endReason: {
      type: String,
      enum: ['host', 'moderator', 'timeout', 'provider', null],
      default: null,
    },
    lastDisconnectedAt: { type: Date, default: null },
    viewerCount: { type: Number, default: 0, min: 0 },
    peakViewerCount: { type: Number, default: 0, min: 0 },
    recordingStatus: { type: String, enum: LIVE_RECORDING_STATUSES, default: 'none' },
    replayVideoId: { type: Schema.Types.ObjectId, ref: 'Media', default: null },
    moderation: { type: [moderationDefinition], default: [] },
  },
  { timestamps: true, collection: 'live_sessions' },
);

schema.index({ state: 1, status: 1, createdAt: -1, _id: -1 });
schema.index({ hostId: 1, createdAt: -1 });
schema.index({ provider: 1, providerInputId: 1 }, { unique: true });
// A host can have only one session that is not over: the database enforces it, not just the service.
schema.index(
  { hostId: 1 },
  { unique: true, partialFilterExpression: { state: { $in: ACTIVE_LIVE_STATES } } },
);
schema.index({ state: 1, lastDisconnectedAt: 1 });

export type LiveSessionDoc = HydratedDocument<LiveSessionAttrs>;
export const LiveSession = model<LiveSessionAttrs>('LiveSession', schema);
