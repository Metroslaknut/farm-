import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  publicRequest: vi.fn(),
  request: vi.fn(),
  getMyAccess: vi.fn(),
  login: vi.fn(),
  verifyMfa: vi.fn(),
  supported: vi.fn(() => true),
  startAuthentication: vi.fn(),
  startRegistration: vi.fn(),
}));
vi.mock('../src/api', () => ({
  publicApi: {
    request: m.publicRequest,
    login: m.login,
    verifyMfa: m.verifyMfa,
    oauthProviders: vi.fn(async () => ({ providers: [] })),
  },
  api: { request: m.request, getMyAccess: m.getMyAccess, logout: vi.fn() },
  refreshSession: vi.fn(async () => false),
}));
vi.mock('@simplewebauthn/browser', () => ({
  browserSupportsWebAuthn: m.supported,
  startAuthentication: m.startAuthentication,
  startRegistration: m.startRegistration,
}));

import { AuthProvider } from '../src/auth/AuthContext';
import { setLocale } from '../src/i18n';
import { passkeyName } from '../src/lib/passkeys';
import { PasskeysCard } from '../src/pages/farms/PasskeysCard';
import SignInPage from '../src/pages/farms/SignInPage';
import { renderAs } from './helpers';

const TOKENS = { accessToken: 'a'.repeat(40), refreshToken: 'r'.repeat(40), expiresIn: 900 };
const USER = {
  id: 'u1',
  displayName: 'Somchai',
  status: 'active' as const,
  emailVerified: true,
  phoneVerified: false,
  mfaEnabled: false,
  roles: ['user'],
  createdAt: '2026-01-01T00:00:00.000Z',
};
const ASSERTION = { id: 'cred', rawId: 'cred', type: 'public-key', response: {} };
const apiError = (status: number, code: string) => Object.assign(new Error(code), { status, code });

function Where() {
  return <output data-testid="where">{useLocation().pathname}</output>;
}

function signInPage() {
  return render(
    <MemoryRouter initialEntries={['/farms/sign-in']}>
      <AuthProvider>
        <Routes>
          <Route path="/farms/sign-in" element={<SignInPage />} />
          <Route path="*" element={<Where />} />
        </Routes>
      </AuthProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  for (const fn of Object.values(m)) fn.mockReset();
  m.supported.mockReturnValue(true);
  m.getMyAccess.mockResolvedValue({ user: USER, permissions: [], mfaRequired: false });
  m.publicRequest.mockImplementation(async (_method: string, path: string) => {
    if (path === '/auth/passkeys/login/options')
      return { challengeId: 'c'.repeat(24), options: { challenge: 'abc' } };
    if (path === '/auth/passkeys/login')
      return { status: 'authenticated', user: USER, tokens: TOKENS };
    return { providers: [] };
  });
  m.startAuthentication.mockResolvedValue(ASSERTION);
});
afterEach(() => setLocale('en'));

