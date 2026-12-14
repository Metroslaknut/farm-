import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { PublicLayout } from '../../app/layouts/PublicLayout';
import NotFoundPage from '../NotFoundPage';
import RequireSignIn from '../farms/RequireSignIn';
import NotificationsPage from './NotificationsPage';

function LegacyMessagesRedirect() {
  const { pathname, search, hash } = useLocation();
  return (
    <Navigate replace to={`/farms/messages${pathname.slice('/messages'.length)}${search}${hash}`} />
  );
}

/** The old `/messages` URL redirects to the signed-in farm account route; notifications keep their public layout. */
export default function InboxApp({ area }: { area: 'notifications' | 'messages' }) {
  if (area === 'messages')
    return (
      <Routes>
        <Route path="*" element={<LegacyMessagesRedirect />} />
      </Routes>
    );
  return (
    <Routes>
      <Route element={<PublicLayout />}>
        <Route element={<RequireSignIn />}>
          <Route index element={<NotificationsPage />} />
        </Route>
        {/* Unknown paths in this area: "page not found" (not an empty page under the header). */}
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
