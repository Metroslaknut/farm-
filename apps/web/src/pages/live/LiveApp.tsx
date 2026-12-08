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
        <Route element={<RequireSignIn />}>
          <Route index element={<Navigate to="/community" replace />} />
          <Route path="host" element={<LiveHostPage />} />
          <Route path=":id" element={<LiveViewerPage />} />
        </Route>
      </Route>
    </Routes>
  );
}
