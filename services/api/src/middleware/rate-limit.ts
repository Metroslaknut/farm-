import type { Request, RequestHandler } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import type { ApiEnv } from '@farmplus/config/server';
import { HttpError } from '../lib/errors';
import { MongoRateLimitStore } from './rate-limit-store';

const passthrough: RequestHandler = (_req, _res, next) => next();

type Limiter = RequestHandler & { rateLimitStore?: MongoRateLimitStore };

/**
 * Fixed-window limiter, per client IP unless `key` says otherwise. The counters live in MongoDB (`rate_limits`), shared
 * by every API instance (code review M-20); `rateLimits` names each one so their counters stay apart. If the database
 * cannot be reached the request is let through: a limiter must not take the API down with it.
 */
export function limiter(
  env: ApiEnv,
  options: { windowMs: number; limit: number; key?: (req: Request) => string },
): RequestHandler {
  if (!env.RATE_LIMIT_ENABLED) return passthrough;
  const store = new MongoRateLimitStore();
  const handler: Limiter = rateLimit({
    windowMs: options.windowMs,
    limit: options.limit,
    store,
    passOnStoreError: true,
    ...(options.key ? { keyGenerator: options.key } : {}),
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, _res, next) =>
      next(new HttpError(429, 'RATE_LIMITED', 'Too many requests, please try again later')),
  });
  handler.rateLimitStore = store;
  return handler;
}

/**
 * The API's limiters for one router. `scope` names that router (its function name), so each router keeps its own
 * counters, as it did when every router held its limiters in memory; each limiter is named after its key.
 */
export function rateLimits(env: ApiEnv, scope = 'api') {
  const limits = rateLimitTable(env);
  for (const [name, handler] of Object.entries(limits))
    (handler as Limiter).rateLimitStore?.setName(`${scope}.${name}`);
  return limits;
}

const MINUTE = 60_000;

/** The registered device being unlocked (falls back to the client address for malformed bodies). */
const byDevice = (req: Request): string => {
  const deviceId = (req.body as { deviceId?: unknown } | undefined)?.deviceId;
  return typeof deviceId === 'string' && /^[0-9a-f]{24}$/.test(deviceId)
    ? `device|${deviceId}`
    : `device-ip|${ipKeyGenerator(req.ip ?? '')}`;
};

/** Client address + the account being signed in to: one person's mistakes do not lock others on the same network. */
const ipAndAccount = (req: Request): string => {
  const identifier = (req.body as { identifier?: unknown } | undefined)?.identifier;
  const account =
    typeof identifier === 'string' ? identifier.trim().toLowerCase().slice(0, 254) : '';
  return `${ipKeyGenerator(req.ip ?? '')}|${account}`;
};

