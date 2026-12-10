import { Schema, model, type HydratedDocument, type Types } from 'mongoose';
import type { DevicePlatform } from '@farmplus/shared-types';

/**
 * A phone registered for quick unlock (6-digit PIN, or the phone's own Face ID / fingerprint). Nothing readable is
 * kept: the device keys are stored as SHA-256 hashes, the PIN as an scrypt hash, and no biometric data ever reaches
 * the server (the phone only releases its key after its own check). See docs/architecture/auth.md.
 */
export interface UserDeviceAttrs {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  name: string;
  platform: DevicePlatform;
  /** SHA-256 of the key the app sends together with the PIN. */
  pinSecretHash: string;
  /** scrypt hash of the 6-digit PIN. */
  pinHash: string;
  /** SHA-256 of the separate key the app keeps behind Face ID / fingerprint; null when that is off. */
  biometricSecretHash: string | null;
  /** Wrong PINs in a row (reset by a lock and by a success). */
  failedAttempts: number;
  /** Wrong PINs since the last success; reaching the limit switches quick unlock off for the device. */
  totalFailures: number;
  lockedUntil: Date | null;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
  revokedReason?: string;
  createdAt: Date;
}
export type UserDeviceDoc = HydratedDocument<UserDeviceAttrs>;

const userDeviceSchema = new Schema<UserDeviceAttrs>(
  {
    userId: { type: Schema.Types.ObjectId, required: true },
    name: { type: String, required: true, maxlength: 60 },
    platform: { type: String, enum: ['ios', 'android'], required: true },
    pinSecretHash: { type: String, required: true },
    pinHash: { type: String, required: true },
    biometricSecretHash: { type: String, default: null },
    failedAttempts: { type: Number, default: 0 },
    totalFailures: { type: Number, default: 0 },
    lockedUntil: { type: Date, default: null },
    lastUsedAt: { type: Date, default: null },
    revokedAt: { type: Date, default: null },
    revokedReason: { type: String, maxlength: 60 },
    createdAt: { type: Date, default: Date.now },
  },
  { collection: 'user_devices' },
);
// "My devices", the per-account limit and revoking all of a user's devices.
userDeviceSchema.index({ userId: 1, revokedAt: 1 });

export const UserDevice = model<UserDeviceAttrs>('UserDevice', userDeviceSchema);
