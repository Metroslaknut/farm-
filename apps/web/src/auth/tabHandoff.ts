import type { AuthTokens } from '@farmplus/shared-types';

/**
 * Tab hand-off (staging QA #14): a new tab of the same browser has no session (refresh tokens live in each tab's
 * sessionStorage). It asks an open, signed-in FARM+ tab on a same-origin BroadcastChannel; that tab asks the API for
 * a separate session (`POST /auth/session/handoff`: refresh tokens are single-use, so a tab never shares its own) and
 * passes the new tokens back. Nothing is written to localStorage or cookies except a "someone is signed in" hint, so a
 * guest's first page does not wait for an answer that will never come.
 *
 * Handshake (one session per request, even with several tabs open): new tab `ask` → each signed-in tab `offer` →
 * the new tab picks the first and sends `take` → that tab replies `session` (or `none`).
 */
const CHANNEL = 'farmplus.auth';
const HINT = 'farmplus.signedInTab';
const OFFER_WAIT_MS = 400;
const SESSION_WAIT_MS = 6000;
/**
 * A signed-in tab hands out at most this many sessions per minute (each is a new API session), and offers itself at
 * most `MAX_OFFERS` times: a page flooding the channel cannot make it create sessions without end.
 */
const RATE_WINDOW_MS = 60_000;
const MAX_HANDOFFS = 5;
const MAX_OFFERS = 20;

type Message =
  | { type: 'ask'; from: string }
  | { type: 'offer'; from: string; to: string }
  | { type: 'take'; from: string; to: string }
  | { type: 'session'; to: string; tokens: AuthTokens }
  | { type: 'none'; to: string };

const isId = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 100;

function isTokens(v: unknown): v is AuthTokens {
  const t = v as Partial<AuthTokens> | null;
  return (
    typeof t === 'object' &&
    t !== null &&
    t.tokenType === 'Bearer' &&
    typeof t.accessToken === 'string' &&
    t.accessToken.length > 0 &&
    typeof t.refreshToken === 'string' &&
    t.refreshToken.length > 0 &&
    typeof t.expiresIn === 'number'
  );
}

/** Anything on the channel is checked before use: only well-formed messages of the handshake are acted on. */
export function isHandoffMessage(v: unknown): v is Message {
  if (typeof v !== 'object' || v === null) return false;
  const m = v as Record<string, unknown>;
  switch (m['type']) {
    case 'ask':
      return isId(m['from']);
    case 'offer':
    case 'take':
      return isId(m['from']) && isId(m['to']);
    case 'session':
      return isId(m['to']) && isTokens(m['tokens']);
    case 'none':
      return isId(m['to']);
    default:
      return false;
  }
}

/** A sliding-window counter: `take()` is false once `max` events happened in the last `windowMs`. */
export function rateLimit(max: number, windowMs: number, now: () => number = Date.now) {
  const times: number[] = [];
  return {
    take(): boolean {
      const t = now();
      while (times.length && t - times[0]! >= windowMs) times.shift();
      if (times.length >= max) return false;
      times.push(t);
      return true;
    },
  };
}

const tabId = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random()}`;

const channel = (): BroadcastChannel | null =>
  typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(CHANNEL);

/** Whether some tab of this browser said it was signed in (a hint only: no token is stored). */
function hinted(): boolean {
  try {
    return localStorage.getItem(HINT) === '1';
  } catch {
    return false;
  }
}

export function setSignedInHint(signedIn: boolean): void {
  try {
    if (signedIn) localStorage.setItem(HINT, '1');
    else localStorage.removeItem(HINT);
  } catch {
    /* storage blocked: the next new tab simply signs in */
  }
}

/** New tab: ask the other tabs for a session. Resolves to null when none answers. */
export function requestSessionFromOtherTab(): Promise<AuthTokens | null> {
  const bc = channel();
  if (!bc || !hinted()) {
    bc?.close();
    return Promise.resolve(null);
  }
  const me = tabId();
  return new Promise((resolve) => {
    let taken = false;
    const done = (tokens: AuthTokens | null) => {
      clearTimeout(offerTimer);
      clearTimeout(sessionTimer);
      bc.close();
      resolve(tokens);
    };
    const offerTimer = setTimeout(() => {
      if (!taken) done(null); // no signed-in tab answered (the hint was stale)
    }, OFFER_WAIT_MS);
    let sessionTimer: ReturnType<typeof setTimeout> | undefined;
    bc.onmessage = (event: MessageEvent<unknown>) => {
      const m = event.data;
      if (!isHandoffMessage(m)) return;
      if (m.type === 'offer' && m.to === me && !taken) {
        taken = true;
        bc.postMessage({ type: 'take', from: me, to: m.from } satisfies Message);
        sessionTimer = setTimeout(() => done(null), SESSION_WAIT_MS);
      } else if (m.type === 'session' && m.to === me) done(m.tokens);
      else if (m.type === 'none' && m.to === me) done(null);
    };
    bc.postMessage({ type: 'ask', from: me } satisfies Message);
  });
}

/**
 * Signed-in tab: answer other tabs' requests while signed in. `createSession` asks the API for a separate session.
 * Returns a function that stops answering (on sign-out or unmount).
 */
export function answerOtherTabs(createSession: () => Promise<AuthTokens>): () => void {
  const bc = channel();
  if (!bc) return () => undefined;
  const me = tabId();
  const offers = rateLimit(MAX_OFFERS, RATE_WINDOW_MS);
  const handoffs = rateLimit(MAX_HANDOFFS, RATE_WINDOW_MS);
  bc.onmessage = (event: MessageEvent<unknown>) => {
    const m = event.data;
    if (!isHandoffMessage(m)) return;
    if (m.type === 'ask') {
      if (offers.take()) bc.postMessage({ type: 'offer', from: me, to: m.from } satisfies Message);
    } else if (m.type === 'take' && m.to === me) {
      // Over the limit: say no at once (the new tab then shows the sign-in page) instead of creating a session.
      if (!handoffs.take()) {
        bc.postMessage({ type: 'none', to: m.from } satisfies Message);
        return;
      }
      createSession().then(
        (tokens) => bc.postMessage({ type: 'session', to: m.from, tokens } satisfies Message),
        () => bc.postMessage({ type: 'none', to: m.from } satisfies Message),
      );
    }
  };
  return () => bc.close();
}

/**
 * Signing out in one tab signs out every tab of this browser (code review L-14). Each tab holds its own session (see
 * above), so the message carries nothing: every signed-in tab ends its own session with the API and clears itself. A
 * separate channel keeps the hand-off handshake strict. Same-origin pages only; the worst a forged message can do is
 * sign the person out.
 */
const SIGN_OUT_CHANNEL = 'farmplus.auth.signout';

export function announceSignOut(): void {
  const bc =
    typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(SIGN_OUT_CHANNEL);
  if (!bc) return;
  bc.postMessage({ type: 'signed-out' });
  bc.close();
}

/** Calls `onSignOut` when another tab of this browser signs out. Returns a function that stops listening. */
export function onSignOutElsewhere(onSignOut: () => void): () => void {
  const bc =
    typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(SIGN_OUT_CHANNEL);
  if (!bc) return () => undefined;
  bc.onmessage = (event: MessageEvent<unknown>) => {
    const m = event.data as { type?: unknown } | null;
    if (typeof m === 'object' && m !== null && m.type === 'signed-out') onSignOut();
  };
  return () => bc.close();
}
