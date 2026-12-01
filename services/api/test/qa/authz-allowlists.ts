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
};

/** Signature-authenticated machine endpoints: anonymous callers must be refused (401), never served. */
export const WEBHOOKS = [
  'POST /api/v1/webhooks/video',
  'POST /api/v1/webhooks/shipping',
  'POST /api/v1/webhooks/payments',
];

/** Routes a signed-in user with NO roles and NO farm may successfully call: personal data and public browsing only. */
export const SELF_SERVICE: Set<string> = new Set([
  'GET /api/v1/health',
  'GET /api/v1/ready',
  'GET /api/v1/auth/me',
  // A new browser tab of the same person gets its own session (tab hand-off): the caller's own account only, same
  // second-factor state, listed and revocable under /auth/sessions, audited, rate limited.
  'POST /api/v1/auth/session/handoff',
  // The caller's own quick-unlock devices (names, platform, last use; never keys or hashes).
  'GET /api/v1/auth/devices',
  // The caller's own passkeys (names and dates; never keys).
  'GET /api/v1/auth/passkeys',
  'GET /api/v1/auth/oauth/providers',
  'GET /api/v1/users/me',
  // The caller's own guided-tour progress (scoped to userId from the token; nothing about other people).
  'GET /api/v1/me/tours',
  'PUT /api/v1/me/tours/:tourId',
  // Contextual tips: the caller's own situation (farm tips only with ?farmId= the caller can see, else 404) and the
  // caller's own hide / snooze choices, keyed by userId from the token.
  'GET /api/v1/assistant/suggestions',
  'PUT /api/v1/me/assistant-tips/:key',
  'DELETE /api/v1/users/:id/follow',
  'GET /api/v1/registrations/mine',
  'GET /api/v1/farms',
  // Onboarding state of the caller only (their own memberships + whether they may create a farm).
  'GET /api/v1/farms/me',
  // The caller's own farm invitations and join requests (scoped to userId; nothing about other people).
  'GET /api/v1/farm-invitations',
  'GET /api/v1/animal-types',
  'GET /api/v1/posts',
  'GET /api/v1/posts/public',
  'GET /api/v1/posts/hashtags/trending',
  'POST /api/v1/posts/:id/poll-votes',
  'POST /api/v1/posts/:id/saved',
  'DELETE /api/v1/posts/:id/saved',
  'POST /api/v1/posts/:id/hide',
  'DELETE /api/v1/posts/:id/hide',
  'POST /api/v1/posts/:id/share',
  'GET /api/v1/stories',
  'GET /api/v1/stories/public',
  'GET /api/v1/groups',
  'GET /api/v1/groups/:id',
  'GET /api/v1/groups/:id/posts',
  'GET /api/v1/groups/:id/members',
  'POST /api/v1/groups',
  'PATCH /api/v1/groups/:id',
  'POST /api/v1/groups/:id/archive',
  'POST /api/v1/groups/:id/join',
  'DELETE /api/v1/groups/:id/membership',
  'POST /api/v1/groups/:id/posts',
  'GET /api/v1/stories/:id',
  'GET /api/v1/stories/:id/viewers',
  'POST /api/v1/stories',
  'POST /api/v1/stories/:id/views',
  'POST /api/v1/stories/:id/reactions',
  'DELETE /api/v1/stories/:id/reactions',
  'POST /api/v1/stories/:id/replies',
  'DELETE /api/v1/stories/:id',
  'GET /api/v1/marketplace/listings',
  'GET /api/v1/marketplace/favorites',
  // Whether the caller may sell: their own roles + one non-sensitive setting, read-only.
  'GET /api/v1/marketplace/sell-eligibility',
  'DELETE /api/v1/marketplace/listings/:id/favorite',
  'GET /api/v1/marketplace/negotiations',
  'GET /api/v1/shop/categories',
  'GET /api/v1/shop/products',
  'GET /api/v1/shop/products/:id/reviews',
  'GET /api/v1/shop/cart',
  'DELETE /api/v1/shop/cart/items/:productId',
  'DELETE /api/v1/shop/cart',
  'GET /api/v1/orders',
  'GET /api/v1/videos/limits',
  'GET /api/v1/videos',
  'GET /api/v1/videos/public/:id/playback',
  'GET /api/v1/live',
  'GET /api/v1/live/:id/comments',
  'POST /api/v1/live/:id/comments',
  'POST /api/v1/live/:id/viewers/heartbeat',
  'DELETE /api/v1/live/:id/viewers/heartbeat',
  'GET /api/v1/live/public',
  // Whether the caller may start a live stream: their own roles + one non-sensitive setting, read-only.
  'GET /api/v1/live/eligibility',
  'GET /api/v1/wallet',
  'GET /api/v1/wallet/transactions',
  'GET /api/v1/wallet/withdrawals',
  'GET /api/v1/notifications',
  'GET /api/v1/notifications/unread-count',
  'GET /api/v1/notifications/preferences',
  'POST /api/v1/notifications/read-all',
  'GET /api/v1/conversations',
  'GET /api/v1/analytics/definitions',
]);