const rateLimitTable = (env: ApiEnv) => ({
  register: limiter(env, { windowMs: 60 * MINUTE, limit: 10 }),
  /** Password sign-in: 10 tries per account per client address… */
  login: limiter(env, { windowMs: 15 * MINUTE, limit: 10, key: ipAndAccount }),
  /** …and a ceiling per address, so one client cannot try many accounts (shared offices and carrier NAT fit under it). */
  loginAddress: limiter(env, { windowMs: 15 * MINUTE, limit: 100 }),
  /**
   * Google/Facebook sign-in, its own budget (one sign-in is three requests: start, callback, exchange): 20 sign-ins per
   * address per 15 minutes, never spent by password attempts.
   */
  oauth: limiter(env, { windowMs: 15 * MINUTE, limit: 60 }),
  mfa: limiter(env, { windowMs: 15 * MINUTE, limit: 10 }),
  // Device quick unlock has its own limits (never shared with the password login, QA #13): per address, and per
  // device so one phone's PIN cannot be tried from many addresses (the server also locks the device itself).
  deviceLogin: limiter(env, { windowMs: 15 * MINUTE, limit: 30 }),
  // Passkey sign-in (options + answer): its own limit per address, not shared with /login.
  passkeyLogin: limiter(env, { windowMs: 15 * MINUTE, limit: 60 }),
  deviceLoginDevice: limiter(env, { windowMs: 15 * MINUTE, limit: 10, key: byDevice }),
  refresh: limiter(env, { windowMs: 15 * MINUTE, limit: 60 }),
  sensitive: limiter(env, { windowMs: 60 * MINUTE, limit: 10 }),
  /** Adding farm members by e-mail reveals whether an account exists, so it is throttled. */
  members: limiter(env, { windowMs: 60 * MINUTE, limit: 30 }),
  /** Community feed (Part 09). */
  post: limiter(env, { windowMs: 60 * MINUTE, limit: 30 }),
  comment: limiter(env, { windowMs: 60 * MINUTE, limit: 120 }),
  react: limiter(env, { windowMs: 60 * MINUTE, limit: 600 }),
  follow: limiter(env, { windowMs: 60 * MINUTE, limit: 120 }),
  report: limiter(env, { windowMs: 60 * MINUTE, limit: 30 }),
  /** Video & live (Part 10). */
  upload: limiter(env, { windowMs: 60 * MINUTE, limit: 20 }),
  /** Shop product photos: the browser sends two sizes per photo and a product holds up to 8, so 120/hour. */
  productPhoto: limiter(env, { windowMs: 60 * MINUTE, limit: 120 }),
  view: limiter(env, { windowMs: 60 * MINUTE, limit: 1200 }),
  // Help centre "was this helpful?" (public, anonymous): enough for one reader, not for stuffing the counters.
  helpFeedback: limiter(env, { windowMs: 60 * MINUTE, limit: 30 }),
  /** The help assistant (public search, AI answers for members within their daily limit). */
  assistant: limiter(env, { windowMs: 15 * MINUTE, limit: 60 }),
  playback: limiter(env, { windowMs: 60 * MINUTE, limit: 1200 }),
  // processing-status polls from the upload screens: one every 3 s for their whole polling window
  videoRefresh: limiter(env, { windowMs: 15 * MINUTE, limit: 300 }),
  /**
   * Public device-uploaded animal photos (served from the database without a token). Generous because pages show many
   * photos and several users can share one IP (mobile carrier NAT); browsers cache each photo for a day.
   */
  photoRead: limiter(env, { windowMs: 15 * MINUTE, limit: 600 }),
  live: limiter(env, { windowMs: 60 * MINUTE, limit: 20 }),
  /** Marketplace (Part 11). */
  listing: limiter(env, { windowMs: 60 * MINUTE, limit: 40 }),
  offer: limiter(env, { windowMs: 60 * MINUTE, limit: 120 }),
  /** Orders & shipping (Part 12). */
  order: limiter(env, { windowMs: 60 * MINUTE, limit: 120 }),
  quote: limiter(env, { windowMs: 60 * MINUTE, limit: 60 }),
  /** Analytics (Part 16): dashboards are recalculated per request unless cached; exports are heavier. */
  dashboard: limiter(env, { windowMs: 60 * MINUTE, limit: 240 }),
  dashboardExport: limiter(env, { windowMs: 60 * MINUTE, limit: 30 }),
  /** Notifications & chat (Part 17). Sending is also capped per user in the database (settings), across instances. */
  notifications: limiter(env, { windowMs: 15 * MINUTE, limit: 600 }),
  chatRead: limiter(env, { windowMs: 15 * MINUTE, limit: 900 }),
  chatSend: limiter(env, { windowMs: 15 * MINUTE, limit: 120 }),
  /** AI assessments (Part 15). */
  assessment: limiter(env, { windowMs: 60 * MINUTE, limit: 60 }),
  /** Shop (Part 14): cart edits and reviews. */
  cart: limiter(env, { windowMs: 60 * MINUTE, limit: 600 }),
  review: limiter(env, { windowMs: 60 * MINUTE, limit: 30 }),
  /** Finance (Part 13): starting payments and withdrawals, and staff money actions. */
  payment: limiter(env, { windowMs: 60 * MINUTE, limit: 30 }),
  money: limiter(env, { windowMs: 60 * MINUTE, limit: 60 }),
  /** Admin orders: revealing a buyer's delivery contact (audited), per staff account. */
  orderContact: limiter(env, {
    windowMs: 60 * MINUTE,
    limit: 30,
    key: (req) => req.actor?.userId ?? ipKeyGenerator(req.ip ?? ''),
  }),
  /** Signed-out catalogue browsing (listings, products, animal types): per address, against scraping. */
  publicBrowse: limiter(env, { windowMs: 15 * MINUTE, limit: 300 }),
});
