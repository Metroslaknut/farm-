import { StrictMode, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { App } from './App';
import { AppErrorBoundary, LazyArea } from './app/AppErrorBoundary';
import { PublicLayout } from './app/layouts/PublicLayout';
import { AuthProvider } from './auth/AuthContext';
import { TourProvider } from './tours/TourProvider';
import NotFoundPage from './pages/NotFoundPage';
import './index.css';
import { installFocusFirstInvalid } from './lib/focusFirstInvalid';
import { installPageTitles } from './lib/pageTitle';

// The admin area is a separate lazy chunk: the public bundle does not grow, and the public page at "/"
// (and any other public path) renders exactly as before.
/** An area page and the area texts (i18n/areaCatalogs) load together, so the page never renders without them. */
const withAreaTexts =
  <T,>(load: () => Promise<T>) =>
  (): Promise<T> =>
    Promise.all([import('./i18n/areaCatalogs'), load()]).then(([, page]) => page);

const AdminApp = lazy(withAreaTexts(() => import('./pages/admin/AdminApp')));
const DesignSystem = lazy(withAreaTexts(() => import('./pages/design-system')));
const FarmsApp = lazy(withAreaTexts(() => import('./pages/farms/FarmsApp')));
const CommunityApp = lazy(withAreaTexts(() => import('./pages/community/CommunityApp')));
const VideosApp = lazy(withAreaTexts(() => import('./pages/videos/VideosApp')));
const LiveApp = lazy(withAreaTexts(() => import('./pages/live/LiveApp')));
const MarketApp = lazy(withAreaTexts(() => import('./pages/market/MarketApp')));
const InboxApp = lazy(withAreaTexts(() => import('./pages/inbox/InboxApp')));
const ShopApp = lazy(withAreaTexts(() => import('./pages/shop/ShopApp')));
// The help centre and its articles are their own chunk: nothing of it loads on other pages.
// The help centre uses only its own and the tour texts (no area texts needed).
const HelpApp = lazy(() => import('./pages/help/HelpApp'));

// The design-system preview is an internal page: on in development, opt-in elsewhere.
const previewEnabled = import.meta.env.DEV || import.meta.env.VITE_ENABLE_DESIGN_PREVIEW === 'true';

const root = document.getElementById('root');
if (!root) throw new Error('Root element #root not found');

installFocusFirstInvalid();
installPageTitles();

createRoot(root).render(
  <StrictMode>
    {/* Root boundary: a lazy area that fails to load (old files gone after a deploy) offers a reload, not a white screen. */}
    <AppErrorBoundary>
      <BrowserRouter>
        {/* One session for the whole site: moving between areas must not re-check the sign-in. */}
        <AuthProvider>
          {/* Guided tours on any page (the overlay itself loads only when a tour is shown). */}
          <TourProvider>
            <Routes>
              <Route element={<PublicLayout wide />}>
                <Route path="/" element={<App />} />
              </Route>
              <Route
                path="/admin/*"
                element={
                  <LazyArea>
                    <AdminApp />
                  </LazyArea>
                }
              />
              <Route
                path="/farms/*"
                element={
                  <LazyArea>
                    <FarmsApp />
                  </LazyArea>
                }
              />
              <Route
                path="/community/*"
                element={
                  <LazyArea>
                    <CommunityApp />
                  </LazyArea>
                }
              />
              <Route
                path="/videos/*"
                element={
                  <LazyArea>
                    <VideosApp />
                  </LazyArea>
                }
              />
              <Route
                path="/live/*"
                element={
                  <LazyArea>
                    <LiveApp />
                  </LazyArea>
                }
              />
              <Route
                path="/shop/*"
                element={
                  <LazyArea>
                    <ShopApp />
                  </LazyArea>
                }
              />
              <Route
                path="/market/*"
                element={
                  <LazyArea>
                    <MarketApp />
                  </LazyArea>
                }
              />
              {/* Public: no sign-in needed (how to register and sign in is part of it). */}
              <Route element={<PublicLayout />}>
                <Route
                  path="/help/*"
                  element={
                    <LazyArea>
                      <HelpApp />
                    </LazyArea>
                  }
                />
              </Route>
              <Route
                path="/notifications/*"
                element={
                  <LazyArea>
                    <InboxApp area="notifications" />
                  </LazyArea>
                }
              />
              <Route
                path="/messages/*"
                element={
                  <LazyArea>
                    <InboxApp area="messages" />
                  </LazyArea>
                }
              />
              {previewEnabled && (
                <Route
                  path="/design-system/*"
                  element={
                    <LazyArea>
                      <DesignSystem />
                    </LazyArea>
                  }
                />
              )}
              {/* Unknown URLs: a "page not found" page in the site layout (not the home page). */}
              <Route element={<PublicLayout />}>
                <Route path="*" element={<NotFoundPage />} />
              </Route>
            </Routes>
          </TourProvider>
        </AuthProvider>
      </BrowserRouter>
    </AppErrorBoundary>
  </StrictMode>,
);
