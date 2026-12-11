import { Route, Routes } from 'react-router-dom';
import { PublicLayout } from '../../app/layouts/PublicLayout';
import NotFoundPage from '../NotFoundPage';
import RequireSignIn from '../farms/RequireSignIn';
import MessagesPage from './MessagesPage';
import NotificationsPage from './NotificationsPage';

/** `/notifications` and `/messages` — both need a signed-in user; the API checks every request again. */
export default function InboxApp({ area }: { area: 'notifications' | 'messages' }) {
  return (
    <Routes>
      <Route element={<PublicLayout hideFooter={area === 'messages'} />}>
        <Route element={<RequireSignIn />}>
          {area === 'notifications' ? (
            <Route index element={<NotificationsPage />} />
          ) : (
            <>
              <Route index element={<MessagesPage />} />
              <Route path=":conversationId" element={<MessagesPage />} />
            </>
          )}
        </Route>
        {/* Unknown paths in this area: "page not found" (not an empty page under the header). */}
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
