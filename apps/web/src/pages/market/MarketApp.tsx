import { Navigate, Route, Routes, useLocation, useParams } from 'react-router-dom';
import { PublicLayout } from '../../app/layouts/PublicLayout';
import NotFoundPage from '../NotFoundPage';
import RequireSignIn from '../farms/RequireSignIn';
import BrowsePage from './BrowsePage';
import CheckoutPage from './CheckoutPage';
import ListingDetailPage from './ListingDetailPage';
import { FavoritesPage, MyOffersPage } from './ListsPages';
import NegotiationPage from './NegotiationPage';
import { SellFarmsPage } from './SellPages';

/** Old `/market/sell/:farmId/...` links: a farm's selling now lives in My Farm (`/farms/:farmId/listings/...`). */
function ToFarmListings() {
  const { farmId = '', '*': rest = '' } = useParams();
  const { search } = useLocation();
  return <Navigate replace to={`/farms/${farmId}/listings${rest ? `/${rest}` : ''}${search}`} />;
}

function LegacyOrdersRedirect() {
  const { id } = useParams();
  const { search, hash } = useLocation();
  return <Navigate replace to={`/farms/orders${id ? `/${id}` : ''}${search}${hash}`} />;
}

function LegacyWalletRedirect() {
  const { search, hash } = useLocation();
  return <Navigate replace to={`/farms/wallet${search}${hash}`} />;
}

/** Everything under /market: browse, favourites, offers, and the farm picker for selling. */
export default function MarketApp() {
  return (
    <Routes>
      {/* Browse uses the full screen width like the shop; the other market pages keep the reading width. */}
      <Route element={<PublicLayout wide />}>
        {/* Public: anyone may browse (actions open a "sign in to continue" pop-up). */}
        <Route index element={<BrowsePage />} />
      </Route>
      <Route element={<PublicLayout />}>
        <Route path="listing/:id" element={<ListingDetailPage />} />
        <Route path="orders" element={<LegacyOrdersRedirect />} />
        <Route path="orders/:id" element={<LegacyOrdersRedirect />} />
        <Route path="wallet" element={<LegacyWalletRedirect />} />
        <Route element={<RequireSignIn />}>
          <Route path="favorites" element={<FavoritesPage />} />
          <Route path="offers" element={<MyOffersPage />} />
          <Route path="offers/:id" element={<NegotiationPage />} />
          <Route path="checkout/:negotiationId" element={<CheckoutPage />} />
          <Route path="sell" element={<SellFarmsPage />} />
          <Route path="sell/:farmId/*" element={<ToFarmListings />} />
        </Route>
        {/* Unknown paths in this area: "page not found" (not an empty page under the header). */}
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
