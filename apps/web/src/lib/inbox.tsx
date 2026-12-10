import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
// Types only: the client itself (with socket.io) is loaded after sign-in, so the home page does not download it.
import type { RealtimeClient, RealtimeState } from '@farmplus/api-client/realtime';
import { REALTIME_EVENTS, type UnreadCounts } from '@farmplus/shared-types';
import { api, refreshSession } from '../api';
import { AuthContext } from '../auth/AuthContext';
import { tokenStore } from '../auth/tokens';

export interface InboxValue {
  counts: UnreadCounts;
  /** Live connection (null when signed out). Pages subscribe to events and conversations through it. */
  client: RealtimeClient | null;
  state: RealtimeState | 'offline';
  /** Re-read the counters from the API (the source of truth). */
  refresh: () => void;
}

const EMPTY: UnreadCounts = { notifications: 0, messages: 0, byCategory: {} };
const InboxContext = createContext<InboxValue>({
  counts: EMPTY,
  client: null,
  state: 'offline',
  refresh: () => undefined,
});
export const useInbox = (): InboxValue => useContext(InboxContext);

const baseUrl = import.meta.env.VITE_API_BASE_URL ?? '';

/**
 * Keeps the unread counters and the realtime connection for the signed-in user. The counters always come from the
 * API; realtime events are only a nudge, and everything is re-read after a reconnect, when the tab regains focus
 * and when the browser comes back online — so a missed event can never leave a stale badge for long.
 */
export function InboxProvider({ children }: { children: ReactNode }) {
  const auth = useContext(AuthContext);
  const signedIn = auth?.status === 'authenticated';
  const [counts, setCounts] = useState<UnreadCounts>(EMPTY);
  const [client, setClient] = useState<RealtimeClient | null>(null);
  const [state, setState] = useState<RealtimeState | 'offline'>('offline');
  const alive = useRef(true);

  const refresh = useCallback(() => {
    api
      .request<UnreadCounts>('GET', '/notifications/unread-count')
      .then((c) => alive.current && setCounts(c))
      .catch(() => undefined); // keep the last known value; the next event or refresh corrects it
  }, []);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  useEffect(() => {
    if (!signedIn) return; // (the values below fall back to "nothing" while signed out)
    refresh();
    let stopped = false;
    let rt: RealtimeClient | undefined;
    const offs: (() => void)[] = [];
    const onFocus = () => {
      refresh();
      rt?.reconnect();
    };
    window.addEventListener('focus', onFocus);
    window.addEventListener('online', onFocus);
    // The realtime client (socket.io) is its own chunk, fetched only once someone is signed in (code review M-08).
    import('@farmplus/api-client/realtime')
      .then(({ createRealtimeClient }) => {
        if (stopped) return; // signed out (or unmounted) while the chunk loaded
        const client = createRealtimeClient({
          url: baseUrl,
          getToken: tokenStore.getAccess,
          refreshToken: refreshSession,
        });
        rt = client;
        setClient(client);
        setState(client.state);
        offs.push(
          client.onState(setState),
          client.on(REALTIME_EVENTS.unread, (c: UnreadCounts) => setCounts(c)),
          client.onResync(refresh),
        );
      })
      // Without the chunk (offline, or a deploy removed it) the counters still come from the API on focus.
      .catch(() => undefined);
    return () => {
      stopped = true;
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('online', onFocus);
      for (const off of offs) off();
      rt?.close();
      setClient(null);
    };
  }, [signedIn, refresh]);

  const value = useMemo(
    () => ({
      counts: signedIn ? counts : EMPTY,
      client: signedIn ? client : null,
      state: signedIn ? state : ('offline' as const),
      refresh,
    }),
    [signedIn, counts, client, state, refresh],
  );
  return <InboxContext.Provider value={value}>{children}</InboxContext.Provider>;
}
