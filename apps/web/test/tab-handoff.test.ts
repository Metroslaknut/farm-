import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  announceSignOut,
  answerOtherTabs,
  isHandoffMessage,
  onSignOutElsewhere,
  rateLimit,
} from '../src/auth/tabHandoff';

/** Code review 2026-11-30 L-15: messages on the tab hand-off channel are checked, and handing out sessions is limited. */
const tokens = { tokenType: 'Bearer', accessToken: 'a', refreshToken: 'r', expiresIn: 900 };

describe('isHandoffMessage', () => {
  it('accepts only well-formed handshake messages', () => {
    expect(isHandoffMessage({ type: 'ask', from: 't1' })).toBe(true);
    expect(isHandoffMessage({ type: 'offer', from: 't1', to: 't2' })).toBe(true);
    expect(isHandoffMessage({ type: 'take', from: 't1', to: 't2' })).toBe(true);
    expect(isHandoffMessage({ type: 'session', to: 't1', tokens })).toBe(true);
    expect(isHandoffMessage({ type: 'none', to: 't1' })).toBe(true);

    for (const bad of [
      null,
      'ask',
      { type: 'ask' },
      { type: 'ask', from: 42 },
      { type: 'ask', from: 'x'.repeat(101) },
      { type: 'take', from: 't1' },
      { type: 'session', to: 't1' },
      { type: 'session', to: 't1', tokens: { ...tokens, accessToken: '' } },
      { type: 'session', to: 't1', tokens: { ...tokens, tokenType: 'Basic' } },
      { type: 'logout', to: 't1' },
    ])
      expect(isHandoffMessage(bad)).toBe(false);
  });
});

describe('rateLimit', () => {
  it('allows `max` events per window, then again once the oldest leaves the window', () => {
    let now = 0;
    const limit = rateLimit(2, 1000, () => now);
    expect(limit.take()).toBe(true);
    now = 400;
    expect(limit.take()).toBe(true);
    expect(limit.take()).toBe(false);
    now = 1000; // the first one left the window
    expect(limit.take()).toBe(true);
    expect(limit.take()).toBe(false);
  });
});

describe('answerOtherTabs', () => {
  const opened: BroadcastChannel[] = [];
  const stops: (() => void)[] = [];
  afterEach(() => {
    stops.splice(0).forEach((stop) => stop());
    opened.splice(0).forEach((bc) => bc.close());
  });

  it('ignores malformed messages and creates at most 5 sessions a minute, answering "none" beyond that', async () => {
    const createSession = vi.fn(async () => tokens);
    stops.push(answerOtherTabs(createSession as never));
    const other = new BroadcastChannel('farmplus.auth');
    opened.push(other);
    const received: Record<string, unknown>[] = [];
    other.onmessage = (e: MessageEvent) => received.push(e.data as Record<string, unknown>);

    other.postMessage({ type: 'ask' }); // malformed: no answer
    other.postMessage({ type: 'ask', from: 'new-tab' });
    await vi.waitFor(() => expect(received.filter((m) => m['type'] === 'offer')).toHaveLength(1));
    const signedInTab = received[0]!['from'] as string;

    other.postMessage({ type: 'take', from: 'new-tab', to: signedInTab, extra: 1 });
    for (let i = 0; i < 5; i++)
      other.postMessage({ type: 'take', from: `new-tab-${i}`, to: signedInTab });
    await vi.waitFor(() => expect(received.filter((m) => m['type'] !== 'offer')).toHaveLength(6));
    expect(createSession).toHaveBeenCalledTimes(5);
    expect(received.filter((m) => m['type'] === 'session')).toHaveLength(5);
    expect(received.filter((m) => m['type'] === 'none')).toEqual([
      { type: 'none', to: 'new-tab-4' },
    ]);
  });
});

describe('signing out in every tab (L-14)', () => {
  it('a sign-out in one tab reaches the others; other messages on that channel are ignored', async () => {
    const onSignOut = vi.fn();
    const stop = onSignOutElsewhere(onSignOut);
    const forged = new BroadcastChannel('farmplus.auth.signout');
    try {
      forged.postMessage({ type: 'something-else' });
      forged.postMessage(null);
      announceSignOut();
      await vi.waitFor(() => expect(onSignOut).toHaveBeenCalledTimes(1));
      stop();
      announceSignOut();
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(onSignOut).toHaveBeenCalledTimes(1);
    } finally {
      stop();
      forged.close();
    }
  });
});
