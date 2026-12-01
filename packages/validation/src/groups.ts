import { z } from 'zod';
import { GROUP_ASSIGNABLE_ROLES, GROUP_VISIBILITIES } from '@farmplus/shared-types';

const plainText = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    // eslint-disable-next-line no-control-regex -- reject control characters in user-authored text
    .refine((value) => !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(value));
const description = z
  .string()
  .trim()
  .max(500)
  // eslint-disable-next-line no-control-regex -- reject control characters in user-authored text
  .refine((value) => !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(value));

export const createGroupSchema = z
  .object({
    name: plainText(80).min(3),
    description: description.default(''),
    rules: z.array(plainText(200)).max(20).default([]),
    visibility: z.enum(GROUP_VISIBILITIES).default('public'),
    requirePostApproval: z.boolean().default(false),
  })
  .strict();

export const updateGroupSchema = z
  .object({
    name: plainText(80).min(3).optional(),
    description: description.optional(),
    rules: z.array(plainText(200)).max(20).optional(),
    visibility: z.enum(GROUP_VISIBILITIES).optional(),
    requirePostApproval: z.boolean().optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, { message: 'Nothing to change' });

export const groupListQuerySchema = z
  .object({
    cursor: z.string().min(1).max(300).optional(),
    limit: z.coerce.number().int().min(1).max(50).default(20),
    scope: z.enum(['discover', 'mine']).default('discover'),
    q: z.string().trim().min(1).max(80).optional(),
  })
  .strict();

export const groupMemberQuerySchema = z
  .object({
    cursor: z.string().min(1).max(300).optional(),
    limit: z.coerce.number().int().min(1).max(50).default(20),
    state: z.enum(['active', 'pending']).default('active'),
  })
  .strict();

export const groupPostsQuerySchema = z
  .object({
    cursor: z.string().min(1).max(300).optional(),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict();

export const groupMemberRoleSchema = z.object({ role: z.enum(GROUP_ASSIGNABLE_ROLES) }).strict();

export type CreateGroupInput = z.infer<typeof createGroupSchema>;
export type UpdateGroupInput = z.infer<typeof updateGroupSchema>;
export type GroupListQuery = z.infer<typeof groupListQuerySchema>;
export type GroupMemberQuery = z.infer<typeof groupMemberQuerySchema>;
export type GroupPostsQuery = z.infer<typeof groupPostsQuerySchema>;
