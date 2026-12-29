import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  login: vi.fn(),
  verifyMfa: vi.fn(),
  getMyAccess: vi.fn(),
  request: vi.fn(),
  publicRequest: vi.fn(),
}));
vi.mock('../src/api', () => ({
  publicApi: {
    login: m.login,
    verifyMfa: m.verifyMfa,
    request: m.publicRequest,
    oauthProviders: async () => ({ providers: [] }),
  },
  api: { request: m.request, getMyAccess: m.getMyAccess, logout: vi.fn() },
  refreshSession: vi.fn(async () => false),
}));

import { AuthContext, AuthProvider, withHelpers } from '../src/auth/AuthContext';
import { mfaChallenge } from '../src/auth/mfaChallenge';
import { setLocale } from '../src/i18n';
import SecurityPage from '../src/pages/admin/account/SecurityPage';
import AdminLogin from '../src/pages/admin/login';
import { Protected } from '../src/pages/admin/RouteGuards';
import AccountSettingsPage from '../src/pages/farms/AccountSettingsPage';
import SignInPage from '../src/pages/farms/SignInPage';
import { renderAs } from './helpers';

const TOKENS = { accessToken: 'a'.repeat(40), refreshToken: 'r'.repeat(40), expiresIn: 900 };
const USER = {
  id: 'u1',
  displayName: 'Tester',
  status: 'active' as const,
  emailVerified: true,
  phoneVerified: false,
  mfaEnabled: true,
  roles: ['buyer'],
  createdAt: '2026-01-01T00:00:00.000Z',
};
const MFA_TOKEN = 'm'.repeat(40);
const apiError = (status: number, code: string) => Object.assign(new Error(code), { status, code });

const Where = () => <output data-testid="where">{useLocation().pathname}</output>;

beforeEach(() => {
  // Node shadows jsdom's localStorage (see tours.test.tsx): an in-memory one, new for every test.
  const kept = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k),
    dump: () => JSON.stringify([...kept]),
  });
  for (const fn of Object.values(m)) fn.mockReset();
  m.getMyAccess.mockResolvedValue({ user: USER, permissions: [], mfaRequired: false });
  m.request.mockResolvedValue({ passkeys: [] });
  mfaChallenge.clear();
});
afterEach(() => setLocale('en'));

const PAGES = [
  {
    name: '/farms/sign-in',
    path: '/farms/sign-in',
    page: <SignInPage />,
    home: '/farms',
    code: /Authenticator or recovery code/,
  },
  {
    name: '/admin/login',
    path: '/admin/login',
    page: <AdminLogin />,
    home: '/admin',
    code: /Authenticator code or recovery code/,
  },
];

describe.each(PAGES)('signing in at $name', ({ path, page, home, code }) => {
  const open = (state?: unknown) =>
    render(
      <MemoryRouter initialEntries={[{ pathname: path, state }]}>
        <AuthProvider>
          <Routes>
            <Route path={path} element={page} />
            <Route path="*" element={<Where />} />
          </Routes>
        </AuthProvider>
      </MemoryRouter>,
    );
  const firstStep = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.type(await screen.findByLabelText(/Email or phone/), 'me@example.test');
    await user.type(screen.getByLabelText(/^Password/), 'long enough password');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
  };

  it('no code box at first; an ordinary user goes straight in', async () => {
    m.login.mockResolvedValue({ status: 'authenticated', user: USER, tokens: TOKENS });
    const user = userEvent.setup();
    open();
    await screen.findByLabelText(/Email or phone/);
    expect(screen.queryByLabelText(code)).toBeNull();
    await firstStep(user);
    expect((await screen.findByTestId('where')).textContent).toBe(home);
    expect(m.verifyMfa).not.toHaveBeenCalled();
  });

  it('an administrator gets the code step: a wrong code can be retried, a recovery code works', async () => {
    m.login.mockResolvedValue({ status: 'mfa_required', mfaToken: MFA_TOKEN });
    m.verifyMfa.mockRejectedValueOnce(apiError(401, 'INVALID_MFA_CODE'));
    m.verifyMfa.mockResolvedValueOnce({ status: 'authenticated', user: USER, tokens: TOKENS });
    const user = userEvent.setup();
    open();
    await firstStep(user);

    const box = (await screen.findByLabelText(code)) as HTMLInputElement;
    expect(screen.getByRole('heading', { name: /administrator/ })).toBeTruthy();
    expect(document.activeElement).toBe(box);
    expect(box.autocomplete).toBe('one-time-code');
    expect(box.getAttribute('inputmode')).toBeNull(); // letters must be typeable on a phone
    expect(screen.queryByLabelText(/^Password/)).toBeNull();

    await user.type(box, '000000');
    await user.click(screen.getByRole('button', { name: 'Verify' }));
    await waitFor(() => expect(box.getAttribute('aria-invalid')).toBe('true'));
    const described = document.getElementById(box.getAttribute('aria-describedby')!);
    expect(described?.textContent).toMatch(/INVALID_MFA_CODE/);
    expect(document.activeElement).toBe(box);

    await user.clear(box);
    await user.type(box, 'ab12c-34def');
    await user.click(screen.getByRole('button', { name: 'Verify' }));
    expect((await screen.findByTestId('where')).textContent).toBe(home);
    expect(m.login).toHaveBeenCalledTimes(1);
    expect(m.verifyMfa).toHaveBeenLastCalledWith(MFA_TOKEN, 'ab12c-34def');
  });

  it('"Back" returns to an empty password and forgets the challenge', async () => {
    m.login.mockResolvedValue({ status: 'mfa_required', mfaToken: MFA_TOKEN });
    const user = userEvent.setup();
    open();
    await firstStep(user);
    await user.click(await screen.findByRole('button', { name: 'Back' }));
    expect((screen.getByLabelText(/Email or phone/) as HTMLInputElement).value).toBe(
      'me@example.test',
    );
    expect((screen.getByLabelText(/^Password/) as HTMLInputElement).value).toBe('');
    expect(mfaChallenge.get()).toBeNull();
  });

  it('an expired challenge starts again with an explanation', async () => {
    m.login.mockResolvedValue({ status: 'mfa_required', mfaToken: MFA_TOKEN });
    m.verifyMfa.mockRejectedValue(apiError(401, 'INVALID_TOKEN'));
    const user = userEvent.setup();
    open();
    await firstStep(user);
    await user.type(await screen.findByLabelText(code), '123456');
    await user.click(screen.getByRole('button', { name: 'Verify' }));
    expect(await screen.findByLabelText(/^Password/)).toBeTruthy();
    expect(screen.getByText(/Your sign-in expired/)).toBeTruthy();
  });

  it('a reload after a social sign-in (state kept, challenge gone) shows the first step', async () => {
    open({ mfa: true });
    expect(await screen.findByLabelText(/Email or phone/)).toBeTruthy();
    expect(screen.queryByLabelText(code)).toBeNull();
  });

  it('the password is never kept in storage or the address', async () => {
    m.login.mockResolvedValue({ status: 'mfa_required', mfaToken: MFA_TOKEN });
    const user = userEvent.setup();
    open();
    await firstStep(user);
    await screen.findByLabelText(code);
    const kept =
      (localStorage as unknown as { dump(): string }).dump() +
      JSON.stringify({ ...sessionStorage }) +
      window.location.href;
    expect(kept).not.toContain('long enough password');
    expect(kept).not.toContain(MFA_TOKEN);
  });
});

