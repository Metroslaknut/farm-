import { describe, expect, it, vi } from 'vitest';
import { buildHeaders } from '../scripts/render-headers.mjs';

/** Link previews for shared posts in the web Worker (community fix prompt round 2, task 6). */
type Og = {
  postIdFromPath: (p: string) => string | undefined;
  excerpt: (t: string, max?: number) => string;
  absoluteUrl: (u: unknown, origin?: string) => string | undefined;
  injectMeta: (html: string, meta: Record<string, unknown>) => string;
  sharedPostPage: (
    req: Request,
    env: Record<string, unknown>,
    id: string,
    pageHeaders?: Record<string, string>,
    fetchImpl?: typeof fetch,
  ) => Promise<Response>;
  GENERIC: { title: string; description: string };
};
// @ts-expect-error plain JS module outside the TypeScript project
const og = (await import('../worker/og.mjs')) as Og;

const ID = 'a'.repeat(24);
const INDEX = `<!doctype html>
<html lang="th">
  <head>
    <meta charset="UTF-8" />
    <title>FARM+</title>
    <script>var t = 1;</script>
  </head>
  <body><div id="root"></div></body>
</html>`;
const API = 'https://api.example.test';
const assets = () => ({
  fetch: vi.fn(
    async () =>
      new Response(INDEX, {
        headers: { 'content-type': 'text/html', etag: '"x"', 'content-length': '999' },
      }),
  ),
});
const publicPost = {
  id: ID,
  author: { id: 'b'.repeat(24), displayName: 'Somchai "Farm" <A&B>' },
  body: `ลูกวัวเกิดใหม่ วันนี้ ${'ก'.repeat(200)}`,
  media: [
    { id: '1', kind: 'video', url: '/api/v1/media/v.mp4' },
    { id: '2', kind: 'image', url: '/api/v1/community-photos/p.jpg' },
  ],
};
const meta = (html: string, key: string) =>
  new RegExp(`<meta (?:property|name)="${key}" content="([^"]*)"`).exec(html)?.[1];
const PAGE_HEADERS = {
  'Content-Security-Policy': "default-src 'self'",
  'Cache-Control': 'no-cache',
};

describe('worker/og.mjs helpers', () => {
  it('only /community/posts/<24 hex> is a shared-post path', () => {
    expect(og.postIdFromPath(`/community/posts/${ID}`)).toBe(ID);
    expect(og.postIdFromPath(`/community/posts/${ID}/`)).toBe(ID);
    expect(og.postIdFromPath('/community/posts/not-an-id')).toBeUndefined();
    expect(og.postIdFromPath(`/community/posts/${ID}/edit`)).toBeUndefined();
    expect(og.postIdFromPath('/community')).toBeUndefined();
  });

  it('cuts descriptions to 150 characters without splitting Thai or emoji', () => {
    const cut = og.excerpt(`${'ก่'.repeat(100)} 🐄`);
    expect(Array.from(cut)).toHaveLength(150);
    expect(cut.endsWith('…')).toBe(true);
    expect(og.excerpt('  short\n\n text ')).toBe('short text');
  });

  it('makes media URLs absolute on the API host; refuses anything else', () => {
    expect(og.absoluteUrl('/api/v1/x.jpg', `${API}/`)).toBe(`${API}/api/v1/x.jpg`);
    expect(og.absoluteUrl('https://cdn.test/x.jpg', API)).toBe('https://cdn.test/x.jpg');
    expect(og.absoluteUrl('//evil.test/x.jpg', API)).toBeUndefined();
    expect(og.absoluteUrl('javascript:alert(1)', API)).toBeUndefined();
    expect(og.absoluteUrl('/x.jpg', undefined)).toBeUndefined();
  });

  it('escapes every value written into the HTML and keeps the inline script as it was', () => {
    const html = og.injectMeta(INDEX, {
      title: '"><script>alert(1)</script>',
      description: "a & b ' c",
      url: 'https://farm.test/community/posts/x',
      type: 'article',
    });
    expect(html).not.toContain('<script>alert(1)');
    expect(html).toContain('&quot;&gt;&lt;script&gt;');
    expect(meta(html, 'og:description')).toBe('a &amp; b &#39; c');
    // The CSP hashes the inline theme script: it must be byte-for-byte the same.
    expect(html).toContain('<script>var t = 1;</script>');
    expect(html.match(/<title>/g)).toHaveLength(1);
  });
});

