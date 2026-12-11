import { Route, Routes } from 'react-router-dom';
import { PublicLayout } from '../../app/layouts/PublicLayout';
import RequireSignIn from '../farms/RequireSignIn';
import FeedPage from './FeedPage';
import PostDetailPage from './PostDetailPage';
import ProfilePage from './ProfilePage';
import { GroupDetailPage, GroupsPage } from './GroupsPage';

/** Public read-only feed, with member-only post detail and profile tools. */
export default function CommunityApp() {
  return (
    <Routes>
      <Route element={<PublicLayout wide communityTabs hideFooter />}>
        <Route index element={<FeedPage />} />
        <Route path="groups" element={<GroupsPage />} />
        <Route path="groups/:id" element={<GroupDetailPage />} />
        {/* Open to guests: a shared link's landing page (public posts; others ask to sign in). */}
        <Route path="posts/:id" element={<PostDetailPage />} />
        <Route element={<RequireSignIn />}>
          <Route path="users/:id" element={<ProfilePage />} />
        </Route>
      </Route>
    </Routes>
  );
}
