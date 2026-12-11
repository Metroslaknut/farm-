import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Static-host security configuration, generated at build time from the built `index.html` and the deployment's own
 * origins (so nothing environment-specific is committed). Output: `dist/_headers` and `dist/_redirects`, the format
 * understood by Cloudflare Pages and Netlify; for other hosts copy the same headers into their configuration.
 *
 * Content-Security-Policy highlights:
 *  - `script-src 'self'` plus the SHA-256 of each inline script in index.html (the theme bootstrap) — no 'unsafe-inline' for scripts;
 *  - `connect-src` is this site, the API origin (https + the matching wss for Socket.IO), the streaming/CDN hosts (the
 *    Stream host narrowed to `customer-<code>` when CLOUDFLARE_STREAM_CUSTOMER_CODE is set) and the Thai address dataset the farm form loads (`THIRD_PARTY_CONNECT`, a code dependency, not a media host);
 *  - `frame-src` allows only the OpenStreetMap embed used by the farm form's map pin picker (`THIRD_PARTY_FRAMES`);
 *  - `frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'self'`, `upgrade-insecure-requests`.
 * Inline STYLES are allowed ('unsafe-inline' for style-src only): the design system sets style attributes. That is a
 * conscious, documented trade-off (docs/ops/deployment.md) — styles cannot execute code.
 */
/** Any Cloudflare customer's Stream host: the fallback when the build does not know this deployment's customer code. */
export const ANY_STREAM_HOST = 'https://*.cloudflarestream.com';
const DEFAULT_MEDIA_HOSTS = [ANY_STREAM_HOST];

/**
 * This deployment's own Stream playback host (`CLOUDFLARE_STREAM_CUSTOMER_CODE`, the same value the API uses). With
 * it, the policy allows only `https://customer-<code>.cloudflarestream.com` instead of every Cloudflare customer's
 * subdomain, which an injected script could otherwise use to send data out. Unset: the wildcard, as before.
 */
export function streamHostOf(customerCode) {
  const code = String(customerCode ?? '').trim();
  if (!code) return ANY_STREAM_HOST;
  if (!/^[A-Za-z0-9]+$/.test(code))
    throw new Error(
      `CLOUDFLARE_STREAM_CUSTOMER_CODE must be the code only (letters and digits, without "customer-"), got "${code}"`,
    );
  return `https://customer-${code}.cloudflarestream.com`;
}
/** Fixed third-party origins the web code itself calls (independent of WEB_MEDIA_HOSTS). */
// Province / district / subdistrict lists for the farm address selects (FarmFormPage).
export const THIRD_PARTY_CONNECT = ['https://api.openadmindata.org'];
// Map embed behind the farm location pin picker (FarmFormPage).
export const THIRD_PARTY_FRAMES = ['https://www.openstreetmap.org'];

const hostList = (value) =>
  String(value ?? '')
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean);

export function originOf(url, label) {
  if (!url) return null;
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`${label} must be an absolute URL, got "${url}"`);
  }
  if (parsed.protocol !== 'https:' && !/^(localhost|127\.0\.0\.1)$/.test(parsed.hostname))
    throw new Error(`${label} must be https (got ${parsed.protocol}//)`);
  return parsed.origin;
}

