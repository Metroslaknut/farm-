import { Types } from 'mongoose';
import type { AdminAnnouncementInput } from '@farmplus/validation';
import type { Actor } from '../../context';
import { AdminAnnouncement, User } from '../../models';
import { recordAudit } from '../../services/audit.service';
import { notify } from './service';

const RECIPIENT_BATCH = 100;
const MAX_BATCHES_PER_RUN = 20;

export async function createAdminAnnouncement(
  actor: Actor,
  input: AdminAnnouncementInput,
): Promise<{ id: string; status: 'pending' }> {
  const announcement = await AdminAnnouncement.create({
    title: input.title,
    body: input.body,
    link: input.link ?? null,
    createdBy: new Types.ObjectId(actor.userId),
  });
  await recordAudit({
    actorId: actor.userId,
    action: 'announcement.created',
    targetType: 'admin_announcement',
    targetId: announcement._id,
    metadata: { title: announcement.title, reason: input.reason },
    ip: actor.ip,
  });
  return { id: String(announcement._id), status: 'pending' };
}

/**
 * Fans out announcements in resumable chunks. Per-recipient event keys make retries and overlapping API instances
 * safe; the persisted cursor bounds work per invocation and lets the housekeeping job continue after restarts.
 */
export async function runPendingAdminAnnouncements(): Promise<void> {
  const announcements = await AdminAnnouncement.find({ status: { $in: ['pending', 'sending'] } })
    .sort({ createdAt: 1, _id: 1 })
    .limit(10);

  for (const announcement of announcements) {
    for (let batchNumber = 0; batchNumber < MAX_BATCHES_PER_RUN; batchNumber += 1) {
      const users = await User.find({
        status: 'active',
        ...(announcement.cursor ? { _id: { $gt: announcement.cursor } } : {}),
      })
        .sort({ _id: 1 })
        .limit(RECIPIENT_BATCH)
        .select('_id');

      if (!users.length) {
        await AdminAnnouncement.updateOne(
          { _id: announcement._id, status: { $in: ['pending', 'sending'] } },
          { $set: { status: 'sent', sentAt: new Date() } },
        );
        break;
      }

      await notify({
        to: users.map((user) => String(user._id)),
        type: 'moderation.system_announcement',
        params: {
          title: announcement.title,
          body: announcement.body,
          link: announcement.link ?? undefined,
        },
        eventKey: `admin-announcement:${announcement._id}`,
      });

      const cursor = users[users.length - 1]!._id;
      announcement.cursor = cursor;
      announcement.status = 'sending';
      await AdminAnnouncement.updateOne(
        { _id: announcement._id, status: { $in: ['pending', 'sending'] } },
        { $set: { status: 'sending', cursor } },
      );

      if (users.length < RECIPIENT_BATCH) {
        await AdminAnnouncement.updateOne(
          { _id: announcement._id, status: { $in: ['pending', 'sending'] } },
          { $set: { status: 'sent', sentAt: new Date() } },
        );
        break;
      }
    }
  }
}
