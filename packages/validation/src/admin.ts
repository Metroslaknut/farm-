import { z } from 'zod';
import {
  FARM_STATUSES,
  IDENTITY_VERIFICATION_STATUSES,
  ORDER_KINDS,
  ORDER_STATUSES,
  PERMISSION_KEYS,
  REGISTRATION_STATUSES,
  REGISTRATION_TYPES,
  SELLER_VERIFICATION_STATUSES,
  USER_STATUSES,
} from '@farmplus/shared-types';
import { listQuerySchema } from './auth';

const reason = z.string().trim().min(3, 'A reason of at least 3 characters is required').max(500);
const objectId = z.string().regex(/^[0-9a-f]{24}$/, 'Invalid id');
const isoDate = z.iso.datetime({ offset: true });

export const submitRegistrationSchema = z
  .object({
    type: z.enum(REGISTRATION_TYPES),
    businessName: z.string().trim().min(1).max(120).optional(),
    note: z.string().trim().max(1000).optional(),
    documents: z
      .array(
        z
          .object({
            kind: z.string().trim().min(1).max(40),
            url: z.url({ protocol: /^https$/ }).max(500),
          })
          .strict(),
      )
      .max(10)
      .default([]),
  })
  .strict();

export const registrationDecisionSchema = z.object({ reason }).strict();

export const registrationListQuerySchema = listQuerySchema.extend({
  status: z.enum(REGISTRATION_STATUSES).optional(),
  type: z.enum(REGISTRATION_TYPES).optional(),
  sortBy: z.enum(['submittedAt', 'status']).default('submittedAt'),
  order: z.enum(['asc', 'desc']).default('desc'),
});

export const adminUserListQuerySchema = listQuerySchema.extend({
  status: z.enum(USER_STATUSES).optional(),
  role: z
    .string()
    .regex(/^[a-z][a-z0-9_]{1,40}$/)
    .optional(),
  identity: z.enum(IDENTITY_VERIFICATION_STATUSES).optional(),
  seller: z.enum(SELLER_VERIFICATION_STATUSES).optional(),
  sortBy: z.enum(['createdAt', 'displayName', 'lastLoginAt']).default('createdAt'),
  order: z.enum(['asc', 'desc']).default('desc'),
});

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');

/**
 * `GET /admin/orders`. `orderNo` is an exact match (case-insensitive input); `buyer` is a name or e-mail that is
 * resolved to at most 50 accounts first. `from`/`to` are Thai calendar days of the creation date, both inclusive.
 */
export const adminOrderListQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).max(10_000).default(1),
    pageSize: z.coerce.number().int().min(1).max(50).default(20),
    status: z.enum(ORDER_STATUSES).optional(),
    kind: z.enum(ORDER_KINDS).optional(),
    orderNo: z
      .string()
      .trim()
      .max(40)
      .transform((v) => v.toUpperCase())
      .optional(),
    buyer: z.string().trim().min(2).max(100).optional(),
    from: day.optional(),
    to: day.optional(),
  })
  .strict()
  .refine((q) => !q.from || !q.to || q.from <= q.to, {
    message: 'The start date is after the end date',
    path: ['from'],
  });

/**
 * `GET /admin/farms` (read-only farm list for platform staff). `owner` is a display name (partial, case-insensitive)
 * or an exact e-mail address; `province` is matched exactly as stored (the Thai name the farm form saves).
 */
export const adminFarmListQuerySchema = listQuerySchema.extend({
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
  status: z.enum(FARM_STATUSES).optional(),
  province: z.string().trim().min(1).max(100).optional(),
  owner: z.string().trim().min(1).max(254).optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  sortBy: z.enum(['createdAt', 'name']).default('createdAt'),
  order: z.enum(['asc', 'desc']).default('desc'),
});
export type AdminFarmListQuery = z.infer<typeof adminFarmListQuerySchema>;

export const createRoleSchema = z
  .object({
    key: z.string().regex(/^[a-z][a-z0-9_]{2,40}$/, 'Lowercase letters, digits and underscores'),
    name: z.string().trim().min(1).max(80),
    description: z.string().trim().max(300).default(''),
    permissions: z.array(z.enum(PERMISSION_KEYS)).max(PERMISSION_KEYS.length).default([]),
  })
  .strict();

export const updateRoleSchema = z
  .object({
    name: z.string().trim().min(1).max(80).optional(),
    description: z.string().trim().max(300).optional(),
    permissions: z.array(z.enum(PERMISSION_KEYS)).max(PERMISSION_KEYS.length).optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: 'No fields to update' });

export const auditLogListQuerySchema = listQuerySchema.extend({
  action: z.string().trim().max(100).optional(),
  actorId: objectId.optional(),
  targetType: z.string().trim().max(40).optional(),
  targetId: z.string().trim().max(64).optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
});

export const updateSettingsSchema = z
  .object({
    values: z.record(z.string().max(80), z.union([z.string().max(300), z.number(), z.boolean()])),
    reason,
  })
  .strict();

export { objectId as objectIdSchema };

/** `POST /admin/farms/:id/archive|restore` (D1): platform staff must say why; the reason is audited and sent to the owner. */
export const adminFarmArchiveSchema = z.object({ reason }).strict();

export const adminAnnouncementSchema = z
  .object({
    title: z.string().trim().min(1).max(120),
    body: z.string().trim().min(1).max(320),
    reason,
    link: z
      .string()
      .trim()
      .max(200)
      .regex(/^\/(?!\/)[^\s]*$/, 'Use an in-app path beginning with one slash')
      .optional(),
  })
  .strict();
export type AdminAnnouncementInput = z.infer<typeof adminAnnouncementSchema>;
