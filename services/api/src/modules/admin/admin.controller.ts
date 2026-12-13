import type { RequestHandler } from 'express';
import {
  adminFarmArchiveSchema,
  adminAnnouncementSchema,
  adminFarmListQuerySchema,
  adminOrderListQuerySchema,
  adminUserListQuerySchema,
  setUserStatusSchema,
} from '@farmplus/validation';
import type { AppContext } from '../../context';
import { parse, requireActor } from '../../lib/http';
import { parseObjectId } from '../../lib/object-id';
import { reportError } from '../../lib/error-reporter';
import {
  runPendingAdminAnnouncements,
  createAdminAnnouncement,
} from '../notifications/admin-announcements';
import { setUserStatus } from '../../services/user.service';
import {
  getAdminFarmDetail,
  listAdminFarms,
  setFarmArchivedByPlatform,
} from './admin-farms.service';
import { getAdminOrder, listAdminOrders, revealOrderContact } from './admin-orders.service';
import { getAdminUserDetail, listAdminUsers } from './admin-users.service';
import { buildDashboard } from './dashboard.service';

export const adminController = {
  dashboard: (async (req, res) => {
    res.json(await buildDashboard(requireActor(req)));
  }) satisfies RequestHandler,

  createAnnouncement: (async (req, res) => {
    const result = await createAdminAnnouncement(
      requireActor(req),
      parse(adminAnnouncementSchema, req.body),
    );
    void runPendingAdminAnnouncements().catch((error: unknown) =>
      reportError(error, { source: 'job', route: 'admin-announcements' }),
    );
    res.status(202).json({ announcement: result });
  }) satisfies RequestHandler,

  listUsers: (async (req, res) => {
    res.json(await listAdminUsers(parse(adminUserListQuerySchema, req.query)));
  }) satisfies RequestHandler,

  getUser: (async (req, res) => {
    res.json(await getAdminUserDetail(requireActor(req), parseObjectId(req.params['id'])));
  }) satisfies RequestHandler,

  /** Reuses the Part 03 rules (no self-action, no acting on superiors, sessions revoked, audited). */
  setUserStatus: (async (req, res) => {
    const body = parse(setUserStatusSchema, req.body);
    const actor = requireActor(req);
    const id = parseObjectId(req.params['id']);
    await setUserStatus(actor, id, body.status, body.reason);
    res.json(await getAdminUserDetail(actor, id));
  }) satisfies RequestHandler,

  /** Read-only farm list for platform staff (no actions in phase 1). */
  listFarms: (async (req, res) => {
    res.json(await listAdminFarms(requireActor(req), parse(adminFarmListQuerySchema, req.query)));
  }) satisfies RequestHandler,

  getFarm: (async (req, res) => {
    res.json(await getAdminFarmDetail(requireActor(req), parseObjectId(req.params['id'])));
  }) satisfies RequestHandler,
  /** D1: archive / restore any farm (`farms.archive`), with a reason; audited, the owners are notified. */
  archiveFarm: (async (req, res) => {
    const { reason } = parse(adminFarmArchiveSchema, req.body);
    res.json(
      await setFarmArchivedByPlatform(
        requireActor(req),
        parseObjectId(req.params['id']),
        true,
        reason,
      ),
    );
  }) satisfies RequestHandler,
  restoreFarm: (async (req, res) => {
    const { reason } = parse(adminFarmArchiveSchema, req.body);
    res.json(
      await setFarmArchivedByPlatform(
        requireActor(req),
        parseObjectId(req.params['id']),
        false,
        reason,
      ),
    );
  }) satisfies RequestHandler,
};

/** Admin orders (read-only). Handlers need the server secret that encrypts delivery addresses. */
export const adminOrdersController = (ctx: AppContext) => ({
  list: (async (req, res) => {
    res.json(await listAdminOrders(parse(adminOrderListQuerySchema, req.query)));
  }) satisfies RequestHandler,

  get: (async (req, res) => {
    res.json(await getAdminOrder(parseObjectId(req.params['id']), ctx.mfaKey));
  }) satisfies RequestHandler,

  /** Unmasked delivery contact: audited and rate limited (see admin.routes.ts). */
  contact: (async (req, res) => {
    res.json(
      await revealOrderContact(requireActor(req), parseObjectId(req.params['id']), ctx.mfaKey),
    );
  }) satisfies RequestHandler,
});
