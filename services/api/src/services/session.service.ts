import type { Types } from 'mongoose';
import type { SessionInfo } from '@farmplus/shared-types';
import { DEVICE_UNLOCK } from '@farmplus/shared-types';
import { RefreshToken, Session, UserDevice, type SessionAttrs } from '../models';

export async function revokeSession(
  sessionId: Types.ObjectId | string,
  reason: string,
): Promise<void> {
  await Session.updateOne(
    { _id: sessionId, revokedAt: null },
    { $set: { revokedAt: new Date(), revokedReason: reason } },
  );
  await RefreshToken.deleteMany({ sessionId });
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

/**
 * A real sign-in (password, Google/Facebook, MFA, or a passkey with user verification) at most a few minutes ago.
 * A tab hand-off or a device quick unlock does not count. Used before adding a sign-in method (device, passkey).
 */
export function isRecentSignIn(
  session: Pick<SessionAttrs, 'via' | 'createdAt'>,
  now = Date.now(),
): boolean {
  return (
    (session.via === 'login' || session.via === 'passkey') &&
    session.createdAt.getTime() > now - DEVICE_UNLOCK.recentSignInMinutes * 60_000
  );
}
