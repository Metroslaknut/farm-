import { Schema, model, type HydratedDocument, type Types } from 'mongoose';
import {
  COMMUNITY_POST_VISIBILITIES,
  CONTENT_STATUSES,
  STORY_MEDIA_KINDS,
  STORY_TTL_MS,
  type CommunityPostVisibility,
  type ContentStatus,
  type StoryMediaKind,
} from '@farmplus/shared-types';
import { moderationDefinition, type ModerationEntryAttrs } from './post.model';

export interface StoryItemAttrs {
  _id: Types.ObjectId;
  kind: StoryMediaKind;
  url?: string | null;
  mediaId?: Types.ObjectId | null;
  photoKey?: string | null;
  mimeType?: string | null;
  caption?: string | null;
  textOverlay?: {
    text: string;
    color?: string | null;
    background?: string | null;
    position?: 'top' | 'center' | 'bottom' | null;
  } | null;
  musicTitle?: string | null;
  stickers: string[];
  durationSeconds: number;
}

export interface StoryAttrs {
  _id: Types.ObjectId;
  authorId: Types.ObjectId;
  items: StoryItemAttrs[];
  visibility: CommunityPostVisibility;
  allowedUserIds?: Types.ObjectId[];
  sharedPostId?: Types.ObjectId | null;
  status: ContentStatus;
  viewCount: number;
  reactionCount: number;
  expiresAt: Date;
  deletedAt?: Date | null;
  moderation: ModerationEntryAttrs[];
  createdAt: Date;
  updatedAt: Date;
}

const schema = new Schema<StoryAttrs>(
  {
    authorId: { type: Schema.Types.ObjectId, required: true, ref: 'User' },
    items: {
      type: [
        {
          kind: { type: String, enum: STORY_MEDIA_KINDS, required: true },
          url: { type: String, default: null },
          mediaId: { type: Schema.Types.ObjectId, default: null, ref: 'Media' },
          photoKey: { type: String, default: null },
          mimeType: { type: String, default: null },
          caption: { type: String, default: null, maxlength: 500 },
          textOverlay: {
            type: {
              text: { type: String, required: true, maxlength: 200 },
              color: { type: String, default: null },
              background: { type: String, default: null },
              position: { type: String, enum: ['top', 'center', 'bottom'], default: 'center' },
              _id: false,
            },
            default: null,
          },
          musicTitle: { type: String, default: null, maxlength: 100 },
          stickers: { type: [String], default: [] },
          durationSeconds: { type: Number, default: 5, min: 2, max: 60 },
        },
      ],
      required: true,
    },
    visibility: { type: String, enum: COMMUNITY_POST_VISIBILITIES, default: 'public' },
    allowedUserIds: { type: [Schema.Types.ObjectId], default: [] },
    sharedPostId: { type: Schema.Types.ObjectId, ref: 'Post', default: null },
    status: { type: String, enum: CONTENT_STATUSES, default: 'published' },
    viewCount: { type: Number, default: 0, min: 0 },
    reactionCount: { type: Number, default: 0, min: 0 },
    expiresAt: { type: Date, required: true, default: () => new Date(Date.now() + STORY_TTL_MS) },
    deletedAt: { type: Date, default: null },
    moderation: { type: [moderationDefinition], default: [] },
  },
  { timestamps: true, collection: 'stories' },
);

schema.index({ status: 1, expiresAt: 1, createdAt: -1, _id: -1 });
schema.index({ authorId: 1, expiresAt: -1, createdAt: -1 });

export type StoryDoc = HydratedDocument<StoryAttrs>;
export const Story = model<StoryAttrs>('Story', schema);
