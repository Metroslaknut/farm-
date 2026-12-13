/**
 * Operator tool to set a new password for an existing admin account (there is no API path for this on purpose).
 *   ADMIN_NEW_PASSWORD='…' pnpm --filter @farmplus/api admin:reset-password -- --email admin@example.com
 * The password is read from the environment (not argv) so it stays out of shell history/process lists.
 * Same side effects as a password reset: lockout cleared, every session and quick unlock revoked, audited.
 * MFA is left as it is.
 */
import { loadApiEnv } from '@farmplus/config/server';
import { passwordSchema } from '@farmplus/validation';
import { connectDb, disconnectDb } from '../db/connect';
import { hashPassword } from '../lib/password';
import { Role, User, UserRole } from '../models';
import { recordAudit } from '../services/audit.service';
import { revokeAllSessions } from '../services/session.service';

const ADMIN_ROLES = ['super_admin', 'admin'];

function arg(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? undefined : process.argv[index + 1];
}

async function main(): Promise<void> {
  const env = loadApiEnv();
  const email = arg('email')?.trim().toLowerCase();
  const password = process.env['ADMIN_NEW_PASSWORD'];
  if (!email || !email.includes('@')) throw new Error('--email is required');
  if (!password) throw new Error('ADMIN_NEW_PASSWORD is required');
  const policy = passwordSchema.safeParse(password);
  if (!policy.success)
    throw new Error(`ADMIN_NEW_PASSWORD: ${policy.error.issues[0]?.message ?? 'invalid'}`);

  await connectDb(env.MONGODB_URI, { syncIndexes: false });
  const user = await User.findOne({ email });
  if (!user) throw new Error(`No user with e-mail ${email}`);
  const roles = await Role.find({ key: { $in: ADMIN_ROLES } }).select('_id');
  const isAdmin = await UserRole.exists({
    userId: user._id,
    roleId: { $in: roles.map((r) => r._id) },
  });
  if (!isAdmin) throw new Error(`${email} is not an admin; use the normal password reset instead`);

  await User.updateOne(
    { _id: user._id },
    {
      $set: {
        passwordHash: await hashPassword(password),
        passwordChangedAt: new Date(),
        failedLoginCount: 0,
        lockedUntil: null,
      },
    },
  );
  await revokeAllSessions(user._id, 'password_reset_operator');
  await recordAudit({
    action: 'admin.operator_password_reset',
    targetType: 'user',
    targetId: user._id,
    metadata: { email },
  });
  console.log(`Password updated for ${email} (${String(user._id)}); all sessions were signed out.`);
  await disconnectDb();
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
