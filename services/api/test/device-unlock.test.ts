import { randomBytes } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEVICE_UNLOCK } from '@farmplus/shared-types';
import { isWeakPin } from '@farmplus/validation';
import { AuditLog, Session as SessionModel, UserDevice } from '../src/models';
import {
  PASSWORD,
  createStaff,
  createUser,
  login,
  register,
  startHarness,
  type Session,
  type TestHarness,
} from './helpers';

let h: TestHarness;
let root: Session;
beforeAll(async () => {
  h = await startHarness();
  root = await createStaff(h.app, ['super_admin']);
});
afterAll(async () => {
  await h.stop();
});

const API = '/api/v1/auth';
const key = () => randomBytes(32).toString('base64url');
const PIN = '482913';

interface Phone {
  user: Session;
  deviceId: string;
  pinSecret: string;
  biometricSecret: string;
}

async function setUp(user?: Session, over: Record<string, unknown> = {}): Promise<Phone> {
  const who = user ?? (await createUser(h.app));
  const pinSecret = key();
  const biometricSecret = key();
  const res = await request(h.app)
    .post(`${API}/devices`)
    .set(who.auth)
    .send({ name: 'My iPhone', platform: 'ios', pinSecret, pin: PIN, biometricSecret, ...over });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return { user: who, deviceId: res.body.device.id, pinSecret, biometricSecret };
}

const unlock = (body: object) => request(h.app).post(`${API}/device-login`).send(body);
const withPin = (p: Phone, pin = PIN) =>
  unlock({ method: 'pin', deviceId: p.deviceId, secret: p.pinSecret, pin });

describe('registering a device', () => {
  it('works right after a sign-in, stores nothing readable, and is listed as the current device', async () => {
    const p = await setUp();
    const stored = (await UserDevice.findById(p.deviceId).lean())!;
    const raw = JSON.stringify(stored);
    for (const secret of [PIN, p.pinSecret, p.biometricSecret]) expect(raw).not.toContain(secret);
    expect(stored.pinHash.startsWith('scrypt$')).toBe(true);

    const list = await request(h.app).get(`${API}/devices`).set(p.user.auth);
    expect(list.status).toBe(200);
    expect(list.body.devices).toEqual([
      expect.objectContaining({
        id: p.deviceId,
        name: 'My iPhone',
        platform: 'ios',
        biometricEnabled: true,
        current: true,
        lockedUntil: null,
      }),
    ]);
    expect(JSON.stringify(list.body)).not.toMatch(/Hash|secret/i);
    const audit = await AuditLog.findOne({
      action: 'auth.device_registered',
      targetId: p.deviceId,
    });
    expect(audit).toBeTruthy();
    expect(JSON.stringify(audit)).not.toContain(PIN);
  });

  it('needs a recent real sign-in, or the password again', async () => {
    const user = await createUser(h.app);
    // The sign-in is older than the window.
    await SessionModel.updateMany(
      { userId: user.id },
      {
        $set: {
          createdAt: new Date(Date.now() - (DEVICE_UNLOCK.recentSignInMinutes + 1) * 60_000),
        },
      },
    );
    const base = { name: 'Pixel', platform: 'android', pinSecret: key(), pin: PIN };
    const stale = await request(h.app).post(`${API}/devices`).set(user.auth).send(base);
    expect(stale.status).toBe(403);
    expect(stale.body.error.code).toBe('RECENT_SIGN_IN_REQUIRED');
    const wrong = await request(h.app)
      .post(`${API}/devices`)
      .set(user.auth)
      .send({ ...base, password: 'not the password' });
    expect(wrong.status).toBe(401);
    const ok = await request(h.app)
      .post(`${API}/devices`)
      .set(user.auth)
      .send({ ...base, password: PASSWORD });
    expect(ok.status).toBe(201);
  });

  it('a session from a tab hand-off or another quick unlock is not a recent sign-in', async () => {
    const p = await setUp();
    const viaDevice = await withPin(p);
    expect(viaDevice.status).toBe(200);
    const auth = { Authorization: `Bearer ${viaDevice.body.tokens.accessToken}` };
    const again = await request(h.app)
      .post(`${API}/devices`)
      .set(auth)
      .send({ name: 'Second', platform: 'ios', pinSecret: key(), pin: PIN });
    expect(again.body.error?.code).toBe('RECENT_SIGN_IN_REQUIRED');

    const handoff = await request(h.app).post(`${API}/session/handoff`).set(p.user.auth);
    expect(handoff.status).toBe(201);
    const fromTab = await request(h.app)
      .post(`${API}/devices`)
      .set({ Authorization: `Bearer ${handoff.body.tokens.accessToken}` })
      .send({ name: 'Third', platform: 'ios', pinSecret: key(), pin: PIN });
    expect(fromTab.body.error?.code).toBe('RECENT_SIGN_IN_REQUIRED');
  });

  it('refuses easy PINs, the same key twice, and more than the device limit', async () => {
    for (const pin of ['000000', '111111', '123456', '654321', '890123', '121212', '123123'])
      expect(isWeakPin(pin), pin).toBe(true);
    for (const pin of ['482913', '305718', '120934']) expect(isWeakPin(pin), pin).toBe(false);

    const user = await createUser(h.app);
    const weak = await request(h.app)
      .post(`${API}/devices`)
      .set(user.auth)
      .send({ name: 'X', platform: 'ios', pinSecret: key(), pin: '123456' });
    expect(weak.status).toBe(400);
    const same = key();
    const reused = await request(h.app)
      .post(`${API}/devices`)
      .set(user.auth)
      .send({ name: 'X', platform: 'ios', pinSecret: same, biometricSecret: same, pin: PIN });
    expect(reused.status).toBe(400);

    for (let i = 0; i < DEVICE_UNLOCK.maxDevices; i++) await setUp(user);
    const extra = await request(h.app)
      .post(`${API}/devices`)
      .set(user.auth)
      .send({ name: 'One too many', platform: 'ios', pinSecret: key(), pin: PIN });
    expect(extra.status).toBe(409);
    expect(extra.body.error.code).toBe('DEVICE_LIMIT');
  });
});

