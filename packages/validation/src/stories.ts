import { z } from 'zod';
import {
  COMMUNITY_POST_VISIBILITIES,
  STORY_LIMITS,
  STORY_MEDIA_KINDS,
} from '@farmplus/shared-types';

const objectId = z.string().regex(/^[0-9a-f]{24}$/, 'Invalid id');
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F‪-‮⁦-⁩]/;
const plainText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `At most ${max} characters`)
    .refine((v) => !CONTROL.test(v), 'Contains characters that are not allowed');

const mediaUrl = z.url({ protocol: /^https$/ }).max(1000);

export const storyTextOverlaySchema = z
  .object({
    text: plainText(200).min(1),
    color: z
      .string()
      .regex(/^#[0-9a-f]{3,8}$/i)
      .optional(),
    background: z
      .string()
      .regex(/^#[0-9a-f]{3,8}$/i)
      .optional(),
    position: z.enum(['top', 'center', 'bottom']).optional(),
  })
  .strict();

export const storyItemInputSchema = z
  .object({
    kind: z.enum(STORY_MEDIA_KINDS),
    url: mediaUrl.optional(),
    photoKey: z
      .string()
      .regex(/^[a-f0-9]{48}$/)
      .optional(),
    mediaId: objectId.optional(),
    mimeType: z
      .string()
      .trim()
      .regex(/^[a-z]+\/[a-z0-9.+-]+$/i, 'Invalid MIME type')
      .max(100)
      .optional(),
    caption: plainText(STORY_LIMITS.caption).optional(),
    textOverlay: storyTextOverlaySchema.optional(),
    musicTitle: plainText(STORY_LIMITS.musicTitle).optional(),
    stickers: z.array(plainText(STORY_LIMITS.sticker).min(1)).max(10).default([]),
    durationSeconds: z.coerce.number().int().min(2).max(STORY_LIMITS.durationSeconds).default(5),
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
  });

export const createStorySchema = z
  .object({
    items: z.array(storyItemInputSchema).min(1, 'Add at least one photo or video').max(10),
    visibility: z.enum(COMMUNITY_POST_VISIBILITIES).default('public'),
    allowedUserIds: z.array(objectId).max(100).optional(),
    sharedPostId: objectId.optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.visibility === 'custom' && (!v.allowedUserIds || v.allowedUserIds.length === 0)) {
      ctx.addIssue({
        code: 'custom',
        path: ['allowedUserIds'],
        message: 'Choose at least one person for custom privacy',
      });
    }
  });

export const storyReplySchema = z
  .object({
    body: plainText(500).min(1, 'Write a reply'),
  })
  .strict();

export type CreateStoryInput = z.infer<typeof createStorySchema>;
export type StoryReplySchemaInput = z.infer<typeof storyReplySchema>;
