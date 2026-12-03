import type { Actor } from '../context';
import { forbidden } from '../lib/errors';
import { verifyAgainstDummy, verifyPassword } from '../lib/password';
import { User } from '../models';
import { recordAudit } from './audit.service';

/**
 * Password step-up for actions that move money or change where it goes (withdrawals, the payout account): a stolen
 * access token or an unattended signed-in tab is not enough, the person must type their current password again — the
 * same check as `/auth/password/change`.
 *
 * Answers 403, not 401: the session itself is fine, so clients must not treat it as an expired token (refresh and
 * retry). Accounts created through Google/Facebook have no password of their own; they set one with "forgot password".
 */
export async function requirePasswordStepUp(
  actor: Actor,
  currentPassword: string | undefined,
): Promise<void> {
  if (!currentPassword)
    throw forbidden('Enter your current password to confirm', 'RECENT_SIGN_IN_REQUIRED');
  const user = await User.findById(actor.userId).select('passwordHash');
  let ok = false;
  if (user) ok = await verifyPassword(currentPassword, user.passwordHash);
  else await verifyAgainstDummy(currentPassword);
  if (ok) return;
  await recordAudit({
    actorId: actor.userId,
    action: 'auth.step_up_failed',
    targetType: 'user',
    targetId: actor.userId,
    ip: actor.ip,
  });
  throw forbidden('Current password is incorrect', 'INVALID_CREDENTIALS');
}
