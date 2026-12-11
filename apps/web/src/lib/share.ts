/** Share links for a community post (share sheet, fix prompt round 2 task 6). */
export type ExternalPlatform = 'facebook' | 'line' | 'x' | 'messenger' | 'whatsapp';

/**
 * The post's public page. With a platform: `utm_source=<platform>&utm_medium=social`, so visits from each network can
 * be told apart. The Worker gives this page a link preview (apps/web/worker/og.mjs).
 */
export function postShareUrl(
  postId: string,
  source?: string,
  origin = window.location.origin,
): string {
  const url = new URL(`/community/posts/${postId}`, origin);
  if (source) {
    url.searchParams.set('utm_source', source);
    url.searchParams.set('utm_medium', 'social');
  }
  return url.toString();
}

/** The network's own "share this link" address (no SDK, no tracking script on our side). */
export function platformShareUrl(platform: ExternalPlatform, url: string, text = ''): string {
  const u = encodeURIComponent(url);
  switch (platform) {
    case 'facebook':
      return `https://www.facebook.com/sharer/sharer.php?u=${u}`;
    case 'line':
      return `https://social-plugins.line.me/lineit/share?url=${u}`;
    case 'x':
      return `https://twitter.com/intent/tweet?url=${u}${text ? `&text=${encodeURIComponent(text)}` : ''}`;
    case 'messenger':
      return `fb-messenger://share?link=${u}`;
    case 'whatsapp':
      return `https://wa.me/?text=${encodeURIComponent(text ? `${text} ${url}` : url)}`;
  }
}

/** A short text to go with the link: the start of the post, on one line. */
export function shareText(body: string, max = 100): string {
  const flat = body.replace(/\s+/g, ' ').trim();
  const chars = Array.from(flat);
  return chars.length <= max ? flat : `${chars.slice(0, max - 1).join('')}…`;
}
