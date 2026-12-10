import { Schema, model, type HydratedDocument, type Types } from 'mongoose';
import { CONTENT_STATUSES, type ContentStatus, POST_LIMITS } from '@farmplus/shared-types';
import { moderationDefinition, type ModerationEntryAttrs } from './post.model';

export interface CommentAttrs {
  _id: Types.ObjectId;
  /** Id of the post or video the comment belongs to (see `targetType`). */
  postId: Types.ObjectId;
  targetType: 'post' | 'video';
  /** Top-level comment this is a reply to (replies are one level deep). */
  parentId?: Types.ObjectId | null;
  authorId: Types.ObjectId;
  body: string;
  mediaUrl?: string | null;
  photoKey?: string | null;
  mentionedUserIds?: Types.ObjectId[];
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
  replyCount: number;
  editedAt?: Date | null;
  deletedAt?: Date | null;
  edits: { at: Date; body: string }[];
  moderation: ModerationEntryAttrs[];
  createdAt: Date;
  updatedAt: Date;
}

const schema = new Schema<CommentAttrs>(
  {
    postId: { type: Schema.Types.ObjectId, required: true },
    targetType: { type: String, enum: ['post', 'video'], default: 'post' },
    parentId: { type: Schema.Types.ObjectId, default: null },
    authorId: { type: Schema.Types.ObjectId, required: true, ref: 'User' },
    body: { type: String, default: '', maxlength: POST_LIMITS.comment },
    mediaUrl: { type: String, default: null },
    photoKey: { type: String, default: null },
    mentionedUserIds: { type: [Schema.Types.ObjectId], default: [] },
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
    replyCount: { type: Number, default: 0, min: 0 },
    editedAt: { type: Date, default: null },
    deletedAt: { type: Date, default: null },
    edits: {
      type: [{ at: { type: Date, default: Date.now }, body: { type: String, default: '' } }],
      default: [],
    },
    moderation: { type: [moderationDefinition], default: [] },
  },
  { timestamps: true, collection: 'comments' },
);

// Oldest first within a post (top level) or within a parent (replies), plus popular sort.
schema.index({ targetType: 1, postId: 1, parentId: 1, createdAt: 1, _id: 1 });
schema.index({ targetType: 1, postId: 1, parentId: 1, reactionCount: -1, _id: 1 });
schema.index({ authorId: 1, createdAt: -1 });

export type CommentDoc = HydratedDocument<CommentAttrs>;
export const Comment = model<CommentAttrs>('Comment', schema);
