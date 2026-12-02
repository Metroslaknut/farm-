import { z } from 'zod';
import {
  COMMENT_SORTS,
  COMMUNITY_POST_VISIBILITIES,
  FEED_SCOPES,
  FEED_SORTS,
  MODERATION_ACTIONS,
  POST_LIMITS,
  POST_MEDIA_KINDS,
  PROFILE_PRIVACIES,
  REACTION_TYPES,
  REPORT_REASONS,
  REPORT_STATUSES,
  REPORT_TARGETS,
} from '@farmplus/shared-types';

const objectId = z.string().regex(/^[0-9a-f]{24}$/, 'Invalid id');
// Control characters (except newline/tab) have no place in a social post and are used to spoof text.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F‪-‮⁦-⁩]/;
const plainText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `At most ${max} characters`)
    .refine((v) => !CONTROL.test(v), 'Contains characters that are not allowed');

/** A file already uploaded to the external object store: https only (kept on one line for the security-static check). */
const mediaUrl = z.url({ protocol: /^https$/ }).max(1000);

export const postMediaInputSchema = z
  .object({
    kind: z.enum(POST_MEDIA_KINDS),
    /** Location of a file already uploaded to the external object store (https only). */
    url: mediaUrl.optional(),
    mediaId: objectId.optional(),
    photoKey: z
      .string()
      .regex(/^[a-f0-9]{48}$/)
      .optional(),
    mimeType: z
      .string()
      .trim()
      .regex(/^[a-z]+\/[a-z0-9.+-]+$/i, 'Invalid MIME type')
      .max(100)
      .optional(),
    caption: plainText(POST_LIMITS.caption).optional(),
  })
  .strict()
  .superRefine((m, ctx) => {
    const sources =
      Number(Boolean(m.url)) + Number(Boolean(m.mediaId)) + Number(Boolean(m.photoKey));
    if (sources !== 1)
      ctx.addIssue({ code: 'custom', path: ['url'], message: 'Provide exactly one media source' });
    if (m.mediaId && m.kind !== 'video')
      ctx.addIssue({
        code: 'custom',
        path: ['mediaId'],
        message: 'Only videos can reference media',
      });
    if (m.photoKey && m.kind !== 'image')
      ctx.addIssue({
        code: 'custom',
        path: ['photoKey'],
        message: 'Only images can reference photo uploads',
      });
    if (!m.mimeType) return;
    const prefix = m.kind === 'image' ? 'image/' : 'video/';
    if (!m.mimeType.toLowerCase().startsWith(prefix))
      ctx.addIssue({
        code: 'custom',
        path: ['mimeType'],
        message: `A ${m.kind} must be ${prefix}*`,
      });
  });

const mediaList = z.array(postMediaInputSchema).max(POST_LIMITS.media);

const validMediaMix = (media: z.infer<typeof mediaList>, ctx: z.RefinementCtx) => {
  const uploadedVideos = media.filter((m) => m.kind === 'video' && m.mediaId).length;
  if (uploadedVideos > 0 && (uploadedVideos > 1 || media.length > 1))
    ctx.addIssue({
      code: 'custom',
      path: ['media'],
      message: 'A video must be the only attachment',
    });
};

const hasContent = (v: {
  body?: string | undefined;
  media?: unknown[] | undefined;
  sharedPostId?: string | undefined;
  poll?: unknown | undefined;
  location?: unknown | undefined;
}) =>
  (v.body && v.body.length > 0) ||
  (v.media && v.media.length > 0) ||
  Boolean(v.sharedPostId) ||
  Boolean(v.poll) ||
  Boolean(v.location);

const pollInputSchema = z
  .object({
    question: plainText(POST_LIMITS.pollQuestion).min(1, 'Write a poll question'),
    options: z
      .array(plainText(POST_LIMITS.pollOption).min(1))
      .min(2, 'At least 2 options')
      .max(6, 'At most 6 options'),
    allowMultiple: z.boolean().default(false),
    expiresInHours: z.coerce.number().int().min(1).max(720).optional(),
  })
  .strict();

const locationInputSchema = z.object({ name: plainText(POST_LIMITS.location).min(1) }).strict();

