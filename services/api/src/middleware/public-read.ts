import type { RequestHandler, Response } from 'express';

/**
 * Public catalogue browsing (marketplace listings, shop products, animal types): read-only routes that signed-out
 * visitors may call. They run after `authenticateOptional`, so `req.actor` is set when a valid token was sent.
 */

/** Applies `limiter` to signed-out visitors only (per address, against scraping); members keep their own limits. */
export const forGuests =
  (limiter: RequestHandler): RequestHandler =>
  (req, res, next) =>
    req.actor ? next() : limiter(req, res, next);

/**
 * A signed-out answer is the same for everyone and may be cached briefly by browsers and CDNs; a member's answer has
 * personal fields (favourites, own offers, seller side) and must never be stored by a shared cache.
 */
export function publicCache(res: Response, signedIn: boolean): void {
  res.setHeader('vary', 'Authorization');
  res.setHeader('cache-control', signedIn ? 'private, no-store' : 'public, max-age=60');
}