export function inlineScriptHashes(html) {
  const hashes = [];
  for (const match of html.matchAll(/<script(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/gi)) {
    const body = match[1];
    if (body && body.trim())
      hashes.push(`'sha256-${createHash('sha256').update(body).digest('base64')}'`);
  }
  return hashes;
}

export function buildCsp({ apiOrigin, mediaHosts = DEFAULT_MEDIA_HOSTS, scriptHashes = [] }) {
  const connect = [
    "'self'",
    ...(apiOrigin ? [apiOrigin, apiOrigin.replace(/^http/, 'ws')] : []),
    ...mediaHosts,
    ...THIRD_PARTY_CONNECT,
  ];
  return [
    "default-src 'self'",
    `script-src 'self' ${scriptHashes.join(' ')}`.trim(),
    "style-src 'self' 'unsafe-inline'",
    // The API origin serves photos uploaded from devices (`/api/v1/animal-photos/…`).
    `img-src 'self' data: blob: ${[...(apiOrigin ? [apiOrigin] : []), ...mediaHosts].join(' ')}`.trim(),
    `media-src 'self' blob: ${mediaHosts.join(' ')}`.trim(),
    `connect-src ${connect.join(' ')}`,
    `frame-src ${THIRD_PARTY_FRAMES.join(' ')}`,
    "worker-src 'self' blob:",
    "font-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    'upgrade-insecure-requests',
  ].join('; ');
}

export function buildHeaders({ html, apiBase, mediaHosts, streamCustomerCode }) {
  const apiOrigin = originOf(apiBase, 'VITE_API_BASE_URL');
  // The Stream wildcard (default, or listed in WEB_MEDIA_HOSTS) narrows to this deployment's host when it is known.
  const streamHost = streamHostOf(streamCustomerCode);
  const hosts = [
    ...new Set(
      (mediaHosts?.length ? mediaHosts : DEFAULT_MEDIA_HOSTS).map((h) =>
        h === ANY_STREAM_HOST ? streamHost : h,
      ),
    ),
  ];
  for (const h of hosts)
    if (!/^https:\/\/[A-Za-z0-9*.-]+(:\d+)?$/.test(h))
      throw new Error(`WEB_MEDIA_HOSTS entry "${h}" must look like https://host`);
  const csp = buildCsp({ apiOrigin, mediaHosts: hosts, scriptHashes: inlineScriptHashes(html) });
  /** Every page's security headers (`/*`). */
  const siteHeaders = {
    'Content-Security-Policy': csp,
    'Strict-Transport-Security': 'max-age=15552000; includeSubDomains',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'camera=(self), microphone=(self), geolocation=(), payment=(), usb=()',
    'Cross-Origin-Opener-Policy': 'same-origin',
  };
  const headers = [
    '/*',
    ...Object.entries(siteHeaders).map(([name, value]) => `  ${name}: ${value}`),
    '/assets/*',
    '  Cache-Control: public, max-age=31536000, immutable',
    '/index.html',
    '  Cache-Control: no-cache',
    '',
  ].join('\n');
  // Single-page app: every path that is not a file serves index.html (client-side routing).
  const redirects = '/*  /index.html  200\n';
  // `_headers` is not applied to responses a Worker script builds (the shared-post link preview, worker/og.mjs), so
  // the Worker sets the same headers itself from this file (kept off the public site by `.assetsignore`).
  const workerHeaders = { ...siteHeaders, 'Cache-Control': 'no-cache' };
  return { headers, redirects, csp, workerHeaders };
}

function main() {
  const dist = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist');
  const indexPath = join(dist, 'index.html');
  if (!existsSync(indexPath)) throw new Error('dist/index.html not found: run `vite build` first');
  const apiBase = process.env.VITE_API_BASE_URL ?? '';
  if (process.env.WEB_REQUIRE_API_BASE === 'true' && !apiBase)
    throw new Error(
      'VITE_API_BASE_URL is required for this build (the browser must know where the API is)',
    );
  const out = buildHeaders({
    html: readFileSync(indexPath, 'utf8'),
    apiBase,
    mediaHosts: hostList(process.env.WEB_MEDIA_HOSTS),
    streamCustomerCode: process.env.CLOUDFLARE_STREAM_CUSTOMER_CODE,
  });
  writeFileSync(join(dist, '_headers'), out.headers);
  writeFileSync(join(dist, '_redirects'), out.redirects);
  writeFileSync(
    join(dist, '_worker-headers.json'),
    `${JSON.stringify(out.workerHeaders, null, 2)}\n`,
  );
  writeFileSync(join(dist, '.assetsignore'), '_worker-headers.json\n');
  process.stdout.write('wrote dist/_headers, dist/_redirects and dist/_worker-headers.json\n');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
