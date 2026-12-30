import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN_ROLE_KEYS } from '@farmplus/shared-types';
import { currentStep, totpAt } from '../src/lib/totp';
import { Role, RolePermission, Session as SessionModel, User, UserRole } from '../src/models';
import { AuthService } from '../src/services/auth.service';
import {
  PASSWORD,
  startHarness,
  createStaff,
  createStaffWithPermissions,
  createUser,
  login,
  type TestHarness,
  type Staff,
} from './helpers';

const API = '/api/v1';
let h: TestHarness;
let root: Staff;
const api = () => request(h.app);

beforeAll(async () => {
  h = await startHarness();
  root = await createStaff(h.app, ['super_admin']);
});
afterAll(async () => h.stop());

const signIn = (identifier: string, password = PASSWORD, extra: object = {}) =>
  api()
    .post(`${API}/auth/login`)
    .send({ identifier, password, ...extra });
const verify = (mfaToken: string, code: string) =>
  api().post(`${API}/auth/mfa/verify`).send({ mfaToken, code });
const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
const usersAs = (auth: { Authorization: string }) => api().get(`${API}/users`).set(auth);
const grant = (id: string, roleKey: string) =>
  api().post(`${API}/users/${id}/roles`).set(root.auth).send({ roleKey });

/** Someone who switched two-step verification on before it became administrators-only (their session is verified). */
async function legacyMember(roles: string[] = []): Promise<Staff> {
  const staff = await createStaff(h.app, ['support', ...roles]);
  const support = await Role.findOne({ key: 'support' });
  await UserRole.deleteOne({ userId: staff.id, roleId: support!._id });
  return staff;
}

describe('ordinary users are never asked for a code', () => {
  it.each([['buyer'], ['seller'], ['farm_owner']])('%s signs in with the password', async (key) => {
    const plain = await createStaff(h.app, [key], { enrollMfa: false });
    expect((await signIn(plain.email)).body.status).toBe('authenticated');
    const legacy = await legacyMember([key]);
    const res = await signIn(legacy.email);
    expect(res.body.status).toBe('authenticated');
    expect(res.body.tokens.accessToken).toBeTruthy();
  });

  it('switching it on in the past keeps the secret and recovery codes stored', async () => {
    const legacy = await legacyMember();
    await signIn(legacy.email);
    const stored = (await User.findById(legacy.id))!;
    expect(stored.mfa.enabled).toBe(true);
    expect(stored.mfa.secretEnc).toBeTruthy();
    expect(stored.mfa.recoveryCodeHashes).toHaveLength(10);
  });

  it('every other way of signing in follows the same rule', async () => {
    const auth = new AuthService(h.ctx);
    const deviceId = (await User.findById(root.id))!._id; // any id: the device was checked before this step
    const statuses = async (id: string) => {
      const user = (await User.findById(id))!;
      return [
        (await auth.loginVerifiedUser(user, {})).status,
        (await auth.loginFromDevice(user, deviceId, {})).status,
        (await auth.loginWithPasskey(user, {})).status,
      ];
    };
    expect(await statuses((await legacyMember()).id)).toEqual(Array(3).fill('authenticated'));
    expect(await statuses(root.id)).toEqual(Array(3).fill('mfa_required'));
  });

  it('a code sent along with the password is ignored, not an error; other extra fields still are', async () => {
    const legacy = await legacyMember();
    for (const code of ['000000', '', 123, null])
      expect((await signIn(legacy.email, PASSWORD, { code })).body.status).toBe('authenticated');
    expect((await signIn(legacy.email, PASSWORD, { role: 'admin' })).status).toBe(400);
  });

  it('cannot enrol, so nobody can plant a secret on their account', async () => {
    const user = await createUser(h.app);
    for (const [path, body] of [
      ['setup', {}],
      ['enable', { code: '123456' }],
    ] as const) {
      const res = await api().post(`${API}/auth/mfa/${path}`).set(user.auth).send(body);
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('MFA_ADMIN_ONLY');
    }
  });
});