describe('sharedPostPage', () => {
  const request = new Request(`https://farm.test/community/posts/${ID}?utm_source=facebook`);

  it('a public post: its author, text and first image as an absolute URL, plus the site security headers', async () => {
    const fetchImpl = vi.fn(async () => Response.json({ post: publicPost }));
    const env = { ASSETS: assets(), API_ORIGIN: API };
    const res = await og.sharedPostPage(request, env, ID, PAGE_HEADERS, fetchImpl);
    expect(fetchImpl).toHaveBeenCalledWith(`${API}/api/v1/posts/${ID}/public`, expect.anything());
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(meta(html, 'og:type')).toBe('article');
    expect(meta(html, 'og:title')).toBe('Somchai &quot;Farm&quot; &lt;A&amp;B&gt; · FARM+');
    expect(Array.from(meta(html, 'og:description') ?? '').length).toBeLessThanOrEqual(150);
    expect(meta(html, 'og:image')).toBe(`${API}/api/v1/community-photos/p.jpg`);
    expect(meta(html, 'twitter:card')).toBe('summary_large_image');
    // og:url is the page without the tracking query.
    expect(meta(html, 'og:url')).toBe(`https://farm.test/community/posts/${ID}`);
    expect(res.headers.get('content-security-policy')).toBe("default-src 'self'");
    expect(res.headers.get('cache-control')).toBe('no-cache');
    expect(res.headers.get('etag')).toBeNull();
    expect(res.headers.get('content-length')).toBeNull();
  });

  it('not public (404), API down or no API_ORIGIN: the generic FARM+ preview, nothing from the post', async () => {
    for (const [env, fetchImpl] of [
      [
        { ASSETS: assets(), API_ORIGIN: API },
        vi.fn(async () => new Response('{}', { status: 404 })),
      ],
      [
        { ASSETS: assets(), API_ORIGIN: API },
        vi.fn(async () => {
          throw new Error('timeout');
        }),
      ],
      [{ ASSETS: assets() }, vi.fn(async () => Response.json({ post: publicPost }))],
    ] as const) {
      const res = await og.sharedPostPage(
        request,
        env,
        ID,
        PAGE_HEADERS,
        fetchImpl as typeof fetch,
      );
      const html = await res.text();
      expect(res.status).toBe(200);
      expect(meta(html, 'og:title')).toBe(og.GENERIC.title);
      expect(meta(html, 'og:type')).toBe('website');
      expect(meta(html, 'og:image')).toBeUndefined();
      expect(html).not.toContain('Somchai');
      expect(res.headers.get('content-security-policy')).toBe("default-src 'self'");
    }
  });

  it('a different post in the answer is ignored', async () => {
    const fetchImpl = vi.fn(async () =>
      Response.json({ post: { ...publicPost, id: 'c'.repeat(24) } }),
    );
    const res = await og.sharedPostPage(
      request,
      { ASSETS: assets(), API_ORIGIN: API },
      ID,
      PAGE_HEADERS,
      fetchImpl,
    );
    expect(meta(await res.text(), 'og:title')).toBe(og.GENERIC.title);
  });
});

describe('build: headers for the Worker', () => {
  it('render-headers gives the Worker the same security headers as `/*` in _headers', () => {
    const out = buildHeaders({ html: INDEX, apiBase: API });
    expect(out.workerHeaders['Content-Security-Policy']).toBe(out.csp);
    for (const [name, value] of Object.entries(out.workerHeaders))
      if (name !== 'Cache-Control') expect(out.headers).toContain(`  ${name}: ${value}`);
    expect(out.workerHeaders['Cache-Control']).toBe('no-cache');
  });
});
