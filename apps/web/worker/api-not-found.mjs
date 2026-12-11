/**
 * The web Worker runs this script only for `/api/*` (`assets.run_worker_first` in wrangler.jsonc); every other path is
 * served straight from the static assets. The API lives on its own host, so an `/api/…` request that reaches the web
 * host is a client bug (for example a relative media URL, staging QA 2026-12-10 Q1). Answer with the API's own 404
 * shape instead of the SPA's index.html with status 200, so the mistake shows up at once.
 */
export default {
  fetch(request) {
    const { pathname } = new URL(request.url);
    const body = JSON.stringify({
      error: {
        code: 'NOT_FOUND',
        message: `Route not found on the web host: ${request.method} ${pathname}`,
      },
    });
    return new Response(body, {
      status: 404,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      },
    });
  },
};
