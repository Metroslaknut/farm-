/**
 * Reviewed allow-lists for the authorization matrix. Adding to any of these is a SECURITY DECISION: write the reason next to
 * the entry and have it reviewed. The tests fail on any route that behaves more openly than listed.
 */

/** Routes any caller may reach WITHOUT signing in, and why. */
export const PUBLIC_ANONYMOUS: Record<string, string> = {
  'GET /health': 'liveness probe',
  'GET /ready': 'readiness probe',
  'GET /api/v1/health': 'liveness probe',
  'GET /api/v1/ready': 'readiness probe',
  'POST /api/v1/auth/register': 'sign-up (rate limited, validated, buyer role only)',
  'POST /api/v1/auth/login': 'sign-in (rate limited, lockout)',
  'POST /api/v1/auth/device-login':
    'quick unlock on a registered phone: needs the device key plus its PIN or Face ID key (own rate limits, server-side lock)',
  'POST /api/v1/auth/passkeys/login/options':
    'passkey sign-in: a one-time challenge (5 min, server-side), no account named (rate limited)',
  'POST /api/v1/auth/passkeys/login':
    'passkey sign-in: needs a signature by a registered passkey with user verification over that challenge',
  'POST /api/v1/auth/mfa/verify': 'second factor, needs a short-lived mfa token',
  'POST /api/v1/auth/refresh': 'needs a valid refresh token (rotation + reuse detection)',
  'POST /api/v1/auth/password/forgot': 'does not reveal whether the account exists',
  'POST /api/v1/auth/password/reset': 'needs a single-use emailed token',
  'POST /api/v1/auth/verify/resend': 'does not reveal whether the account exists',
  'POST /api/v1/auth/verify/email': 'needs a single-use emailed token',
  'POST /api/v1/auth/verify/phone': 'needs a one-time code (5 guesses)',
  'GET /api/v1/auth/oauth/providers': 'which social sign-in buttons to show (provider names only)',
  'GET /api/v1/auth/oauth/:provider/start':
    'starts Google/Facebook sign-in; the return URL must be on OAUTH_RETURN_URLS (rate limited)',
  'GET /api/v1/auth/oauth/:provider/callback':
    'provider redirect; needs a single-use 10-minute state (rate limited)',
  'POST /api/v1/auth/oauth/exchange':
    'needs a single-use 2-minute ticket AND the verifier of the device that started (rate limited)',
  'POST /api/v1/media/dev/uploads/:id':
    'development mock provider only (absent in production, see ops tests)',
  'GET /api/v1/media/dev/files/:id':
    'development mock provider only (absent in production, see ops tests)',
  'POST /api/v1/help/feedback':
    'help centre "was this helpful?": anonymous counters only (slug, locale, yes/no), returns nothing, rate limited',
  'POST /api/v1/assistant/ask':
    "help assistant: guests get help-article search only (public content, no AI call); a valid token unlocks AI answers within daily limits; never returns anyone's data, rate limited",
  'GET /api/v1/animal-photos/:key':
    'device-uploaded animal photo for <img> tags (no token possible); the 192-bit random key is the capability, images only',
  'GET /api/v1/posts/public':
    'public read-only community feed; published public posts only, optional viewer state, rate limited',
  'GET /api/v1/posts/:id/public':
    'one public post for a shared link and the web link preview: published public posts outside groups only (others 404, indistinguishable from missing), public author fields only, rate limited',
  'GET /api/v1/posts/:id/comments':
    'public post comments read: visitors see comments of published public posts outside groups only (others 404), no viewer state, rate limited; writing needs sign-in',
  'GET /api/v1/stories/public':
    'public read-only discovery of published, unexpired public stories; optional viewer state, rate limited',
  'GET /api/v1/groups':
    'public group discovery returns only active public group details, rate limited',
  'GET /api/v1/groups/:id':
    'public group details are readable; private group details remain hidden from non-members',
  'GET /api/v1/groups/:id/posts':
    'public group feed returns approved posts only; private group posts remain hidden from non-members',
  'GET /api/v1/live/public':
    'public read-only live discovery; public active streams only, optional viewer state, rate limited',
  'GET /api/v1/videos/public/:id/playback':
    'short-lived playback URL for a published public video only, rate limited; no asset identifiers exposed',
  // Public catalogue browsing (fix prompt 2026-12-02, task 1): published listings and products of every seller, the
  // open shop categories and the active animal-type catalogue. Read-only; DTOs carry no phone, e-mail, address or
  // coordinates (seller = public author, location = province/district); personal fields are false for visitors.
  // Signed-out callers have their own per-address limit and get a short public cache.
  'GET /api/v1/marketplace/listings':
    'public catalogue browsing: published (ACTIVE) listings of every seller',
  'GET /api/v1/marketplace/listings/:id':
    'public catalogue browsing: a published listing (draft, pending, paused or rejected ones answer 404)',
  'GET /api/v1/shop/categories': 'public catalogue browsing: shop categories',
  'GET /api/v1/shop/products': 'public catalogue browsing: ACTIVE products in open categories',
  'GET /api/v1/shop/products/:id':
    'public catalogue browsing: an ACTIVE product in an open category',
  'GET /api/v1/shop/products/:id/reviews':
    'public catalogue browsing: published reviews of a product',
  'GET /api/v1/animal-types':
    'public catalogue browsing: the active animal types and breeds (marketplace filters)',
};

/** Signature-authenticated machine endpoints: anonymous callers must be refused (401), never served. */
export const WEBHOOKS = [
  'POST /api/v1/webhooks/video',
  'POST /api/v1/webhooks/shipping',
  'POST /api/v1/webhooks/payments',
];

