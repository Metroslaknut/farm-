import { Navigate, Route, Routes } from 'react-router-dom';
import { PublicLayout } from '../../app/layouts/PublicLayout';
import RequireSignIn from '../farms/RequireSignIn';
import LiveHostPage from './LiveHostPage';
import LiveViewerPage from './LiveViewerPage';

/**
 * Everything under /live: host controls and the viewer page. What is on air shows in the community (live strip and
 * posts), so the old list page (/live) sends people there; links to a stream keep working.
 */
export default function LiveApp() {
  return (
    <Routes>
      <Route element={<PublicLayout communityTabs />}>
        {/* Signed out too: the old list page goes to the (public) community, not to the sign-in page. */}
        <Route index element={<Navigate to="/community" replace />} />
        <Route element={<RequireSignIn />}>
          <Route path="host" element={<LiveHostPage />} />
          <Route path=":id" element={<LiveViewerPage />} />
        </Route>
      </Route>
    </Routes>
  );
}
