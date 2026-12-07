import { timingSafeEqual } from 'node:crypto';
import type { Types } from 'mongoose';
import { DEVICE_UNLOCK, type DeviceDTO, type LoginResponse } from '@farmplus/shared-types';
import type {
  DeviceLoginInput,
  RegisterDeviceInput,
  UpdateDeviceInput,
} from '@farmplus/validation';
import type { Actor, RequestMeta } from '../context';
import { sha256Hex } from '../lib/crypto';
import { HttpError, conflict, forbidden, notFound, unauthorized } from '../lib/errors';
import { hashPassword, verifyAgainstDummy, verifyPassword } from '../lib/password';
import { Session, User, UserDevice, type UserDeviceDoc } from '../models';
import { recordAudit } from './audit.service';
import { revokeSession } from './session.service';
import type { AuthService } from './auth.service';

/**
 * Device quick unlock (mobile app): a registered phone signs in with a 6-digit PIN or with the phone's own Face ID /
 * fingerprint. Design and threat model: docs/architecture/auth.md, "Device quick unlock".
 *
 * - Two device keys: one sent with the PIN, one the phone releases only after its own biometric check. Knowing the PIN
 *   key alone therefore never allows a "biometric" sign-in without the PIN.
 * - Wrong PINs are counted here, on the server, and only once the device key is right: someone without the phone
 *   cannot lock it, and cannot learn anything from the answers either.
 * - It stands in for the password only. MFA still applies, and so do the account checks of every sign-in.
 */
const INVALID_CREDENTIALS = () => unauthorized('Invalid credentials', 'INVALID_CREDENTIALS');
const MINUTE = 60_000;

function sameHash(a: string, b: string): boolean {
  const x = Buffer.from(a, 'hex');
  const y = Buffer.from(b, 'hex');
  return x.length === y.length && timingSafeEqual(x, y);
}

function toDTO(d: UserDeviceDoc, currentDeviceId: string | null): DeviceDTO {
  const locked = d.lockedUntil && d.lockedUntil > new Date() ? d.lockedUntil : null;
  return {
    id: String(d._id),
    name: d.name,
    platform: d.platform,
    biometricEnabled: Boolean(d.biometricSecretHash),
    createdAt: d.createdAt.toISOString(),
    lastUsedAt: d.lastUsedAt ? d.lastUsedAt.toISOString() : null,
    lockedUntil: locked ? locked.toISOString() : null,
    current: currentDeviceId === String(d._id),
  };
}

export class DeviceService {
  constructor(private readonly auth: AuthService) {}

  /**
   * Turn quick unlock on for the phone making the request. Needs a real sign-in (password, Google, …) within the last
   * few minutes, or the password again: a tab hand-off or another quick unlock does not count.
   */
  async register(actor: Actor, input: RegisterDeviceInput, meta: RequestMeta): Promise<DeviceDTO> {
    const [session, user] = await Promise.all([
      Session.findOne({ _id: actor.sessionId, userId: actor.userId, revokedAt: null }),
      User.findById(actor.userId),
    ]);
    if (!session || !user) throw unauthorized();
    if (input.password !== undefined) {
      if (!(await verifyPassword(input.password, user.passwordHash)))
        throw unauthorized('The password is incorrect', 'INVALID_CREDENTIALS');
    } else {
      const recent =
        session.via === 'login' &&
        session.createdAt.getTime() > Date.now() - DEVICE_UNLOCK.recentSignInMinutes * MINUTE;
      if (!recent)
        throw forbidden(
          'Enter your password again to set up quick unlock',
          'RECENT_SIGN_IN_REQUIRED',
        );
    }
    const active = await UserDevice.countDocuments({ userId: actor.userId, revokedAt: null });
    if (active >= DEVICE_UNLOCK.maxDevices)
      throw conflict('Quick unlock is set up on too many devices', 'DEVICE_LIMIT');

    const device = await UserDevice.create({
      userId: actor.userId,
      name: input.name,
      platform: input.platform,
      pinSecretHash: sha256Hex(input.pinSecret),
      pinHash: await hashPassword(input.pin),
      biometricSecretHash: input.biometricSecret ? sha256Hex(input.biometricSecret) : null,
    });
    // This session now runs on that device: removing the device later also ends it.
    await Session.updateOne({ _id: session._id }, { $set: { deviceId: device._id } });
    await recordAudit({
      actorId: actor.userId,
      action: 'auth.device_registered',
      targetType: 'device',
      targetId: device._id,
      ip: meta.ip,
      metadata: { platform: input.platform, biometric: Boolean(input.biometricSecret) },
    });
    return toDTO(device, String(device._id));
  }

