/**
 * The app's home page follows the web home page (areas, offers, why FARM+); the community feed has its own tab.
 * Pure data and helpers here (tested in test/home-community.test.ts).
 */

export type HomeArea = {
  key: 'shop' | 'market' | 'farms' | 'community' | 'videos' | 'live';
  icon: string;
  /** In-app route, or a page of the FARM+ website for what the app does not have yet. */
  to: { app: string } | { web: string };
};

export const HOME_AREAS: readonly HomeArea[] = [
  { key: 'market', icon: 'storefront-outline', to: { app: '/market' } },
  { key: 'shop', icon: 'bag-handle-outline', to: { web: '/shop' } },
  { key: 'farms', icon: 'leaf-outline', to: { app: '/my-farm' } },
  { key: 'community', icon: 'people-outline', to: { app: '/community' } },
  { key: 'videos', icon: 'play-circle-outline', to: { app: '/videos' } },
  { key: 'live', icon: 'radio-outline', to: { app: '/live' } },
];

export const HOME_FEATURES = ['price', 'payment', 'delivery', 'chat'] as const;

/** A page of the FARM+ website, or null when this build has no website address (the entry is then hidden). */
export function webLink(base: string | null | undefined, path: string): string | null {
  if (!base || !/^https?:\/\//.test(base)) return null;
  return `${base.replace(/\/+$/, '')}${path.startsWith('/') ? path : `/${path}`}`;
}

/** Feed time: "just now", minutes, hours or days for the last week; otherwise null (show the date). */
export function relativeTime(
  iso: string,
  now: number,
):
  { key: 'time.justNow' } | { key: 'time.minutes' | 'time.hours' | 'time.days'; n: number } | null {
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return null;
  const seconds = Math.floor((now - at) / 1000);
  if (seconds < 0 || seconds >= 7 * 24 * 3600) return null;
  if (seconds < 60) return { key: 'time.justNow' };
  if (seconds < 3600) return { key: 'time.minutes', n: Math.floor(seconds / 60) };
  if (seconds < 24 * 3600) return { key: 'time.hours', n: Math.floor(seconds / 3600) };
  return { key: 'time.days', n: Math.floor(seconds / (24 * 3600)) };
}

/** The community's sections (as on the web): the feed is the tab itself; videos and live are their own screens. */
export const COMMUNITY_SECTIONS = [
  { key: 'feed', to: '/community' },
  { key: 'videos', to: '/videos' },
  { key: 'live', to: '/live' },
] as const;
