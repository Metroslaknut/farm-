import { Navigate, Route, Routes } from 'react-router-dom';
import { PublicLayout } from '../../app/layouts/PublicLayout';
import NotFoundPage from '../NotFoundPage';
import RequireSignIn from '../farms/RequireSignIn';
import MyVideosPage from './MyVideosPage';
import UploadPage from './UploadPage';
import VideoWatchPage from './VideoWatchPage';

/**
 * Everything under /videos: upload, my videos, single-video page. Videos are shown in the community feed, so the old
 * list page (/videos) sends people there; links to a video keep working.
 */
export default function VideosApp() {
  return (
    <Routes>
      <Route element={<PublicLayout communityTabs />}>
        {/* Signed out too: the old list page goes to the (public) community, not to the sign-in page. */}
        <Route index element={<Navigate to="/community" replace />} />
        <Route element={<RequireSignIn />}>
          <Route path="upload" element={<UploadPage />} />
          <Route path="mine" element={<MyVideosPage />} />
          <Route path="watch/:id" element={<VideoWatchPage />} />
        </Route>
        {/* Unknown paths in this area: "page not found" (not an empty page under the header). */}
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
