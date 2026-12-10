import { Schema, model, type HydratedDocument, type Types } from 'mongoose';
import {
  COMMUNITY_POST_VISIBILITIES,
  CONTENT_STATUSES,
  POST_KINDS,
  POST_MEDIA_KINDS,
  type CommunityPostVisibility,
  type ContentStatus,
  type PostKind,
  type PostMediaKind,
  POST_LIMITS,
} from '@farmplus/shared-types';

export interface ModerationEntryAttrs {
  at: Date;
  by: Types.ObjectId;
  action: string;
  reason?: string | null;
  from?: string | null;
  to?: string | null;
}

export interface PostAttrs {
  _id: Types.ObjectId;
  authorId: Types.ObjectId;
  body: string;
  /** Files live in external object storage; only their https location is stored. */
  media: {
    _id: Types.ObjectId;
    kind: PostMediaKind;
    url?: string | null;
    mediaId?: Types.ObjectId | null;
    photoKey?: string | null;
    mimeType?: string | null;
    caption?: string | null;
  }[];
  visibility: CommunityPostVisibility;
  allowedUserIds?: Types.ObjectId[];
  kind: PostKind;
  publicationState: 'published' | 'processing' | 'failed';
  liveSessionId?: Types.ObjectId | null;
  location?: { name: string } | null;
  taggedUserIds?: Types.ObjectId[];
  mentionedUserIds?: Types.ObjectId[];
  hashtags?: string[];
  sharedPostId?: Types.ObjectId | null;
  groupId?: Types.ObjectId | null;
  groupPostState?: 'pending' | 'approved' | 'rejected';
  poll?: {
    question: string;
    options: { id: string; text: string; voteCount: number }[];
    allowMultiple: boolean;
    expiresAt?: Date | null;
  } | null;
  status: ContentStatus;
  reactionCount: number;
  reactionSummary?: {
    like: number;
    love: number;
    haha: number;
    wow: number;
    sad: number;
    angry: number;
  };
  commentCount: number;
  shareCount: number;
  /** reactionCount + 2 × commentCount, kept in step so “trending” is a plain indexed sort. */
  engagement: number;
  pinnedAt?: Date | null;
  editedAt?: Date | null;
  deletedAt?: Date | null;
  /** Previous bodies, newest last (capped) — evidence for moderators. */
  edits: { at: Date; body: string }[];
  moderation: ModerationEntryAttrs[];
  createdAt: Date;
  updatedAt: Date;
}

export const moderationDefinition = {
  at: { type: Date, default: Date.now },
  by: { type: Schema.Types.ObjectId, required: true },
  action: { type: String, required: true },
  reason: { type: String, default: null },
  from: { type: String, default: null },
  to: { type: String, default: null },
};

