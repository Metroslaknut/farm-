import { Schema, model, type Types } from 'mongoose';

export type SessionOrigin = 'login' | 'handoff' | 'device' | 'passkey';

export interface SessionAttrs {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  mfaVerified: boolean;
  /** How it started: a real sign-in, a tab hand-off or a device quick unlock (old sessions: unset). */
  via?: SessionOrigin;
  /** The quick-unlock device this session runs on, when known (removing the device ends it). */
  deviceId?: Types.ObjectId | null;
  userAgent?: string;
  ip?: string;
  createdAt: Date;
  lastUsedAt: Date;
  /**
   * When the session currently ends. Each refresh slides it forward (REFRESH_TOKEN_TTL_DAYS), capped at
   * `absoluteExpiresAt`; the document is removed by the TTL index afterwards.
   */
  expiresAt: Date;
  /**
   * Hard end of the session (SESSION_MAX_AGE_DAYS after sign-in), which refreshing never extends. Sessions created
   * before this field existed fall back to `createdAt` + SESSION_MAX_AGE_DAYS.
   */
  absoluteExpiresAt?: Date;
  /**
   * For a tab hand-off: the signed-in session it was created from (always the root, never another hand-off). Revoking
   * or signing out of that session revokes its hand-offs too.
   */
  parentSessionId?: Types.ObjectId | null;
  revokedAt?: Date | null;
  revokedReason?: string;
}
const sessionSchema = new Schema<SessionAttrs>(
  {
    userId: { type: Schema.Types.ObjectId, required: true, index: true },
    mfaVerified: { type: Boolean, default: false },
    via: { type: String, enum: ['login', 'handoff', 'device', 'passkey'] },
    deviceId: { type: Schema.Types.ObjectId, default: null },
    userAgent: { type: String, maxlength: 300 },
    ip: { type: String },
    createdAt: { type: Date, default: Date.now },
    lastUsedAt: { type: Date, default: Date.now },
    expiresAt: { type: Date, required: true, index: { expireAfterSeconds: 0 } },
    absoluteExpiresAt: { type: Date },
    parentSessionId: { type: Schema.Types.ObjectId, default: null },
    revokedAt: { type: Date, default: null },
    revokedReason: { type: String },
  },
  { collection: 'sessions' },
);
// Hand-offs of a session (cascade on revoke, cap per parent). Sparse: ordinary sessions have no parent.
sessionSchema.index(
  { parentSessionId: 1 },
  { partialFilterExpression: { parentSessionId: { $type: 'objectId' } } },
);
export const Session = model<SessionAttrs>('Session', sessionSchema);

export interface RefreshTokenAttrs {
  _id: Types.ObjectId;
  sessionId: Types.ObjectId;
  userId: Types.ObjectId;
  /** SHA-256 of the opaque token. The token itself is never stored. */
  tokenHash: string;
  expiresAt: Date;
  /** Set when exchanged for a new token; presenting it again signals theft. */
  rotatedAt?: Date | null;
  /**
   * Set when the token was presented once more within the concurrent-refresh grace window (two tabs or two requests
   * refreshing at the same moment). Only one such extra exchange is allowed; anything else is treated as theft.
   */
  graceUsedAt?: Date | null;
  createdAt: Date;
}
const refreshTokenSchema = new Schema<RefreshTokenAttrs>(
  {
    sessionId: { type: Schema.Types.ObjectId, required: true, index: true },
    userId: { type: Schema.Types.ObjectId, required: true, index: true },
    tokenHash: { type: String, required: true, unique: true },
    expiresAt: { type: Date, required: true, index: { expireAfterSeconds: 0 } },
    rotatedAt: { type: Date, default: null },
    graceUsedAt: { type: Date, default: null },
    createdAt: { type: Date, default: Date.now },
  },
  { collection: 'refresh_tokens' },
);
export const RefreshToken = model<RefreshTokenAttrs>('RefreshToken', refreshTokenSchema);