describe('administrators always give a code', () => {
  it.each(ADMIN_ROLE_KEYS.map((k) => [k]))('%s', async (key) => {
    const admin = await createStaff(h.app, [key]);
    const res = await signIn(admin.email);
    expect(res.body.status).toBe('mfa_required');
    expect(res.body.tokens).toBeUndefined();
    const ok = await verify(
      res.body.mfaToken,
      totpAt(admin.totpSecret, currentStep() + 1), // this step was used to enrol
    );
    expect(ok.status).toBe(200);
    expect((await usersAs(bearer(ok.body.tokens.accessToken))).status).toBe(200);
  });

  it('a custom role with permissions counts, even if its MFA flag is missing', async () => {
    const staff = await createStaffWithPermissions(h.app, root, ['users.read']);
    expect((await signIn(staff.email)).body.status).toBe('mfa_required');
    const link = await UserRole.find({ userId: staff.id });
    const roleIds = link.map((l) => l.roleId);
    expect(await RolePermission.countDocuments({ roleId: { $in: roleIds } })).toBe(1);
    await Role.updateMany({ _id: { $in: roleIds } }, { $set: { requiresMfa: false } });
    expect((await signIn(staff.email)).body.status).toBe('mfa_required');
    await SessionModel.updateMany({ userId: staff.id }, { $set: { mfaVerified: false } });
    expect((await usersAs(staff.auth)).body.error.code).toBe('MFA_REQUIRED');
  });

  it('a code in the sign-in body does not stand in for the second step', async () => {
    const admin = await createStaff(h.app, ['support']);
    const res = await signIn(admin.email, PASSWORD, { code: admin.recoveryCodes[0] });
    expect(res.body.status).toBe('mfa_required');
    expect((await User.findById(admin.id))!.mfa.recoveryCodeHashes).toHaveLength(10);
  });

  it('refuses a wrong, an expired and a used code; a recovery code works once', async () => {
    const admin = await createStaff(h.app, ['admin']);
    const { mfaToken } = (await signIn(admin.email)).body;
    for (const code of ['000000', totpAt(admin.totpSecret, currentStep() - 10)]) {
      const bad = await verify(mfaToken, code);
      expect(bad.status).toBe(401);
      expect(bad.body.error.code).toBe('INVALID_MFA_CODE');
    }
    // The same challenge can be retried: no need to type the password again.
    expect((await verify(mfaToken, admin.recoveryCodes[0]!)).status).toBe(200);
    expect((await verify(mfaToken, admin.recoveryCodes[0]!)).status).toBe(401);
  });

  it('a wrong password gets the same answer as for anyone else', async () => {
    const admin = await createStaff(h.app, ['admin']);
    const user = await createUser(h.app);
    const [a, b] = [
      await signIn(admin.email, 'wrong password 1'),
      await signIn(user.email, 'wrong password 1'),
    ];
    expect(a.status).toBe(401);
    expect(a.status).toBe(b.status);
    const shape = (body: { error: Record<string, unknown> }) => {
      return { ...body.error, requestId: undefined };
    };
    expect(shape(a.body)).toEqual(shape(b.body));
  });

  it('not enrolled yet: signed in, admin rights on hold before and after a refresh, until enrolment', async () => {
    const admin = await createStaff(h.app, ['admin'], { enrollMfa: false });
    expect((await usersAs(admin.auth)).body.error.code).toBe('MFA_REQUIRED');
    const refreshed = await api()
      .post(`${API}/auth/refresh`)
      .send({ refreshToken: admin.refreshToken });
    expect(refreshed.status).toBe(200);
    const auth = bearer((refreshed.body.tokens ?? refreshed.body).accessToken);
    expect((await usersAs(auth)).body.error.code).toBe('MFA_REQUIRED');
    expect((await api().get(`${API}/auth/me`).set(auth)).body.mfaRequired).toBe(true);

    const { secret } = (await api().post(`${API}/auth/mfa/setup`).set(auth)).body;
    await api()
      .post(`${API}/auth/mfa/enable`)
      .set(auth)
      .send({ code: totpAt(secret, currentStep()) })
      .expect(200);
    expect((await usersAs(auth)).status).toBe(200);
  });

  it('a verified session stays verified after a refresh', async () => {
    const admin = await createStaff(h.app, ['admin']);
    const refreshed = await api()
      .post(`${API}/auth/refresh`)
      .send({ refreshToken: admin.refreshToken });
    const auth = bearer((refreshed.body.tokens ?? refreshed.body).accessToken);
    expect((await usersAs(auth)).status).toBe(200);
  });
});

describe('role changes', () => {
  it('promoted while signed in: neither a verified nor an unverified old session gains admin rights', async () => {
    const verified = await legacyMember(); // this session passed a code long ago
    const unverified = await login(h.app, verified.email);
    expect(
      (await SessionModel.find({ userId: verified.id })).map((s) => s.mfaVerified).sort(),
    ).toEqual([false, true]);
    expect((await grant(verified.id, 'support')).status).toBe(201);

    for (const s of [verified, unverified]) {
      expect((await usersAs(s.auth)).status).toBe(401);
      const refreshed = await api()
        .post(`${API}/auth/refresh`)
        .send({ refreshToken: s.refreshToken });
      expect(refreshed.status).toBe(401);
    }
    const again = await signIn(verified.email);
    expect(again.body.status).toBe('mfa_required');
    const ok = await verify(again.body.mfaToken, verified.recoveryCodes[0]!);
    expect((await usersAs(bearer(ok.body.tokens.accessToken))).status).toBe(200);
  });

  it('an ordinary role, or a second admin role, does not sign anyone out', async () => {
    const user = await createUser(h.app);
    expect((await grant(user.id, 'seller')).status).toBe(201);
    expect((await api().get(`${API}/auth/me`).set(user.auth)).status).toBe(200);
    const admin = await createStaff(h.app, ['support']);
    expect((await grant(admin.id, 'moderator')).status).toBe(201);
    expect((await usersAs(admin.auth)).status).toBe(200);
  });

  it('demoted to an ordinary user: the next sign-in asks for no code', async () => {
    const admin = await createStaff(h.app, ['support']);
    expect((await signIn(admin.email)).body.status).toBe('mfa_required');
    await api().delete(`${API}/users/${admin.id}/roles/support`).set(root.auth).expect(200);
    expect((await usersAs(admin.auth)).status).toBe(401);
    const res = await signIn(admin.email);
    expect(res.body.status).toBe('authenticated');
    expect((await usersAs(bearer(res.body.tokens.accessToken))).status).toBe(403);
  });
});
