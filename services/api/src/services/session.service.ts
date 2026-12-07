import type { Types } from 'mongoose';
import type { SessionInfo } from '@farmplus/shared-types';
import { RefreshToken, Session, UserDevice } from '../models';

/** Ends a session and every tab hand-off created from it. */
export async function revokeSession(
  sessionId: Types.ObjectId | string,
  reason: string,
): Promise<void> {
  const now = new Date();
  await Session.updateOne(
    { _id: sessionId, revokedAt: null },
    { $set: { revokedAt: now, revokedReason: reason } },
  );
  await RefreshToken.deleteMany({ sessionId });
  const children = await Session.find({ parentSessionId: sessionId, revokedAt: null }).select(
    '_id',
  );
  if (children.length === 0) return;
  const ids = children.map((c) => c._id);
  await Session.updateMany(
    { _id: { $in: ids }, revokedAt: null },
    { $set: { revokedAt: now, revokedReason: `parent_${reason}` } },
  );
  await RefreshToken.deleteMany({ sessionId: { $in: ids } });
}

export async function revokeAllSessions(
  userId: Types.ObjectId | string,
  reason: string,
  exceptSessionId?: Types.ObjectId | string,
): Promise<void> {
  // Whatever ends every session also ends quick unlock on every device (password change or reset, sign out
  // everywhere, suspension, MFA switched off, admin role changes): the user signs in again and sets it up anew.
  await UserDevice.updateMany(
    { userId, revokedAt: null },
    { $set: { revokedAt: new Date(), revokedReason: reason.slice(0, 60) } },
  );
  const filter = {
    userId,
    revokedAt: null,
    ...(exceptSessionId ? { _id: { $ne: exceptSessionId } } : {}),
  };
  const sessions = await Session.find(filter).select('_id');
  if (sessions.length === 0) return;
  const ids = sessions.map((s) => s._id);
  await Session.updateMany(
    { _id: { $in: ids } },
    { $set: { revokedAt: new Date(), revokedReason: reason } },
  );
  await RefreshToken.deleteMany({ sessionId: { $in: ids } });
}

export async function listSessions(
  userId: Types.ObjectId,
  currentSessionId: string,
): Promise<SessionInfo[]> {
  const sessions = await Session.find({
    userId,
    revokedAt: null,
    expiresAt: { $gt: new Date() },
  }).sort({
    lastUsedAt: -1,
  });
  return sessions.map((s) => ({
    id: String(s._id),
    current: String(s._id) === currentSessionId,
    mfaVerified: s.mfaVerified,
    ...(s.userAgent ? { userAgent: s.userAgent } : {}),
    ...(s.ip ? { ip: s.ip } : {}),
    createdAt: s.createdAt.toISOString(),
    lastUsedAt: s.lastUsedAt.toISOString(),
  }));
}