it('the code step is in Thai', async () => {
  setLocale('th');
  mfaChallenge.set(MFA_TOKEN);
  render(
    <MemoryRouter initialEntries={[{ pathname: '/farms/sign-in', state: { mfa: true } }]}>
      <AuthProvider>
        <SignInPage />
      </AuthProvider>
    </MemoryRouter>,
  );
  expect(await screen.findByRole('heading', { name: 'ยืนยันตัวตนผู้ดูแลระบบ' })).toBeTruthy();
  expect(screen.getByLabelText(/รหัสจากแอปยืนยันตัวตนหรือรหัสกู้คืน/)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'ย้อนกลับ' })).toBeTruthy();
});

describe('two-step settings are for administrators', () => {
  it('an ordinary account sees no setup', () => {
    renderAs(<SecurityPage />, { permissions: [] });
    expect(screen.getByText(/for administrators only/)).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('an enrolled administrator can see it is on, with no way to switch it off', () => {
    renderAs(<SecurityPage />, { permissions: ['users.read'] });
    expect(screen.getByText(/MFA is enabled for your account/)).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('enrolled but not verified in this session: told to sign in again', () => {
    renderAs(<SecurityPage />, { mfaRequired: true });
    expect(screen.getByText(/sign in again with a code/)).toBeTruthy();
  });

  it('an admin page takes an administrator without the second step to the setup', () => {
    renderAs(
      <Routes>
        <Route
          path="/admin/users"
          element={
            <Protected anyOf={['users.read']}>
              <p>users</p>
            </Protected>
          }
        />
        <Route path="/admin/account/security" element={<p>setup</p>} />
      </Routes>,
      { mfaRequired: true, route: '/admin/users' },
    );
    expect(screen.getByText('setup')).toBeTruthy();
  });
});

describe('the "no more codes" notice', () => {
  const TEXT = /no longer needs a code/;
  const settings = (over: { mfaEnabled?: boolean; permissions?: string[] } = {}) => {
    const noop = async () => undefined;
    const value = withHelpers(
      {
        status: 'authenticated',
        user: { ...USER, mfaEnabled: over.mfaEnabled ?? true },
        permissions: over.permissions ?? [],
        mfaRequired: false,
      },
      {
        login: async () => 'authenticated',
        completeSignIn: async () => 'authenticated',
        verifyMfa: noop,
        logout: noop,
        reload: noop,
      },
    );
    return render(
      <AuthContext.Provider value={value}>
        <MemoryRouter>
          <AccountSettingsPage />
        </MemoryRouter>
      </AuthContext.Provider>,
    );
  };

  it('is shown once to someone who had switched it on', () => {
    const first = settings();
    expect(screen.getByText(TEXT)).toBeTruthy();
    first.unmount();
    settings();
    expect(screen.queryByText(TEXT)).toBeNull();
  });

  it('is not shown to administrators or people who never had it', () => {
    settings({ permissions: ['users.read'] }).unmount();
    settings({ mfaEnabled: false });
    expect(screen.queryByText(TEXT)).toBeNull();
    expect(localStorage.getItem('farmplus.mfaNotice.u1')).toBeNull();
  });
});
