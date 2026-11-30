import { Link, useLocation } from 'react-router-dom';
import { useT } from '../../i18n';

type Tab = 'feed' | 'videos' | 'live' | 'groups';

function currentTab(pathname: string): Tab | undefined {
  if (/^\/community\/groups(\/|$)/.test(pathname)) return 'groups';
  if (/^\/community(\/|$)/.test(pathname)) return 'feed';
  if (/^\/videos(\/|$)/.test(pathname)) return 'videos';
  if (/^\/live(\/|$)/.test(pathname)) return 'live';
  return undefined;
}

/**
 * Phones: the community's sections (feed, videos, live, groups) as tabs above the page, since the bottom bar has a
 * single "Community" tab. Hidden from 768px up (site.css), where the main navigation lists them.
 */
export function CommunityTabs() {
  const t = useT('layout');
  const { pathname } = useLocation();
  const active = currentTab(pathname);
  const tabs: { key: Tab; to: string; label: string }[] = [
    { key: 'feed', to: '/community', label: t('communityTabs.feed') },
    { key: 'videos', to: '/videos', label: t('nav.videos') },
    { key: 'live', to: '/live', label: t('nav.live') },
    { key: 'groups', to: '/community/groups', label: t('communityTabs.groups') },
  ];
  return (
    <nav className="site-community-tabs" aria-label={t('communityTabs.label')}>
      {tabs.map((tab) => (
        <Link key={tab.key} to={tab.to} aria-current={active === tab.key ? 'page' : undefined}>
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}
