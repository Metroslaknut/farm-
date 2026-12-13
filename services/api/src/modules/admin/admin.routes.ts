import { Router } from 'express';
import type { AppContext } from '../../context';
import { authenticate } from '../../middleware/authenticate';
import { requireAnyPermission, requirePermission } from '../../middleware/authorize';
import { rateLimits } from '../../middleware/rate-limit';
import { auditLogsRoutes } from '../audit-logs/audit-logs.routes';
import { permissionsRoutes } from '../permissions/permissions.routes';
import { adminRegistrationsRoutes } from '../registrations/registrations.routes';
import { rolesRoutes } from '../roles/roles.routes';
import { settingsRoutes } from '../settings/settings.routes';
import { adminController as c, adminOrdersController } from './admin.controller';

/**
 * Everything under `/api/v1/admin`. Authentication is applied once here; EVERY route below also declares
 * its own specific permission (no endpoint relies on "being an admin"). Admin permissions only become
 * effective in an MFA-verified session (see rbac/access.ts).
 *
 * Business areas with their own admin routers are mounted beside this one in routes/v1.ts (`/admin/finance`,
 * `/admin/chat`, `/admin/ai`, `/admin/analytics`; listings and products under their modules), so money movement stays
 * in the finance module rather than ad-hoc admin database updates. Farms (`farms.read`/`farms.manage`) and orders
 * (`payments.read`, the permission finance staff already hold to work refunds) are read-only here: order state and
 * money never change through this router.
 */
export function adminModuleRouter(ctx: AppContext): Router {
  const router = Router();
  router.use(authenticate(ctx));

  router.get('/dashboard', requirePermission('reports.read'), c.dashboard);
  router.post('/announcements', requirePermission('settings.manage'), c.createAnnouncement);

  router.get('/users', requirePermission('users.read'), c.listUsers);
  router.get('/users/:id', requirePermission('users.read'), c.getUser);
  router.patch('/users/:id/status', requirePermission('users.suspend'), c.setUserStatus);

  // Read-only in phase 1 (docs/architecture/admin-farms-orders-reports.md §2). `:id`, not `:farmId`: these are
  // platform routes guarded by permission, not farm routes decided by membership.
  router.get('/farms', requireAnyPermission('farms.read', 'farms.manage'), c.listFarms);
  router.get('/farms/:id', requireAnyPermission('farms.read', 'farms.manage'), c.getFarm);
  // D1: archive / restore by platform staff — a separate permission, never implied by farms.manage.
  router.post('/farms/:id/archive', requirePermission('farms.archive'), c.archiveFarm);
  router.post('/farms/:id/restore', requirePermission('farms.archive'), c.restoreFarm);
  const orders = adminOrdersController(ctx);
  router.get('/orders', requirePermission('payments.read'), orders.list);
  router.get('/orders/:id', requirePermission('payments.read'), orders.get);
  router.post(
    '/orders/:id/contact',
    requirePermission('payments.read'),
    rateLimits(ctx.env, 'adminModuleRouter').orderContact,
    orders.contact,
  );

  router.use('/registrations', adminRegistrationsRoutes());
  router.use('/roles', rolesRoutes());
  router.use('/permissions', permissionsRoutes());
  router.use('/audit-logs', auditLogsRoutes());
  router.use('/settings', settingsRoutes());
  return router;
}