  async login(input: DeviceLoginInput, meta: RequestMeta): Promise<LoginResponse> {
    const device = await UserDevice.findOne({ _id: input.deviceId, revokedAt: null });
    const keyHash =
      input.method === 'pin' ? device?.pinSecretHash : (device?.biometricSecretHash ?? undefined);
    if (!device || !keyHash || !sameHash(keyHash, sha256Hex(input.secret))) {
      // Same cost as a real PIN check, so the answer time does not tell whether the device exists.
      if (input.method === 'pin') await verifyAgainstDummy(input.pin);
      throw INVALID_CREDENTIALS();
    }
    if (device.lockedUntil && device.lockedUntil > new Date()) {
      throw new HttpError(429, 'DEVICE_LOCKED', 'Too many wrong PINs: try again later', [
        { path: 'lockedUntil', message: device.lockedUntil.toISOString() },
      ]);
    }
    if (input.method === 'pin' && !(await verifyPassword(input.pin, device.pinHash))) {
      throw await this.wrongPin(device, meta);
    }

    const user = await User.findById(device.userId);
    if (!user) throw INVALID_CREDENTIALS();
    const result = await this.auth.loginFromDevice(user, device._id, meta);
    await UserDevice.updateOne(
      { _id: device._id },
      { $set: { failedAttempts: 0, totalFailures: 0, lockedUntil: null, lastUsedAt: new Date() } },
    );
    await recordAudit({
      actorId: device.userId,
      action: 'auth.device_login',
      targetType: 'device',
      targetId: device._id,
      ip: meta.ip,
      metadata: {
        method: input.method,
        success: true,
        mfaRequired: result.status !== 'authenticated',
      },
    });
    return result;
  }

  /** Counts a wrong PIN atomically; locks the device for a while, or switches quick unlock off for good. */
  private async wrongPin(device: UserDeviceDoc, meta: RequestMeta): Promise<HttpError> {
    const counted = await UserDevice.findOneAndUpdate(
      { _id: device._id, revokedAt: null },
      { $inc: { failedAttempts: 1, totalFailures: 1 } },
      { returnDocument: 'after', projection: { failedAttempts: 1, totalFailures: 1 } },
    );
    const total = counted?.totalFailures ?? DEVICE_UNLOCK.revokeAfter;
    const inRow = counted?.failedAttempts ?? DEVICE_UNLOCK.lockAfter;
    const base = {
      actorId: device.userId,
      targetType: 'device',
      targetId: device._id,
      ip: meta.ip,
    };

    if (total >= DEVICE_UNLOCK.revokeAfter) {
      await UserDevice.updateOne(
        { _id: device._id, revokedAt: null },
        { $set: { revokedAt: new Date(), revokedReason: 'too_many_wrong_pins' } },
      );
      await recordAudit({
        ...base,
        action: 'auth.device_revoked',
        metadata: { reason: 'too_many_wrong_pins' },
      });
      return INVALID_CREDENTIALS();
    }
    if (inRow >= DEVICE_UNLOCK.lockAfter) {
      const until = new Date(Date.now() + DEVICE_UNLOCK.lockMinutes * MINUTE);
      // Only one of several parallel attempts records the lock.
      const locked = await UserDevice.updateOne(
        { _id: device._id, failedAttempts: { $gte: DEVICE_UNLOCK.lockAfter } },
        { $set: { failedAttempts: 0, lockedUntil: until } },
      );
      if (locked.modifiedCount > 0) await recordAudit({ ...base, action: 'auth.device_locked' });
      return new HttpError(429, 'DEVICE_LOCKED', 'Too many wrong PINs: try again later', [
        { path: 'lockedUntil', message: until.toISOString() },
      ]);
    }
    await recordAudit({
      ...base,
      action: 'auth.device_login',
      metadata: { method: 'pin', success: false },
    });
    return new HttpError(401, 'INVALID_PIN', 'The PIN is incorrect', [
      { path: 'remainingAttempts', message: String(DEVICE_UNLOCK.lockAfter - inRow) },
    ]);
  }

  /**
   * The app was locked after time in the background: check the PIN for the signed-in owner of this device without
   * starting a new session. Same device key, same wrong-PIN counting and locks as signing in.
   */
  async verifyPin(
    actor: Actor,
    id: Types.ObjectId,
    input: { secret: string; pin: string },
    meta: RequestMeta,
  ): Promise<void> {
    const device = await UserDevice.findOne({ _id: id, userId: actor.userId, revokedAt: null });
    if (!device || !sameHash(device.pinSecretHash, sha256Hex(input.secret))) {
      await verifyAgainstDummy(input.pin);
      throw INVALID_CREDENTIALS();
    }
    if (device.lockedUntil && device.lockedUntil > new Date()) {
      throw new HttpError(429, 'DEVICE_LOCKED', 'Too many wrong PINs: try again later', [
        { path: 'lockedUntil', message: device.lockedUntil.toISOString() },
      ]);
    }
    if (!(await verifyPassword(input.pin, device.pinHash))) throw await this.wrongPin(device, meta);
    await UserDevice.updateOne(
      { _id: device._id },
      { $set: { failedAttempts: 0, totalFailures: 0, lockedUntil: null, lastUsedAt: new Date() } },
    );
    await recordAudit({
      actorId: actor.userId,
      action: 'auth.device_unlocked',
      targetType: 'device',
      targetId: device._id,
      ip: meta.ip,
    });
  }

