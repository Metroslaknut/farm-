import type { Request, RequestHandler } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import type { ApiEnv } from '@farmplus/config/server';
import { HttpError } from '../lib/errors';
import { MongoRateLimitStore } from './rate-limit-store';

const passthrough: RequestHandler = (_req, _res, next) => next();

/**
 * Fixed-window limiter, per client IP unless `key` says otherwise. The counters live in MongoDB (`rate_limits`), shared
 * by every API instance; `name` keeps each limiter's counters apart. If the database cannot be reached the request is
 * let through (a limiter must not take the API down with it).
 */
export function limiter(
  env: ApiEnv,
  options: { name: string; windowMs: number; limit: number; key?: (req: Request) => string },
): RequestHandler {
  if (!env.RATE_LIMIT_ENABLED) return passthrough;
  return rateLimit({
    windowMs: options.windowMs,
    limit: options.limit,
    store: new MongoRateLimitStore(options.name),
    passOnStoreError: true,
    ...(options.key ? { keyGenerator: options.key } : {}),
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, _res, next) =>
      next(new HttpError(429, 'RATE_LIMITED', 'Too many requests, please try again later')),
  });
}

const MINUTE = 60_000;

/** Client address + the account being signed in to: one person's mistakes do not lock others on the same network. */
const ipAndAccount = (req: Request): string => {
  const identifier = (req.body as { identifier?: unknown } | undefined)?.identifier;
  const account =
    typeof identifier === 'string' ? identifier.trim().toLowerCase().slice(0, 254) : '';
  return `${ipKeyGenerator(req.ip ?? '')}|${account}`;
};

/**
 * The API's limiters. `scope` names the router that uses them (its function name): each router keeps its own counters,
 * as it did when every router held its limiters in memory, while every API instance shares them.
 */
export const rateLimits = (env: ApiEnv, scope: string) => {
  const l = (name: string, options: Omit<Parameters<typeof limiter>[1], 'name'>) =>
    limiter(env, { ...options, name: `${scope}.${name}` });
  return {
    register: l('register', { windowMs: 60 * MINUTE, limit: 10 }),
    /** Password sign-in: 10 tries per account per client address… */
    login: l('login', { windowMs: 15 * MINUTE, limit: 10, key: ipAndAccount }),
    /** …and a ceiling per address, so one client cannot try many accounts (shared offices and carrier NAT fit under it). */
    loginAddress: l('loginAddress', { windowMs: 15 * MINUTE, limit: 100 }),
    /**
     * Google/Facebook sign-in, its own budget (one sign-in is three requests: start, callback, exchange): 20 sign-ins per
     * address per 15 minutes, never spent by password attempts.
     */
    oauth: l('oauth', { windowMs: 15 * MINUTE, limit: 60 }),
    mfa: l('mfa', { windowMs: 15 * MINUTE, limit: 10 }),
    refresh: l('refresh', { windowMs: 15 * MINUTE, limit: 60 }),
    sensitive: l('sensitive', { windowMs: 60 * MINUTE, limit: 10 }),
    /** Adding farm members by e-mail reveals whether an account exists, so it is throttled. */
    members: l('members', { windowMs: 60 * MINUTE, limit: 30 }),
    /** Community feed (Part 09). */
    post: l('post', { windowMs: 60 * MINUTE, limit: 30 }),
    comment: l('comment', { windowMs: 60 * MINUTE, limit: 120 }),
    react: l('react', { windowMs: 60 * MINUTE, limit: 600 }),
    follow: l('follow', { windowMs: 60 * MINUTE, limit: 120 }),
    report: l('report', { windowMs: 60 * MINUTE, limit: 30 }),
    /** Video & live (Part 10). */
    upload: l('upload', { windowMs: 60 * MINUTE, limit: 20 }),
    view: l('view', { windowMs: 60 * MINUTE, limit: 1200 }),
    // Help centre "was this helpful?" (public, anonymous): enough for one reader, not for stuffing the counters.
    helpFeedback: l('helpFeedback', { windowMs: 60 * MINUTE, limit: 30 }),
    /** The help assistant (public search, AI answers for members within their daily limit). */
    assistant: l('assistant', { windowMs: 15 * MINUTE, limit: 60 }),
    playback: l('playback', { windowMs: 60 * MINUTE, limit: 1200 }),
    // processing-status polls from the upload screens: one every 3 s for their whole polling window
    videoRefresh: l('videoRefresh', { windowMs: 15 * MINUTE, limit: 300 }),
    /**
     * Public device-uploaded animal photos (served from the database without a token). Generous because pages show many
     * photos and several users can share one IP (mobile carrier NAT); browsers cache each photo for a day.
     */
    photoRead: l('photoRead', { windowMs: 15 * MINUTE, limit: 600 }),
    live: l('live', { windowMs: 60 * MINUTE, limit: 20 }),
    /** Marketplace (Part 11). */
    listing: l('listing', { windowMs: 60 * MINUTE, limit: 40 }),
    offer: l('offer', { windowMs: 60 * MINUTE, limit: 120 }),
    /** Orders & shipping (Part 12). */
    order: l('order', { windowMs: 60 * MINUTE, limit: 120 }),
    quote: l('quote', { windowMs: 60 * MINUTE, limit: 60 }),
    /** Analytics (Part 16): dashboards are recalculated per request unless cached; exports are heavier. */
    dashboard: l('dashboard', { windowMs: 60 * MINUTE, limit: 240 }),
    dashboardExport: l('dashboardExport', { windowMs: 60 * MINUTE, limit: 30 }),
    /** Notifications & chat (Part 17). Sending is also capped per user in the database (settings), across instances. */
    notifications: l('notifications', { windowMs: 15 * MINUTE, limit: 600 }),
    chatRead: l('chatRead', { windowMs: 15 * MINUTE, limit: 900 }),
    chatSend: l('chatSend', { windowMs: 15 * MINUTE, limit: 120 }),
    /** AI assessments (Part 15). */
    assessment: l('assessment', { windowMs: 60 * MINUTE, limit: 60 }),
    /** Shop (Part 14): cart edits and reviews. */
    cart: l('cart', { windowMs: 60 * MINUTE, limit: 600 }),
    review: l('review', { windowMs: 60 * MINUTE, limit: 30 }),
    /** Finance (Part 13): starting payments and withdrawals, and staff money actions. */
    payment: l('payment', { windowMs: 60 * MINUTE, limit: 30 }),
    money: l('money', { windowMs: 60 * MINUTE, limit: 60 }),
  };
};