const schema = new Schema<PostAttrs>(
  {
    authorId: { type: Schema.Types.ObjectId, required: true, ref: 'User' },
    body: { type: String, default: '', maxlength: POST_LIMITS.body },
    media: {
      type: [
        {
          kind: { type: String, enum: POST_MEDIA_KINDS, required: true },
          url: { type: String, default: null },
          mediaId: { type: Schema.Types.ObjectId, default: null, ref: 'Media' },
          photoKey: { type: String, default: null },
          mimeType: { type: String, default: null },
          caption: { type: String, default: null, maxlength: POST_LIMITS.caption },
        },
      ],
      default: [],
    },
    visibility: { type: String, enum: COMMUNITY_POST_VISIBILITIES, default: 'public' },
    allowedUserIds: { type: [Schema.Types.ObjectId], default: [] },
    kind: { type: String, enum: POST_KINDS, default: 'standard' },
    publicationState: {
      type: String,
      enum: ['published', 'processing', 'failed'],
      default: 'published',
    },
    liveSessionId: { type: Schema.Types.ObjectId, ref: 'LiveSession', default: null },
    location: {
      type: { name: { type: String, required: true, maxlength: POST_LIMITS.location }, _id: false },
      default: null,
    },
    taggedUserIds: { type: [Schema.Types.ObjectId], default: [] },
    mentionedUserIds: { type: [Schema.Types.ObjectId], default: [] },
    hashtags: { type: [String], default: [] },
    sharedPostId: { type: Schema.Types.ObjectId, ref: 'Post', default: null },
    groupId: { type: Schema.Types.ObjectId, ref: 'Group', default: null },
    groupPostState: {
      type: String,
      enum: ['pending', 'approved', 'rejected'],
      default: 'approved',
    },
    poll: {
      type: {
        question: { type: String, required: true, maxlength: POST_LIMITS.pollQuestion },
        options: {
          type: [
            {
              id: { type: String, required: true },
              text: { type: String, required: true, maxlength: POST_LIMITS.pollOption },
              voteCount: { type: Number, default: 0, min: 0 },
              _id: false,
            },
          ],
          default: [],
        },
        allowMultiple: { type: Boolean, default: false },
        expiresAt: { type: Date, default: null },
        _id: false,
      },
      default: null,
    },
    status: { type: String, enum: CONTENT_STATUSES, default: 'published' },
    reactionCount: { type: Number, default: 0, min: 0 },
    reactionSummary: {
      type: {
        like: { type: Number, default: 0, min: 0 },
        love: { type: Number, default: 0, min: 0 },
        haha: { type: Number, default: 0, min: 0 },
        wow: { type: Number, default: 0, min: 0 },
        sad: { type: Number, default: 0, min: 0 },
        angry: { type: Number, default: 0, min: 0 },
        _id: false,
      },
      default: () => ({ like: 0, love: 0, haha: 0, wow: 0, sad: 0, angry: 0 }),
    },
    commentCount: { type: Number, default: 0, min: 0 },
    shareCount: { type: Number, default: 0, min: 0 },
    engagement: { type: Number, default: 0, min: 0 },
    pinnedAt: { type: Date, default: null },
    editedAt: { type: Date, default: null },
    deletedAt: { type: Date, default: null },
    edits: {
      type: [{ at: { type: Date, default: Date.now }, body: { type: String, default: '' } }],
      default: [],
    },
    moderation: { type: [moderationDefinition], default: [] },
  },
  { timestamps: true, collection: 'posts' },
);

// Feeds: newest first, by author, hashtags, and the trending window.
schema.index({ status: 1, visibility: 1, createdAt: -1, _id: -1 });
schema.index({ authorId: 1, status: 1, createdAt: -1, _id: -1 });
schema.index({ authorId: 1, pinnedAt: -1, status: 1, createdAt: -1 });
schema.index({ groupId: 1, groupPostState: 1, status: 1, createdAt: -1, _id: -1 });
schema.index({ hashtags: 1, status: 1, visibility: 1, createdAt: -1, _id: -1 });
// Superseded by `post_feed_engagement` (createdAt is a range, so it must follow the sort keys: ESR). Kept until the
// contract release drops it, so a rollback to the previous release still has its index.
schema.index({ status: 1, visibility: 1, createdAt: -1, engagement: -1, _id: -1 });
// The community feeds (`listFeed`, `listPublicFeed`): equality on status/publicationState/groupId, then the sort, then
// the createdAt window and visibility, which the index filters without fetching. Created by migration 0006.
schema.index(
  { status: 1, publicationState: 1, groupId: 1, createdAt: -1, _id: -1, visibility: 1 },
  { name: 'post_feed_recent' },
);
schema.index(
  {
    status: 1,
    publicationState: 1,
    groupId: 1,
    engagement: -1,
    _id: -1,
    createdAt: -1,
    visibility: 1,
  },
  { name: 'post_feed_engagement' },
);
schema.index(
  { 'media.mediaId': 1 },
  { unique: true, partialFilterExpression: { 'media.mediaId': { $type: 'objectId' } } },
);
schema.index(
  { liveSessionId: 1 },
  { unique: true, partialFilterExpression: { liveSessionId: { $type: 'objectId' } } },
);

export type PostDoc = HydratedDocument<PostAttrs>;
export const Post = model<PostAttrs>('Post', schema);
