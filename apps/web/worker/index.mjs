/**
 * The web Worker. It runs only for the paths in `assets.run_worker_first` (wrangler.jsonc); every other path is served
 * straight from the static assets.
 * - `/api/*`: 404 JSON (the API has its own host; see ./api-not-found.mjs).
 * - `/community/posts/:id`: the app's index.html with link-preview tags for that post (see ./og.mjs).
 */
import apiNotFound from './api-not-found.mjs';
// Written by scripts/render-headers.mjs at build time (the deploy unpacks dist/ before wrangler bundles this file).
import pageHeaders from '../dist/_worker-headers.json';
import { postIdFromPath, sharedPostPage } from './og.mjs';

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === '/api' || pathname.startsWith('/api/')) return apiNotFound.fetch(request);
    const postId = postIdFromPath(pathname);
    if (postId && (request.method === 'GET' || request.method === 'HEAD'))
      return sharedPostPage(request, env, postId, pageHeaders);
    return env.ASSETS.fetch(request);
  },
};