describe('signing in on the device', () => {
  it('with the right PIN: a normal session that is linked to the device', async () => {
    const p = await setUp();
    const res = await withPin(p);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.status).toBe('authenticated');
    expect(res.body.user.id).toBe(p.user.id);
    const me = await request(h.app)
      .get(`${API}/me`)
      .set({ Authorization: `Bearer ${res.body.tokens.accessToken}` });
    expect(me.status).toBe(200);
    const session = await SessionModel.findOne({ userId: p.user.id, via: 'device' });
    expect(String(session?.deviceId)).toBe(p.deviceId);
    expect(
      await AuditLog.countDocuments({ action: 'auth.device_login', targetId: p.deviceId }),
    ).toBe(1);
  });

  it('a wrong device key is a generic failure and does not count against the PIN', async () => {
    const p = await setUp();
    for (let i = 0; i < DEVICE_UNLOCK.lockAfter + 1; i++) {
      const res = await unlock({
        method: 'pin',
        deviceId: p.deviceId,
        secret: key(),
        pin: '000001',
      });
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
      expect(res.body.error.details).toBeUndefined();
    }
    expect((await UserDevice.findById(p.deviceId))!.failedAttempts).toBe(0);
    expect((await withPin(p)).status).toBe(200);
    // Unknown device: the same answer.
    const unknown = await unlock({
      method: 'pin',
      deviceId: 'a'.repeat(24),
      secret: p.pinSecret,
      pin: PIN,
    });
    expect(unknown.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('wrong PINs: attempts left, a 15-minute lock after 5, quick unlock off after 10 in total', async () => {
    const p = await setUp();
    for (let i = 1; i < DEVICE_UNLOCK.lockAfter; i++) {
      const res = await withPin(p, '305718');
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('INVALID_PIN');
      expect(res.body.error.details).toEqual([
        { path: 'remainingAttempts', message: String(DEVICE_UNLOCK.lockAfter - i) },
      ]);
    }
    const lock = await withPin(p, '305718');
    expect(lock.status).toBe(429);
    expect(lock.body.error.code).toBe('DEVICE_LOCKED');
    // Locked: even the right PIN waits.
    expect((await withPin(p)).body.error.code).toBe('DEVICE_LOCKED');
    const locked = (await UserDevice.findById(p.deviceId))!;
    expect(locked.lockedUntil!.getTime()).toBeGreaterThan(
      Date.now() + (DEVICE_UNLOCK.lockMinutes - 1) * 60_000,
    );
    expect(
      await AuditLog.countDocuments({ action: 'auth.device_locked', targetId: p.deviceId }),
    ).toBe(1);

    // The lock runs out; five more wrong PINs reach the total of ten: quick unlock is switched off.
    await UserDevice.updateOne({ _id: p.deviceId }, { $set: { lockedUntil: null } });
    for (let i = 0; i < DEVICE_UNLOCK.revokeAfter - DEVICE_UNLOCK.lockAfter; i++)
      await withPin(p, '305718');
    expect((await UserDevice.findById(p.deviceId))!.revokedAt).toBeTruthy();
    expect((await withPin(p)).body.error.code).toBe('INVALID_CREDENTIALS');
    expect(
      await AuditLog.countDocuments({ action: 'auth.device_revoked', targetId: p.deviceId }),
    ).toBe(1);
  });

  it('a success clears the wrong-PIN counters', async () => {
    const p = await setUp();
    await withPin(p, '305718');
    await withPin(p, '305718');
    expect((await withPin(p)).status).toBe(200);
    const d = (await UserDevice.findById(p.deviceId))!;
    expect([d.failedAttempts, d.totalFailures]).toEqual([0, 0]);
  });

  it('Face ID: only with the biometric key, and only where it was turned on', async () => {
    const p = await setUp();
    const ok = await unlock({
      method: 'biometric',
      deviceId: p.deviceId,
      secret: p.biometricSecret,
    });
    expect(ok.status).toBe(200);
    // The PIN key cannot stand in for the face.
    const pinKey = await unlock({ method: 'biometric', deviceId: p.deviceId, secret: p.pinSecret });
    expect(pinKey.status).toBe(401);

    const noFace = await setUp(undefined, { biometricSecret: undefined });
    const res = await unlock({ method: 'biometric', deviceId: noFace.deviceId, secret: key() });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('MFA is never skipped: an account with MFA still gets the TOTP step, and admin rights stay withheld', async () => {
    const admin = await createStaff(h.app, ['admin']);
    // Signing in afresh (the staff helper's session predates MFA enrolment) and setting up the device.
    const fresh = await login(h.app, admin.email).catch(() => null);
    expect(fresh).toBeNull(); // MFA accounts cannot get a session from the password alone…
    const p = await setUp(admin as Session, { password: PASSWORD });
    const res = await withPin(p);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('mfa_required'); // …nor from the PIN alone.
    expect(res.body.tokens).toBeUndefined();
  });

  it('a suspended account cannot unlock', async () => {
    const p = await setUp();
    const suspend = await request(h.app)
      .patch(`/api/v1/admin/users/${p.user.id}/status`)
      .set(root.auth)
      .send({ status: 'suspended', reason: 'device unlock test' });
    expect(suspend.status, JSON.stringify(suspend.body)).toBe(200);
    expect((await UserDevice.findById(p.deviceId))!.revokedAt).toBeTruthy();
    expect((await withPin(p)).status).toBe(401);
  });
});

describe('devices end with the sessions', () => {
  it('changing the password switches quick unlock off on every device', async () => {
    const { email } = await register(h.app);
    const user = await login(h.app, email);
    const a = await setUp(user);
    const b = await setUp(user);
    await request(h.app)
      .post(`${API}/password/change`)
      .set(user.auth)
      .send({ currentPassword: PASSWORD, newPassword: 'new passphrase 123' })
      .expect(204);
    for (const p of [a, b]) expect((await withPin(p)).status).toBe(401);
  });

  it('sign out everywhere does too', async () => {
    const p = await setUp();
    await request(h.app).post(`${API}/logout-all`).set(p.user.auth).expect(204);
    expect((await withPin(p)).status).toBe(401);
  });
});

describe('managing devices', () => {
  it("only the owner: someone else's device is 404 for read, change and delete", async () => {
    const p = await setUp();
    const other = await createUser(h.app);
    expect(
      (
        await request(h.app)
          .patch(`${API}/devices/${p.deviceId}`)
          .set(other.auth)
          .send({ name: 'Mine now' })
      ).status,
    ).toBe(404);
    expect(
      (await request(h.app).delete(`${API}/devices/${p.deviceId}`).set(other.auth)).status,
    ).toBe(404);
    expect((await request(h.app).get(`${API}/devices`).set(other.auth)).body.devices).toEqual([]);
    expect((await request(h.app).get(`${API}/devices`)).status).toBe(401);
  });

  it('a new PIN or turning Face ID on needs the current PIN or the password; a rename does not', async () => {
    const p = await setUp(undefined, { biometricSecret: undefined });
    const url = `${API}/devices/${p.deviceId}`;
    expect(
      (await request(h.app).patch(url).set(p.user.auth).send({ name: 'Work phone' })).body.device
        .name,
    ).toBe('Work phone');
    const bare = await request(h.app).patch(url).set(p.user.auth).send({ newPin: '305718' });
    expect(bare.body.error.code).toBe('RECENT_SIGN_IN_REQUIRED');
    const wrongPin = await request(h.app)
      .patch(url)
      .set(p.user.auth)
      .send({ newPin: '305718', currentPin: '999990' });
    expect(wrongPin.body.error.code).toBe('INVALID_PIN');
    expect((await UserDevice.findById(p.deviceId))!.failedAttempts).toBe(1);

    const changed = await request(h.app)
      .patch(url)
      .set(p.user.auth)
      .send({ newPin: '305718', currentPin: PIN });
    expect(changed.status).toBe(200);
    expect((await withPin(p, '305718')).status).toBe(200);

    const face = key();
    const on = await request(h.app)
      .patch(url)
      .set(p.user.auth)
      .send({ biometricSecret: face, password: PASSWORD });
    expect(on.body.device.biometricEnabled).toBe(true);
    expect((await unlock({ method: 'biometric', deviceId: p.deviceId, secret: face })).status).toBe(
      200,
    );
    const off = await request(h.app).patch(url).set(p.user.auth).send({ biometricSecret: null });
    expect(off.body.device.biometricEnabled).toBe(false);
  });

  it('turning it off on the phone itself keeps that session signed in', async () => {
    const p = await setUp();
    const onPhone = await withPin(p);
    const phoneAuth = { Authorization: `Bearer ${onPhone.body.tokens.accessToken}` };
    expect(
      (await request(h.app).delete(`${API}/devices/${p.deviceId}`).set(phoneAuth)).status,
    ).toBe(204);
    expect((await request(h.app).get(`${API}/me`).set(phoneAuth)).status).toBe(200);
    expect((await withPin(p)).status).toBe(401);
  });

  it('removing a device stops quick unlock there and ends the sessions on it', async () => {
    const p = await setUp();
    const onPhone = await withPin(p);
    const phoneAuth = { Authorization: `Bearer ${onPhone.body.tokens.accessToken}` };
    expect((await request(h.app).get(`${API}/me`).set(phoneAuth)).status).toBe(200);
    expect(
      (await request(h.app).delete(`${API}/devices/${p.deviceId}`).set(p.user.auth)).status,
    ).toBe(204);
    expect((await withPin(p)).status).toBe(401);
    expect((await request(h.app).get(`${API}/me`).set(phoneAuth)).status).toBe(401);
  });
});

describe('device-login input', () => {
  it('rejects malformed bodies before touching the database', async () => {
    for (const body of [
      {},
      { method: 'pin', deviceId: 'x', secret: key(), pin: PIN },
      { method: 'pin', deviceId: 'a'.repeat(24), secret: 'short', pin: PIN },
      { method: 'pin', deviceId: 'a'.repeat(24), secret: key(), pin: '12345' },
      { method: 'face', deviceId: 'a'.repeat(24), secret: key() },
      { method: 'biometric', deviceId: 'a'.repeat(24), secret: key(), pin: PIN },
    ])
      expect((await unlock(body)).status, JSON.stringify(body)).toBe(400);
  });
});

describe('unlocking the app again (no new session)', () => {
  const verify = (auth: Record<string, string>, p: Phone, body: object) =>
    request(h.app).post(`${API}/devices/${p.deviceId}/verify`).set(auth).send(body);

  it('the right PIN: 204, and no session is created', async () => {
    const p = await setUp();
    const before = await SessionModel.countDocuments({ userId: p.user.id });
    expect((await verify(p.user.auth, p, { secret: p.pinSecret, pin: PIN })).status).toBe(204);
    expect(await SessionModel.countDocuments({ userId: p.user.id })).toBe(before);
    expect(
      await AuditLog.countDocuments({ action: 'auth.device_unlocked', targetId: p.deviceId }),
    ).toBe(1);
  });

  it('wrong PINs count and lock exactly like signing in', async () => {
    const p = await setUp();
    for (let i = 1; i < DEVICE_UNLOCK.lockAfter; i++) {
      const res = await verify(p.user.auth, p, { secret: p.pinSecret, pin: '305718' });
      expect(res.body.error.code).toBe('INVALID_PIN');
    }
    expect((await verify(p.user.auth, p, { secret: p.pinSecret, pin: '305718' })).status).toBe(429);
    expect((await withPin(p)).body.error.code).toBe('DEVICE_LOCKED');
  });

  it("only the device's owner with its key; signed-out callers get 401", async () => {
    const p = await setUp();
    const other = await createUser(h.app);
    expect((await verify(other.auth, p, { secret: p.pinSecret, pin: PIN })).status).toBe(401);
    expect((await verify(p.user.auth, p, { secret: key(), pin: PIN })).status).toBe(401);
    expect(
      (
        await request(h.app)
          .post(`${API}/devices/${p.deviceId}/verify`)
          .send({ secret: p.pinSecret, pin: PIN })
      ).status,
    ).toBe(401);
    // A wrong key never counts against the PIN.
    expect((await UserDevice.findById(p.deviceId))!.failedAttempts).toBe(0);
  });
});