describe('signing in with a passkey', () => {
  it('asks the browser, sends its answer with the challenge, and signs in', async () => {
    const user = userEvent.setup();
    signInPage();
    await user.click(await screen.findByRole('button', { name: /Sign in with a passkey/ }));
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/farms'));
    expect(m.startAuthentication).toHaveBeenCalledWith({ optionsJSON: { challenge: 'abc' } });
    expect(m.publicRequest).toHaveBeenCalledWith('POST', '/auth/passkeys/login', {
      body: { challengeId: 'c'.repeat(24), credential: ASSERTION },
    });
  });

  it('an account with MFA goes on to the authenticator code', async () => {
    m.publicRequest.mockImplementation(async (_m: string, path: string) =>
      path === '/auth/passkeys/login/options'
        ? { challengeId: 'c'.repeat(24), options: {} }
        : { status: 'mfa_required', mfaToken: 't'.repeat(30) },
    );
    const user = userEvent.setup();
    signInPage();
    await user.click(await screen.findByRole('button', { name: /Sign in with a passkey/ }));
    expect(await screen.findByLabelText(/code/i)).toBeTruthy();
  });

  it('closing the browser sheet is not an error; a refused passkey says so', async () => {
    m.startAuthentication.mockRejectedValueOnce(
      Object.assign(new Error('cancelled'), { name: 'NotAllowedError' }),
    );
    const user = userEvent.setup();
    signInPage();
    const button = await screen.findByRole('button', { name: /Sign in with a passkey/ });
    await user.click(button);
    await waitFor(() => expect(m.startAuthentication).toHaveBeenCalled());
    expect(screen.queryByRole('alert')).toBeNull();

    m.publicRequest.mockImplementation(async (_m: string, path: string) => {
      if (path === '/auth/passkeys/login/options')
        return { challengeId: 'c'.repeat(24), options: {} };
      throw Object.assign(new Error('Invalid credentials'), {
        status: 401,
        code: 'INVALID_CREDENTIALS',
      });
    });
    await user.click(button);
    expect(await screen.findByText(/Invalid credentials/)).toBeTruthy();
  });

  it('is not offered where the browser has no passkeys', async () => {
    m.supported.mockReturnValue(false);
    signInPage();
    await screen.findByRole('button', { name: 'Sign in' });
    expect(screen.queryByRole('button', { name: /passkey/i })).toBeNull();
  });

  it('in Thai', async () => {
    setLocale('th');
    signInPage();
    expect(await screen.findByRole('button', { name: /เข้าสู่ระบบด้วย Passkey/ })).toBeTruthy();
  });
});

describe('account settings → passkeys', () => {
  const passkey = {
    id: 'p1',
    name: 'Chrome · macOS',
    synced: true,
    createdAt: '2026-11-30T10:00:00.000Z',
    lastUsedAt: null,
  };

  it('lists, adds (with the password when the sign-in is old) and removes', async () => {
    let passkeys = [passkey];
    m.request.mockImplementation(
      async (method: string, path: string, opts?: { body?: { password?: string } }) => {
        if (method === 'GET' && path === '/auth/passkeys') return { passkeys };
        if (path === '/auth/passkeys/register/options') {
          if (!opts?.body?.password) throw apiError(403, 'RECENT_SIGN_IN_REQUIRED');
          return { challengeId: 'd'.repeat(24), options: { challenge: 'xyz' } };
        }
        if (method === 'POST' && path === '/auth/passkeys') {
          passkeys = [...passkeys, { ...passkey, id: 'p2', name: 'Safari · iOS' }];
          return { passkey: passkeys[1] };
        }
        if (method === 'DELETE') {
          passkeys = passkeys.filter((p) => `/auth/passkeys/${p.id}` !== path);
          return undefined;
        }
        throw new Error(`unexpected ${method} ${path}`);
      },
    );
    m.startRegistration.mockResolvedValue({ id: 'new', response: {} });
    const user = userEvent.setup();
    renderAs(<PasskeysCard />);
    expect(await screen.findByText('Chrome · macOS')).toBeTruthy();
    expect(screen.getByText(/synced/)).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Add a passkey' }));
    const password = await screen.findByLabelText(/Your password/);
    await user.type(password, 'my password');
    await user.click(screen.getByRole('button', { name: 'Add a passkey' }));
    expect(await screen.findByText('Safari · iOS')).toBeTruthy();
    expect(m.startRegistration).toHaveBeenCalledWith({ optionsJSON: { challenge: 'xyz' } });
    const sent = m.request.mock.calls.find(
      ([method, path]) => method === 'POST' && path === '/auth/passkeys',
    );
    expect(sent?.[2]).toMatchObject({
      body: { challengeId: 'd'.repeat(24), name: expect.any(String) },
    });

    await user.click(screen.getAllByRole('button', { name: 'Remove' })[0]!);
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(screen.queryByText('Chrome · macOS')).toBeNull());
  });
});

describe('passkey names', () => {
  it('browser and system, so people can tell their passkeys apart', () => {
    expect(
      passkeyName(
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
      ),
    ).toBe('Chrome · macOS');
    expect(
      passkeyName(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
      ),
    ).toBe('Safari · iOS');
    expect(passkeyName('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Edg/131.0')).toBe(
      'Edge · Windows',
    );
  });
});
