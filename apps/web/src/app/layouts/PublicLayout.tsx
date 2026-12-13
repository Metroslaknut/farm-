import { Outlet } from 'react-router-dom';
import { RouteErrorBoundary } from '../../components/layout/RouteErrorBoundary';
import { Container } from '../../components/layout';
import { CommunityTabs } from '../../components/layout/CommunityTabs';
import { SiteFooter } from '../../components/layout/SiteFooter';
import { SiteHeader } from '../../components/layout/SiteHeader';
import { useT } from '../../i18n';
import { InboxProvider } from '../../lib/inbox';
import { useMinWidth } from '../../hooks/useMediaQuery';
import '../../styles/index.css';
// Self-hosted fonts (the CSP allows fonts from this origin only): Barlow for Latin, Noto Sans Thai for Thai.
import '@fontsource/barlow/400.css';
import '@fontsource/barlow/500.css';
import '@fontsource/barlow/600.css';
import '@fontsource/barlow/700.css';
import '@fontsource/noto-sans-thai/400.css';
import '@fontsource/noto-sans-thai/500.css';
import '@fontsource/noto-sans-thai/600.css';
import '@fontsource/noto-sans-thai/700.css';

/**
 * Layout for public pages built on the design system. It owns the `.ds-root` scope, so tokens and base
 * styles apply here only. The admin backoffice has its own layout (see ./AdminLayout) and never uses this one.
 * Header and footer follow a storefront structure (top bar, search, categories, account and cart; link columns).
 */
export function PublicLayout({
  wide = false,
  communityTabs = false,
  hideFooter = false,
}: {
  wide?: boolean;
  /** Community, videos and live: show the phone-only section tabs above the page. */
  communityTabs?: boolean;
  /** Community and chat: no site footer (an endless feed and a full-height chat panel never reach it). */
  hideFooter?: boolean;
}) {
  const t = useT('layout');
  const desktop = useMinWidth('md');
  return (
    <InboxProvider>
      <div
        className={
          communityTabs ? 'ds-root site-shell site-shell--community' : 'ds-root site-shell'
        }
      >
        <a href="#main" className="ds-skip">
          {t('skipToContent')}
        </a>
        <SiteHeader community={communityTabs} />
        {/* `wide`: the page lays out its own full-width bands (home); other pages keep the reading width. */}
        <main id="main" tabIndex={-1} className={wide ? 'site-main-wide' : 'ds-main'}>
          <RouteErrorBoundary>
            {wide && communityTabs ? (
              // Community: as wide as the home page (the same site container), with its own page padding.
              <div className="site-container ds-main">
                <CommunityTabs />
                <Outlet />
              </div>
            ) : wide ? (
              <Outlet />
            ) : (
              <Container>
                {communityTabs && <CommunityTabs />}
                <Outlet />
              </Container>
            )}
          </RouteErrorBoundary>
        </main>
        {!hideFooter && desktop && <SiteFooter />}
      </div>
    </InboxProvider>
  );
}
