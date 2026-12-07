import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  COMMUNITY_SECTIONS,
  HOME_AREAS,
  HOME_FEATURES,
  relativeTime,
  webLink,
} from '../src/lib/home';
import { catalogs } from '../src/i18n';

const root = join(__dirname, '..');
const read = (file: string) => readFileSync(join(root, file), 'utf8');

describe('home = the web home page; the feed lives in the Community tab', () => {
  it('home has the areas, offers, latest animals, community card and why FARM+ — not the feed', () => {
    const home = read('app/(tabs)/index.tsx');
    for (const part of [
      'HOME_AREAS',
      'promo.sell',
      'listings.title',
      'teaser.title',
      'HOME_FEATURES',
    ])
      expect(home, part).toContain(part);
    expect(home).not.toContain('PostCard');
    expect(home).not.toContain('FlatList');
  });

  it('the community tab has the bar, sections, composer with three buttons, live now and the feed', () => {
    const tab = read('app/(tabs)/community.tsx');
    for (const part of [
      "t('tab.search')",
      "t('tab.messages')",
      'COMMUNITY_SECTIONS',
      "t('composer.prompt')",
      "t('composer.photo')",
      "t('composer.video')",
      "t('composer.live')",
      "t('live.title')",
      '<PostCard',
      'RefreshControl',
      "t('feed.writeFirst')",
    ])
      expect(tab, part).toContain(part);
    // Live on the phone opens the website until a development build supports WebRTC.
    expect(tab).toContain("webLink(appConfig.webBaseUrl, '/live/host')");
  });

  it('areas lead to app screens, or to the website for what the app does not have', () => {
    expect(HOME_AREAS.map((a) => a.key)).toEqual([
      'market',
      'shop',
      'farms',
      'community',
      'videos',
      'live',
    ]);
    expect(HOME_AREAS.find((a) => a.key === 'shop')?.to).toEqual({ web: '/shop' });
    expect(HOME_AREAS.find((a) => a.key === 'community')?.to).toEqual({ app: '/community' });
    expect(HOME_FEATURES).toHaveLength(4);
    expect(COMMUNITY_SECTIONS.map((s) => s.to)).toEqual(['/community', '/videos', '/live']);
  });

  it('every area, feature and community string exists in Thai and English', () => {
    for (const locale of ['th', 'en'] as const) {
      const home = catalogs.home[locale] as Record<string, string>;
      for (const a of HOME_AREAS) expect(home[`areas.${a.key}`], `${locale} ${a.key}`).toBeTruthy();
      for (const f of HOME_FEATURES) expect(home[`features.${f}.title`]).toBeTruthy();
      const community = catalogs.community[locale] as Record<string, string>;
      for (const s of COMMUNITY_SECTIONS) expect(community[`section.${s.key}`]).toBeTruthy();
    }
    // No setup details shown to people (the old "set EXPO_PUBLIC_WEB_BASE_URL" text is gone).
    expect(JSON.stringify(catalogs.home)).not.toContain('EXPO_PUBLIC');
  });
});

describe('web links', () => {
  it('builds website links only when the build has a website address', () => {
    expect(webLink('https://farmplus.example/', '/shop')).toBe('https://farmplus.example/shop');
    expect(webLink('https://farmplus.example', 'live/host')).toBe(
      'https://farmplus.example/live/host',
    );
    expect(webLink(null, '/shop')).toBeNull();
    expect(webLink('', '/shop')).toBeNull();
    expect(webLink('javascript:alert(1)', '/shop')).toBeNull();
  });
});

describe('feed times', () => {
  const now = Date.parse('2026-12-01T12:00:00Z');
  it('just now, minutes, hours, days for a week; then the date', () => {
    expect(relativeTime('2026-12-01T11:59:30Z', now)).toEqual({ key: 'time.justNow' });
    expect(relativeTime('2026-12-01T11:55:00Z', now)).toEqual({ key: 'time.minutes', n: 5 });
    expect(relativeTime('2026-12-01T09:00:00Z', now)).toEqual({ key: 'time.hours', n: 3 });
    expect(relativeTime('2026-11-29T12:00:00Z', now)).toEqual({ key: 'time.days', n: 2 });
    expect(relativeTime('2026-11-20T12:00:00Z', now)).toBeNull();
    expect(relativeTime('not a date', now)).toBeNull();
  });
});
