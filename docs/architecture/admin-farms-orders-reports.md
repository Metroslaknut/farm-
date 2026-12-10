# Plan: admin Farms, Orders and Reports pages

**Status: built, except D4.** Decisions D2 and D3 were approved on 28 Nov 2026 and D1 on 10 Dec 2026. Built: **farms**
(read-only, plus archive/restore by platform staff, D1; see [§2](#2-farms-adminfarms-adminfarmsfarmid) → "Built"),
**orders read-only** with the audited contact reveal (§3) and the **reports catalogue** (§4). D4 (farm suspension) is
still a proposal; see [§6](#6-decisions-needed).

The three admin sections `/admin/farms`, `/admin/orders` and `/admin/reports` are placeholders today
(`ModuleUnavailable`, see `docs/architecture/admin.md` → "Frontend"). This plan sets out what each page does, which API it
needs, which permissions guard it, what is audited and indexed, how the QA gates change, and the order of work.

## 1. What exists already

| Need                     | Already there                                                                                                                                                                                            | Missing                                                                                                                    |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| List every farm          | `GET /farms?scope=all` — platform `farms.read` / `farms.manage`, filters `q` (name), `status`, paginated (`farms.service.ts` `listFarms`)                                                                | owner/province filters, sort, owner name in the row                                                                        |
| One farm, read-only      | `GET /farms/:farmId`, `/summary`, `/members`, animals, records — `farm-access.ts` lets platform `farms.read` read and `farms.manage` act (MFA required, `staffWithheld`)                                 | nothing for reading                                                                                                        |
| Archive / restore a farm | `POST /farms/:farmId/archive                                                                                                                                                                             | restore`, farm permission `farm.archive`— **owner only**;`farms.manage` deliberately excludes it (`shared-types/farms.ts`) | a platform path, if wanted (decision D1) |
| Orders                   | Buyer/seller `GET /orders` (own orders only); finance admin lists payments, refunds, withdrawals, wallet transactions under `payments.read` (`finance.routes.ts`)                                        | **any staff list or detail of orders**                                                                                     |
| Reports                  | `GET /admin/analytics` (dashboard, each section has its own permission) and `GET /admin/analytics/export` (CSV, audited, rate-limited); `/admin/analytics` page; `GET /admin/dashboard` (`reports.read`) | a page that lists the available reports/exports (no new data)                                                              |

Nav guards today (`components/admin/nav.ts`): farms → `farms.read`, orders → `payments.read`, reports → `reports.read`.
Roles holding them (`rbac/definitions.ts`): `farms.read` — admin, moderator, support; `farms.manage` — admin;
`payments.read` — finance_admin (and super_admin); `reports.read` — admin, finance_admin, moderator.

## 2. Farms (`/admin/farms`, `/admin/farms/:farmId`)

**List**: name search, status (active/archived), province, owner (name or email), created date range; sort by created
date or name; page size ≤ 50. Columns: name, owner, province, status, members, animals, created.

**Detail** (read-only for `farms.read`): profile and contact, owner and members with roles, per-type animal counts
(`/summary`), latest activity date, link to the owner in `/admin/users/:id`, archive history from the audit log
(`farm.archived` / `farm.restored`). Contact details are shown as stored; no export.

**Actions**: none in phase 1. Archive/restore by staff only if D1 is approved (see below). Editing a farm's data stays
with its owner/managers; `farms.manage` staff can already act through the normal farm pages if ever needed.

**API**

| Route                               | Permission                     | Notes                                                                                                                                                           |
| ----------------------------------- | ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /admin/farms`                  | `farms.read` or `farms.manage` | New, separate from `GET /farms?scope=all` so owner/province filters and owner names do not leak into the member API. Zod query schema in `packages/validation`. |
| `GET /admin/farms/:farmId`          | `farms.read` or `farms.manage` | Profile + owner + members + counts in one response (one round trip).                                                                                            |
| `POST /admin/farms/:farmId/archive` | **`farms.archive`** (new, D1)  | Built (D1 approved). Mandatory reason; `farm.archived` audit with `via: 'platform'`, actor, reason. Notifies the owner.                                         |
| `POST /admin/farms/:farmId/restore` | **`farms.archive`** (new, D1)  | Same as above, `farm.restored`.                                                                                                                                 |

Owner filter: an exact e-mail uses the unique `users.email` index; a display-name search is a case-insensitive regex over
`users` (no index, capped at 50 matches, same as the admin users list today). The matching ids then select farms
through `farm_members` (`role: 'owner'`).

**Built (farms read-only, phase 1):**

- API: `GET /admin/farms` and `GET /admin/farms/:id` in `modules/admin/admin-farms.service.ts`, guarded by
  `requireAnyPermission('farms.read', 'farms.manage')` (MFA-withheld → `403 MFA_REQUIRED`). The detail param is `:id`,
  not `:farmId`: it is a platform route decided by permission, not a farm route decided by membership (the farm
  isolation QA test expects 404 from every `:farmId` route for strangers). The detail goes through `loadFarmAccess`
  (unknown id → 404) and reuses `getFarmDetail`, `listMembers` and `farmAnimalSummary`.
- Query (`adminFarmListQuerySchema`): `q` (name, partial), `province` (exact, as stored — the Thai name the farm form
  saves), `status`, `owner` (exact e-mail or partial display name, capped at 50 users), `from`/`to` (created),
  `sortBy` `createdAt` | `name`, `order` (default newest first), `page`, `pageSize` ≤ 50. A single sort key, so the
  `createdAt`, `name` and province indexes serve the sort.
- Rows: name, owner, province, status, member count, animal count (not archived), created, archived. Detail: profile and
  contact, owner, members with roles, per-status and per-type animal counts, latest activity (latest of the farm's
  update, an animal change, an audited farm action), and the farm's audit trail (archive/restore and the rest) only for
  `audit_logs.read`. The owner's e-mail is included only for staff who also hold `users.read`.
- Archive/restore (D1, built): `POST /admin/farms/:id/archive` and `/restore`, guarded by the new permission
  `farms.archive` (default for `admin` and `super_admin`; never implied by `farms.manage`). Body `{ reason }` (3–500
  characters, required). Same state change as the owner's own archive, with a conditional update so two simultaneous
  requests change the farm once (the other gets `409 NO_CHANGE`). Audited as `farm.archived` / `farm.restored` with
  `metadata: { via: 'platform', reason }`; the farm's owners get the notification `moderation.farm_archived` /
  `moderation.farm_restored` (the locked "moderation" category) with the reason. The detail page shows the button only to
  holders of `farms.archive`, with a reason dialog. Existing environments: the `admin` role was created before this
  permission existed, so a super admin grants `farms.archive` to it under Roles (`super_admin` gets it automatically).

## 3. Orders (`/admin/orders`, `/admin/orders/:id`)

> **Built (28 Nov 2026).** As planned below, with these details:
>
> - Code: `services/api/src/modules/admin/admin-orders.service.ts` (mounted in `admin.routes.ts`), query schema
>   `adminOrderListQuerySchema` (`packages/validation/src/admin.ts`), DTOs `AdminOrderSummary` / `AdminOrderDetail` /
>   `AdminOrderContactResponse` (`packages/shared-types/src/orders.ts`), pages `apps/web/src/pages/admin/orders/`.
> - **Pagination** follows the other admin lists (`page`/`pageSize`/`total`, page size ≤ 50), not a cursor; the order is
>   always `createdAt desc, _id desc`.
> - **Filters**: `status`, `kind` (`animal` also matches older orders without `kind`), `orderNo` (exact, upper-cased),
>   `buyer` (contains `@` → exact e-mail, otherwise a display-name regex; capped at 50 accounts), `from`/`to` (Thai
>   calendar days of the creation date, inclusive). Farm and paid-date filters were not built.
> - Every list query constrains `status` (all statuses when no filter is chosen) so the new
>   `{ status: 1, createdAt: -1, _id: -1 }` index serves "newest first" by merge sort; query-plan cases are in
>   `test/qa/query-plans.test.ts`.
> - **Contact (D3)**: the detail shows `contact = { hasAddress, province, district, phoneLast4 }`.
>   `POST /admin/orders/:id/contact` returns the decrypted address, writes `admin.order.contact_viewed`
>   (actor, order id, `metadata.orderNo`; never the address) and is limited to 30 per hour per staff account
>   (`rateLimits.orderContact`). A pickup order returns `{ address: null }` and nothing is audited.
> - No order or money actions; the detail links to the existing Payments and Refunds pages.

**List**: order number, status, kind (animal/shop), farm, buyer (name or email), created/paid date range; sort by
created date (newest first); cursor pagination like the buyer list. Columns: order no., created, buyer (display name),
farm, kind, total, payment status, order status.

**Detail**: items (the frozen checkout snapshot), totals and fee snapshot, payment(s) and refunds (links into the existing
finance pages), shipments and tracking events, the status timeline (`events`). **No actions** in phase 1: refunds
already have their own audited workflow (`payments.refund`), and order state changes belong to buyer/seller flows.

**Personal data**: the delivery address and phone are shown masked (province + last 4 digits) by default; revealing them
is a separate request that is audited (`admin.order.contact_viewed`, D3). Lists never include addresses.

**API**

| Route                            | Permission      | Notes                                                                                        |
| -------------------------------- | --------------- | -------------------------------------------------------------------------------------------- |
| `GET /admin/orders`              | `payments.read` | New. Zod query schema; `orderNo` exact match; buyer resolved to ids first; max page size 50. |
| `GET /admin/orders/:id`          | `payments.read` | New. Masked contact data.                                                                    |
| `POST /admin/orders/:id/contact` | `payments.read` | D3 approved. Returns unmasked address/phone, audited, rate-limited.                          |

Permission choice (D2): reuse `payments.read` (what the nav already uses; finance_admin needs orders to work refunds)
rather than adding `orders.read`.

## 4. Reports (`/admin/reports`)

**Status: built** (web only, step 3 of §7). `apps/web/src/pages/admin/reports/index.tsx` lists one card per CSV export
from the shared list `apps/web/src/pages/admin/analytics/exports.ts` (also used by `/admin/analytics`). Each card says
what the file contains and which permission downloads it, has its own from/to dates (empty = the API's default last 30
days; the chosen range is shown with the Thai/English date formatter) and downloads through the same `ExportButtons`
helper as the analytics page. Cards are hidden with `useAuth().canAny` on the permissions of the dashboard section each
export mirrors; that list mirrors the API's section rules (`analytics/admin.service.ts`), which still re-check every
download, so it is only a UI convenience. The nav entry and route guard stay on `reports.read`; a viewer holding
`reports.read` but no export permission sees an empty state. Tests: `apps/web/test/admin-reports.test.tsx`.

Plan as approved:

No new data and no new API: a catalogue page of the reports that already exist, each with what it contains, who may
download it and a date range picker that calls the existing `GET /admin/analytics/export?section=…` (already
permission-checked per section, audited and rate-limited). Sections the viewer may not export are hidden. Links to the
`/admin/analytics` dashboard and the AI usage report (`/admin/ai`). New report types (e.g. scheduled e-mail reports) are
out of scope.

## 5. Cross-cutting

**Audit log**: every new write is audited (`farm.archived/restored` with `via: 'platform'` and reason;
`admin.order.contact_viewed`). Reads of lists/details are not audited (same as users/registrations today), except the
contact reveal.

**Indexes** (declared in the models, created by `db indexes --apply`; no migration needed):

| Collection     | Index                                       | For                                             |
| -------------- | ------------------------------------------- | ----------------------------------------------- |
| `orders`       | `{ status: 1, createdAt: -1, _id: -1 }`     | admin list filtered by status, newest first     |
| `orders`       | `{ buyerId: 1, createdAt: -1, _id: -1 }`    | exists — buyer filter                           |
| `orders`       | `{ createdAt: 1 }`, `{ orderNo: 1 }`        | exist — date range, order number                |
| `farms`        | `{ 'location.province': 1, createdAt: -1 }` | admin farm list by province                     |
| `farm_members` | `{ userId: 1 }`                             | exists — owner filter (owner ids → their farms) |

Each list query gets a `test/qa/query-plans.test.ts` case (IXSCAN, no COLLSCAN), like the existing admin lists.

**QA gates**: new routes change `routes.snapshot.txt`; the permission matrix gains the new routes under `farms.read`,
`farms.manage`, `payments.read` (and `farms.archive` if D1). No route is public or self-service, so
`authz-allowlists.ts` does not change. If D1 adds `farms.archive`, it goes into `PERMISSION_KEYS`, `rbac/definitions.ts`
(admin and super_admin only), `syncRbac`, the admin i18n permission names, and the permission-matrix snapshot.

**i18n**: all new text in `components/admin/i18n.tsx` catalogs (TH and EN, same keys). **Mobile**: none (admin is web only).

## 6. Decisions needed

| #   | Question                                                                          | Recommendation                                                                                                                         |
| --- | --------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | May platform staff archive/restore a farm? (Today only its owner can, by design.) | Yes, with a **new** permission `farms.archive` (admin, super_admin), mandatory reason, owner notified. Not by widening `farms.manage`. |
| D2  | Which permission guards the orders pages?                                         | Reuse `payments.read`.                                                                                                                 |
| D3  | Show buyers' delivery address/phone to staff?                                     | Masked by default; an audited "show contact" action.                                                                                   |
| D4  | Farm **suspension** (a state other than archived)?                                | Not now. It needs a new `FarmStatus` value that every client handles (expand → migrate → contract); plan separately if needed.         |

## 7. Order of work (one PR each)

1. **Orders read-only** (done, includes 5. contact reveal) — `GET /admin/orders`, `/admin/orders/:id`, the order index, page + tests (API, query plans,
   authz/permission snapshots, web unit tests, e2e: finance admin finds an order by number).
2. **Farms read-only** — `GET /admin/farms`, `/admin/farms/:id`, province index, pages + tests. **Built.**
3. **Reports catalogue** — web only, on the existing export API. **Done** (see §4).
4. **Platform archive/restore** (D1) — permission, endpoints, audit, owner notification, UI, tests. **Built.**
5. **Contact reveal** (only if D3) — endpoint, audit, UI.

Each PR follows CLAUDE.md: read this plan and `admin.md` first, regenerate QA snapshots after reviewing authorization,
update `docs/architecture/admin.md` ("Sections whose backend does not exist") as each section goes live.
