import type { Types } from 'mongoose';
import type { SellEligibilityDTO } from '@farmplus/shared-types';
import {
  FARM_ROLE_PERMISSIONS,
  effectiveFarmPermissions,
  type FarmPermission,
  type FarmRole,
} from '@farmplus/shared-types';
import type { Actor } from '../../context';
import { forbidden } from '../../lib/errors';
import { FarmMember } from '../../models';
import { getBooleanSetting } from '../settings/settings.service';

/** Farm roles that may sell at all (their ceiling includes `listings.manage`): owners and managers. */
export const SELLER_ROLES = (Object.keys(FARM_ROLE_PERMISSIONS) as FarmRole[]).filter((r) =>
  FARM_ROLE_PERMISSIONS[r].includes('listings.manage'),
);

/** A member may act for the farm as seller: their role allows it and the owner has not switched it off for them. */
export const maySell = (
  role: FarmRole,
  permissions: readonly FarmPermission[] | null | undefined,
): boolean => effectiveFarmPermissions(role, permissions).includes('listings.manage');

/**
 * The seller side of a farm, for ACCESS and AUTHORITY: who may see the farm's orders (including buyer addresses),
 * answer offers, ship, cancel or see unpublished listings and products. Honours an owner's per-member narrowing:
 * a manager whose `listings.manage` was switched off is not on the seller side (code review 2026-11-30, C-01).
 */
export async function isSellerSide(userId: string, farmId: Types.ObjectId): Promise<boolean> {
  const member = await FarmMember.findOne({ farmId, userId, role: { $in: SELLER_ROLES } })
    .select('role permissions')
    .lean();
  return Boolean(member && maySell(member.role, member.permissions));
}

/** `isSellerSide` for many farms at once (one query): the ids of the farms where the user is on the seller side. */
export async function sellerSideFarmIds(
  userId: string,
  farmIds: readonly Types.ObjectId[],
): Promise<Set<string>> {
  if (farmIds.length === 0) return new Set();
  const members = await FarmMember.find({
    farmId: { $in: farmIds },
    userId,
    role: { $in: SELLER_ROLES },
  })
    .select('farmId role permissions')
    .lean();
  return new Set(
    members.filter((m) => maySell(m.role, m.permissions)).map((m) => String(m.farmId)),
  );
}

/**
 * The farm's selling team regardless of per-member narrowing, for CONFLICT-OF-INTEREST guards only (you cannot buy,
 * offer on, review, moderate or approve a refund for your own farm). Narrowing someone's permissions must never make
 * them an outside buyer of their own farm.
 */
export async function isOnSellingTeam(userId: string, farmId: Types.ObjectId): Promise<boolean> {
  return Boolean(await FarmMember.exists({ farmId, userId, role: { $in: SELLER_ROLES } }));
}

/** `GET /marketplace/sell-eligibility`: the rule `assertMaySell` enforces, for the caller only. */
export async function sellEligibility(actor: Actor): Promise<SellEligibilityDTO> {
  if (!(await getBooleanSetting('marketplace.requireSellerRole'))) return { canSell: true };
  return actor.access.roleKeys.includes('seller')
    ? { canSell: true }
    : { canSell: false, reason: 'SELLER_REQUIRED' };
}

/**
 * The account itself must be an approved seller (platform `seller` role, setting `marketplace.requireSellerRole`) to
 * list animals or answer offers for a farm (marketplace.md; code review 2026-11-30, L-03).
 */
export async function assertMaySell(actor: Actor): Promise<void> {
  if (!(await sellEligibility(actor)).canSell)
    throw forbidden(
      'Only approved sellers can list animals. Submit a seller registration first.',
      'SELLER_REQUIRED',
    );
}