/**
 * Routes a signed-in user with NO roles and NO farm may successfully call (with the matrix's generic request: placeholder
 * ids, empty body), and why: personal data and public browsing only. Only routes that really answer 2xx/3xx belong here —
 * a test fails on any entry that does not, because an unused entry would hide a regression on that route. Routes a plain
 * user can use only with a real resource (their own group, story, comment…) are covered by their feature suites instead.
 */
export const SELF_SERVICE_REASONS: Record<string, string> = {
  'GET /api/v1/health': 'liveness probe (also public)',
  'GET /api/v1/ready': 'readiness probe (also public)',
  'GET /api/v1/auth/me': "the caller's own account",
  'GET /api/v1/auth/devices':
    "the caller's own quick-unlock devices (names, platform, last use; never keys or hashes)",
  'GET /api/v1/auth/passkeys': "the caller's own passkeys (names and dates; never keys)",
  'POST /api/v1/auth/session/handoff':
    'a new browser tab of the same person gets its own session (tab hand-off): the caller’s own account only, same second-factor state, listed and revocable under /auth/sessions, audited, rate limited',
  'GET /api/v1/auth/oauth/providers': 'social sign-in provider names (also public)',
  'GET /api/v1/users/me': "the caller's own profile",
  'GET /api/v1/me/tours':
    "the caller's own guided-tour progress (scoped to userId from the token; nothing about other people)",
  'GET /api/v1/assistant/suggestions':
    "contextual tips for the caller's own situation (farm tips only with ?farmId= the caller can see, else 404)",
  'GET /api/v1/users/me/friends':
    "the caller's own mutual follows (scoped to userId from the token; public author card only: id, name, avatar)",
  'GET /api/v1/users/me/friend-requests':
    "the caller's own followers who are not followed back (scoped to userId from the token; public author card only)",
  'POST /api/v1/users/me/friend-requests/:userId/decline':
    "marks a follow OF the caller as declined (filter includes followeeId = caller); never touches anyone else's edge; idempotent",
  'DELETE /api/v1/users/:id/follow':
    'unfollow: removes only the caller’s own follow edge; idempotent, reveals nothing',
  'GET /api/v1/registrations/mine': "the caller's own seller/farm registration requests",
  'GET /api/v1/farms': 'farms the caller belongs to (empty without a farm)',
  'GET /api/v1/farms/me':
    'onboarding state of the caller only (their own memberships + whether they may create a farm)',
  'GET /api/v1/farm-invitations':
    "the caller's own farm invitations and join requests (scoped to userId; nothing about other people)",
  'GET /api/v1/animal-types': 'reference catalogue of animal types and breeds (no user data)',
  'GET /api/v1/posts': 'community feed, filtered by what the caller may see',
  'GET /api/v1/posts/public': 'public community feed (also anonymous)',
  'GET /api/v1/posts/hashtags/trending': 'hashtag counts aggregated from public posts',
  'DELETE /api/v1/posts/:id/saved': 'un-save: the caller’s own bookmark only; idempotent',
  'DELETE /api/v1/posts/:id/hide': 'un-hide: the caller’s own feed preference only; idempotent',
  'GET /api/v1/stories': 'stories feed, filtered by what the caller may see',
  'GET /api/v1/stories/public': 'public stories (also anonymous)',
  'GET /api/v1/groups': 'public group discovery (also anonymous)',
  'GET /api/v1/marketplace/listings': 'public marketplace browsing (active listings only)',
  'GET /api/v1/marketplace/favorites': "the caller's own favourite listings",
  'GET /api/v1/marketplace/sell-eligibility':
    'whether the caller may sell: their own roles + one non-sensitive setting, read-only',
  'DELETE /api/v1/marketplace/listings/:id/favorite':
    'un-favourite: the caller’s own favourite only; idempotent',
  'GET /api/v1/marketplace/negotiations': 'negotiations the caller is a party to',
  'GET /api/v1/shop/categories': 'public shop catalogue',
  'GET /api/v1/shop/products': 'public shop catalogue (published products only)',
  'GET /api/v1/shop/products/:id/reviews': 'public reviews of a product (empty for an unknown id)',
  'GET /api/v1/shop/cart': "the caller's own cart",
  'DELETE /api/v1/shop/cart/items/:productId':
    "removes a line from the caller's own cart; idempotent",
  'DELETE /api/v1/shop/cart': "empties the caller's own cart",
  'GET /api/v1/orders': "the caller's own orders as a buyer",
  'GET /api/v1/videos/limits': 'upload limits (configuration values, no user data)',
  'GET /api/v1/videos': 'videos the caller may see (published, by visibility)',
  'GET /api/v1/live': 'live streams the caller may see (by visibility)',
  'GET /api/v1/live/public': 'public live discovery (also anonymous)',
  'GET /api/v1/live/eligibility':
    'whether the caller may start a live stream: their own roles + one non-sensitive setting, read-only',
  'GET /api/v1/wallet': "the caller's own wallet",
  'GET /api/v1/wallet/transactions': "the caller's own wallet transactions",
  'GET /api/v1/wallet/withdrawals': "the caller's own withdrawal requests",
  'GET /api/v1/notifications': "the caller's own notifications",
  'GET /api/v1/notifications/unread-count': "the caller's own unread counters",
  'GET /api/v1/notifications/preferences': "the caller's own notification settings",
  'POST /api/v1/notifications/read-all': "marks only the caller's own notifications as read",
  'GET /api/v1/conversations': 'chat conversations the caller takes part in',
  'GET /api/v1/analytics/definitions':
    'metric definitions (how each figure is calculated), no data; any signed-in user',
};

export const SELF_SERVICE: Set<string> = new Set(Object.keys(SELF_SERVICE_REASONS));