export const createPostSchema = z
  .object({
    body: plainText(POST_LIMITS.body).default(''),
    media: mediaList.default([]),
    visibility: z.enum(COMMUNITY_POST_VISIBILITIES).default('public'),
    allowedUserIds: z.array(objectId).max(100).optional(),
    taggedUserIds: z.array(objectId).max(20).optional(),
    location: locationInputSchema.optional(),
    sharedPostId: objectId.optional(),
    poll: pollInputSchema.optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    validMediaMix(v.media, ctx);
    if (v.visibility === 'custom' && (!v.allowedUserIds || v.allowedUserIds.length === 0)) {
      ctx.addIssue({
        code: 'custom',
        path: ['allowedUserIds'],
        message: 'Choose at least one person for custom privacy',
      });
    }
  })
  .refine(hasContent, { message: 'Write something or attach a photo or video', path: ['body'] });

export const updatePostSchema = z
  .object({
    body: plainText(POST_LIMITS.body).optional(),
    media: mediaList.optional(),
    visibility: z.enum(COMMUNITY_POST_VISIBILITIES).optional(),
    allowedUserIds: z.array(objectId).max(100).optional(),
    taggedUserIds: z.array(objectId).max(20).optional(),
    location: locationInputSchema.nullable().optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.media) validMediaMix(v.media, ctx);
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'Nothing to change' });

export const createCommentSchema = z
  .object({
    body: plainText(POST_LIMITS.comment).default(''),
    /** Reply to a comment. Replies to replies attach to the top-level comment (one level of nesting). */
    parentId: objectId.optional(),
    photoKey: z
      .string()
      .regex(/^[a-f0-9]{48}$/)
      .optional(),
  })
  .strict()
  .refine((v) => v.body.length > 0 || Boolean(v.photoKey), {
    message: 'Write a comment',
    path: ['body'],
  });

export const updateCommentSchema = z
  .object({ body: plainText(POST_LIMITS.comment).min(1, 'Write a comment') })
  .strict();

export const reactionSchema = z.object({ type: z.enum(REACTION_TYPES).default('like') }).strict();

export const pollVoteSchema = z
  .object({ optionIds: z.array(z.string().min(1).max(64)).min(1).max(6) })
  .strict();

export const sharePostSchema = z
  .object({
    body: plainText(POST_LIMITS.body).default(''),
    visibility: z.enum(COMMUNITY_POST_VISIBILITIES).default('public'),
    allowedUserIds: z.array(objectId).max(100).optional(),
  })
  .strict();

export const reportSchema = z
  .object({ reason: z.enum(REPORT_REASONS), details: plainText(500).optional() })
  .strict();

const limit = z.coerce.number().int().min(1).max(50).default(20);
const cursor = z.string().min(1).max(300).optional();

export const feedQuerySchema = z
  .object({
    cursor,
    limit,
    scope: z.enum(FEED_SCOPES).default('all'),
    sort: z.enum(FEED_SORTS).default('recent'),
    authorId: objectId.optional(),
    hashtag: z
      .string()
      .trim()
      .min(1)
      .max(60)
      .regex(/^[a-zA-Z0-9_\u0E00-\u0E7F]+$/)
      .optional(),
    q: plainText(80).optional(),
  })
  .strict();

export const commentListQuerySchema = z
  .object({
    cursor,
    limit,
    parentId: objectId.optional(),
    sort: z.enum(COMMENT_SORTS).default('oldest'),
  })
  .strict();

export const updateSocialProfileSchema = z
  .object({
    displayName: plainText(80).min(1).optional(),
    bio: plainText(300).nullable().optional(),
    profilePrivacy: z.enum(PROFILE_PRIVACIES).optional(),
    avatarPhotoKey: z
      .string()
      .regex(/^[a-f0-9]{48}$/)
      .nullable()
      .optional(),
    coverPhotoKey: z
      .string()
      .regex(/^[a-f0-9]{48}$/)
      .nullable()
      .optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: 'Nothing to change' });

export const reportListQuerySchema = z
  .object({ cursor, limit, status: z.enum(REPORT_STATUSES).default('open') })
  .strict();

export const resolveReportSchema = z
  .object({ action: z.enum(MODERATION_ACTIONS), note: plainText(500).optional() })
  .strict();

export const moderateContentSchema = z
  .object({
    status: z.enum(['published', 'hidden', 'removed']),
    reason: plainText(500).min(3, 'Give a reason'),
  })
  .strict();

export const moderationTargetSchema = z.enum(REPORT_TARGETS);

export type CreatePostInput = z.infer<typeof createPostSchema>;
export type UpdatePostInput = z.infer<typeof updatePostSchema>;
export type CreateCommentInput = z.infer<typeof createCommentSchema>;
