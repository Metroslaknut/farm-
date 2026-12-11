/**
 * Link previews for shared posts. Facebook, LINE, X and the like read `og:*` / `twitter:*` tags from the HTML and do not
 * run the app, so the Worker writes them into `index.html` for `/community/posts/:id` before sending it.
 *
 * The post comes from the API's public read (`GET /api/v1/posts/:id/public`): published, public posts outside groups
 * only. Anything else (followers-only, private, deleted, a group post, the API down) gets FARM+'s generic tags, so a
 * preview never shows what the link's visitor could not see.
 *
 * Plain functions without Worker globals, so they are unit-tested in Node (apps/web/test/worker-og.test.ts).
 */

const POST_PATH = /^\/community\/posts\/([a-f0-9]{24})\/?$/;
const DESCRIPTION_MAX = 150;

export const GENERIC = {
  title: 'FARM+ ชุมชน',
  description: 'ชุมชนคนเลี้ยงสัตว์ แบ่งปันเรื่องฟาร์ม ซื้อขายสัตว์และสินค้าเกษตรใน FARM+',
};

/** The post id in a shared link's path, or undefined for any other path. */
export function postIdFromPath(pathname) {
  return POST_PATH.exec(pathname)?.[1];
}

export function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/** One line of at most `max` characters (whole code points, so Thai and emoji are never cut in half). */
export function excerpt(text, max = DESCRIPTION_MAX) {
  const flat = String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  const chars = Array.from(flat);
  return chars.length <= max
    ? flat
    : `${chars
        .slice(0, max - 1)
        .join('')
        .trimEnd()}…`;
}

/** Media URLs from the API may be relative (`/api/v1/...`): previews need an absolute https URL on the API host. */
export function absoluteUrl(url, apiOrigin) {
  if (typeof url !== 'string' || !url) return undefined;
  if (/^https?:\/\//i.test(url)) return url;
  if (url.startsWith('/') && !url.startsWith('//') && apiOrigin)
    return `${apiOrigin.replace(/\/+$/, '')}${url}`;
  return undefined;
}

/** Tags for a public post. */
export function postMeta(post, { apiOrigin, pageUrl }) {
  const name = post?.author?.displayName || 'FARM+';
  const image = (post?.media ?? []).find((m) => m?.kind === 'image');
  return {
    title: `${name} · FARM+`,
    description: excerpt(post?.body) || GENERIC.description,
    image: image ? absoluteUrl(image.url, apiOrigin) : undefined,
    url: pageUrl,
    type: 'article',
  };
}

export function genericMeta(pageUrl) {
  return { ...GENERIC, url: pageUrl, type: 'website' };
}

/** Writes the tags (and the page title) into the HTML head; tags already there for the same properties are replaced. */
export function injectMeta(html, meta) {
  const tags = [
    ['property', 'og:site_name', 'FARM+'],
    ['property', 'og:type', meta.type],
    ['property', 'og:title', meta.title],
    ['property', 'og:description', meta.description],
    ['property', 'og:url', meta.url],
    ...(meta.image ? [['property', 'og:image', meta.image]] : []),
    ['name', 'twitter:card', meta.image ? 'summary_large_image' : 'summary'],
    ['name', 'twitter:title', meta.title],
    ['name', 'twitter:description', meta.description],
    ...(meta.image ? [['name', 'twitter:image', meta.image]] : []),
    ['name', 'description', meta.description],
  ]
    .map(([attr, key, value]) => `<meta ${attr}="${key}" content="${escapeHtml(value)}" />`)
    .join('\n    ');
  const cleaned = html
    .replace(/\s*<meta\s+(?:property|name)="(?:og:[^"]*|twitter:[^"]*|description)"[^>]*>/gi, '')
    .replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeHtml(meta.title)}</title>`);
  return cleaned.replace(/<\/head>/i, `    ${tags}\n  </head>`);
}

/**
 * The preview for one shared link. `env.API_ORIGIN` is the API's origin (set at deploy); without it, or when the API
 * does not answer in time, the generic tags are used and the page still loads. `pageHeaders`: the site's security
 * headers from the build (`dist/_worker-headers.json`).
 */
export async function sharedPostPage(request, env, postId, pageHeaders = {}, fetchImpl = fetch) {
  const url = new URL(request.url);
  const pageUrl = `${url.origin}${url.pathname}`;
  const asset = await env.ASSETS.fetch(
    new Request(new URL('/', url), { headers: request.headers }),
  );
  const contentType = asset.headers.get('content-type') ?? '';
  if (!asset.ok || !contentType.includes('text/html')) return asset;

  let meta = genericMeta(pageUrl);
  if (env.API_ORIGIN) {
    try {
      const res = await fetchImpl(
        `${env.API_ORIGIN.replace(/\/+$/, '')}/api/v1/posts/${postId}/public`,
        {
          headers: { accept: 'application/json' },
          signal: AbortSignal.timeout(2500),
          // A short edge cache: a shared link is opened by many crawlers and people at once.
          cf: { cacheTtlByStatus: { '200-299': 60, 404: 30, '500-599': 0 } },
        },
      );
      if (res.ok) {
        const body = await res.json();
        if (body?.post?.id === postId)
          meta = postMeta(body.post, { apiOrigin: env.API_ORIGIN, pageUrl });
      }
    } catch {
      // API slow or down: the generic preview, never an error page
    }
  }

  const headers = new Headers(asset.headers);
  headers.delete('content-length');
  headers.delete('etag');
  // `_headers` does not apply to a response the Worker builds: the site's CSP, HSTS, … are set here (from the build).
  for (const [name, value] of Object.entries(pageHeaders)) headers.set(name, value);
  headers.set('content-type', 'text/html; charset=utf-8');
  return new Response(injectMeta(await asset.text(), meta), { status: 200, headers });
}
