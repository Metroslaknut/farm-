import { useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useT } from '../../i18n';
import { useInbox } from '../../lib/inbox';
import { Icon } from './Icon';

type Tab = 'feed' | 'videos' | 'live' | 'groups';

function currentTab(pathname: string): Tab | undefined {
  if (/^\/community\/groups(\/|$)/.test(pathname)) return 'groups';
  if (/^\/community(\/|$)/.test(pathname)) return 'feed';
  if (/^\/videos(\/|$)/.test(pathname)) return 'videos';
  if (/^\/live(\/|$)/.test(pathname)) return 'live';
  return undefined;
}

/**
 * Phones: the community's own bar (title · search · messages) and its sections (feed, videos, live, groups) as tabs,
 * in place of the site header, which is hidden in this area on phones (the bottom bar stays). Hidden from 768px up
 * (site.css), where the main navigation lists them.
 */
export function CommunityTabs() {
  const t = useT('layout');
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { counts } = useInbox();
  const [searching, setSearching] = useState(false);
  const active = currentTab(pathname);
  // Watching a live stream on a phone is full screen: no community bar there.
  const watchingLive = /^\/live\/(?!host(\/|$))[^/]+\/?$/.test(pathname);
  const tabs: { key: Tab; to: string; label: string }[] = [
    { key: 'feed', to: '/community', label: t('communityTabs.feed') },
    { key: 'videos', to: '/videos', label: t('nav.videos') },
    { key: 'live', to: '/live', label: t('nav.live') },
    { key: 'groups', to: '/community/groups', label: t('communityTabs.groups') },
  ];

  const search = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const value = String(new FormData(event.currentTarget).get('q') ?? '').trim();
    const next = new URLSearchParams();
    if (value.startsWith('#') && value.length > 1)
      next.set('hashtag', value.slice(1).toLocaleLowerCase());
    else if (value) next.set('q', value);
    setSearching(false);
    navigate(`/community${next.size ? `?${next}` : ''}`);
  };

  if (watchingLive) return null;
  return (
    <div className="site-community-chrome">
      <div className="site-community-bar">
        <Link to="/community" className="site-community-bar__title">
          {t('nav.community')}
        </Link>
        <button
          type="button"
          className="site-community-bar__icon"
          aria-label={t('communityTabs.search')}
          aria-expanded={searching}
          onClick={() => setSearching((open) => !open)}
        >
          <Icon name="search" size={20} />
        </button>
        <Link
          to="/messages"
          className="site-community-bar__icon"
          aria-label={t('communityTabs.messages')}
        >
          <Icon name="chat" size={20} />
          {counts.messages > 0 && (
            <span className="site-community-bar__badge">
              {counts.messages > 99 ? '99+' : counts.messages}
            </span>
          )}
        </Link>
      </div>
      {searching && (
        <form role="search" className="site-community-search" onSubmit={search}>
          <input
            name="q"
            type="search"
            // Opened on purpose by the search button: type straight away.
            autoFocus
            aria-label={t('communityTabs.search')}
            placeholder={t('communityTabs.searchPlaceholder')}
          />
          <button type="submit">{t('communityTabs.search')}</button>
        </form>
      )}
      <nav className="site-community-tabs" aria-label={t('communityTabs.label')}>
        {tabs.map((tab) => (
          <Link key={tab.key} to={tab.to} aria-current={active === tab.key ? 'page' : undefined}>
            {tab.label}
          </Link>
        ))}
      </nav>
    </div>
  );
}