  async list(actor: Actor): Promise<DeviceDTO[]> {
    const [devices, session] = await Promise.all([
      UserDevice.find({ userId: actor.userId, revokedAt: null })
        .sort({ createdAt: -1 })
        .limit(DEVICE_UNLOCK.maxDevices),
      Session.findById(actor.sessionId).select('deviceId'),
    ]);
    const current = session?.deviceId ? String(session.deviceId) : null;
    return devices.map((d) => toDTO(d, current));
  }

  /** Rename, change the PIN, or turn Face ID / fingerprint on or off. Changing how it unlocks needs the PIN or password. */
  async update(
    actor: Actor,
    id: Types.ObjectId,
    input: UpdateDeviceInput,
    meta: RequestMeta,
  ): Promise<DeviceDTO> {
    const device = await this.mine(actor, id);
    const unlockChange = input.newPin !== undefined || typeof input.biometricSecret === 'string';
    if (unlockChange) await this.confirm(actor, device, input, meta);
    const set: Record<string, unknown> = {};
    if (input.name !== undefined) set['name'] = input.name;
    if (input.newPin !== undefined) set['pinHash'] = await hashPassword(input.newPin);
    if (input.biometricSecret !== undefined) {
      if (
        input.biometricSecret !== null &&
        sameHash(device.pinSecretHash, sha256Hex(input.biometricSecret))
      )
        throw new HttpError(400, 'VALIDATION_ERROR', 'Use a different key for Face ID', [
          { path: 'biometricSecret', message: 'Use a different key for Face ID' },
        ]);
      set['biometricSecretHash'] = input.biometricSecret ? sha256Hex(input.biometricSecret) : null;
    }
    const updated = await UserDevice.findOneAndUpdate(
      { _id: device._id, revokedAt: null },
      { $set: set },
      { returnDocument: 'after' },
    );
    if (!updated) throw notFound('Device not found');
    await recordAudit({
      actorId: actor.userId,
      action: 'auth.device_updated',
      targetType: 'device',
      targetId: device._id,
      ip: meta.ip,
      metadata: {
        name: input.name !== undefined,
        pin: input.newPin !== undefined,
        ...(input.biometricSecret !== undefined
          ? { biometric: input.biometricSecret !== null }
          : {}),
      },
    });
    const session = await Session.findById(actor.sessionId).select('deviceId');
    return toDTO(updated, session?.deviceId ? String(session.deviceId) : null);
  }

  /** Remove a device: quick unlock stops working there, and any other session running on it ends. */
  async remove(actor: Actor, id: Types.ObjectId, meta: RequestMeta): Promise<void> {
    const device = await this.mine(actor, id);
    await UserDevice.updateOne(
      { _id: device._id, revokedAt: null },
      { $set: { revokedAt: new Date(), revokedReason: 'removed_by_user' } },
    );
    // The phone's other sessions end; the one asking stays (turning quick unlock off on this very phone).
    const sessions = await Session.find({
      userId: actor.userId,
      deviceId: device._id,
      revokedAt: null,
      _id: { $ne: actor.sessionId },
    }).select('_id');
    for (const s of sessions) await revokeSession(s._id, 'device_removed');
    await recordAudit({
      actorId: actor.userId,
      action: 'auth.device_revoked',
      targetType: 'device',
      targetId: device._id,
      ip: meta.ip,
      metadata: { reason: 'removed_by_user' },
    });
  }

  /** Ownership: a device is only ever found together with its owner (anyone else gets 404). */
  private async mine(actor: Actor, id: Types.ObjectId): Promise<UserDeviceDoc> {
    const device = await UserDevice.findOne({ _id: id, userId: actor.userId, revokedAt: null });
    if (!device) throw notFound('Device not found');
    return device;
  }

  private async confirm(
    actor: Actor,
    device: UserDeviceDoc,
    input: UpdateDeviceInput,
    meta: RequestMeta,
  ): Promise<void> {
    if (input.currentPin !== undefined) {
      if (await verifyPassword(input.currentPin, device.pinHash)) return;
      // A wrong current PIN counts like a wrong PIN at sign-in.
      throw await this.wrongPin(device, meta);
    }
    if (input.password !== undefined) {
      const user = await User.findById(actor.userId).select('passwordHash');
      if (user && (await verifyPassword(input.password, user.passwordHash))) return;
      throw unauthorized('The password is incorrect', 'INVALID_CREDENTIALS');
    }
    throw forbidden('Enter your current PIN or your password', 'RECENT_SIGN_IN_REQUIRED');
  }
}
