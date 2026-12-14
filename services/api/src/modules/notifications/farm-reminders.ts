import { effectiveFarmPermissions, type FarmPermission } from '@farmplus/shared-types';
import { BreedingRecord, Farm, FarmMember, HealthRecord } from '../../models';
import { notify } from './service';

const DAY_MS = 24 * 60 * 60 * 1000;
const REMINDER_DAYS = 7;

const dateKey = (date: Date): string => date.toISOString().slice(0, 10);

async function recipientsWithPermission(
  farmId: string,
  permission: FarmPermission,
): Promise<string[]> {
  const farm = await Farm.findById(farmId).select('status');
  if (!farm || farm.status !== 'active') return [];
  const members = await FarmMember.find({ farmId }).select('userId role permissions');
  return members
    .filter((member) =>
      effectiveFarmPermissions(member.role, member.permissions).includes(permission),
    )
    .map((member) => String(member.userId));
}

/**
 * Delivers each due-date reminder once per record and due date. Re-running after a restart is safe because the
 * notification event key is unique per recipient; the seven-day window also catches up after short outages.
 */
export async function runFarmDueReminders(now = new Date()): Promise<void> {
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const through = new Date(today.getTime() + (REMINDER_DAYS + 1) * DAY_MS - 1);
  const recipients = new Map<string, Promise<string[]>>();
  const forFarm = (farmId: string, permission: FarmPermission): Promise<string[]> => {
    const key = `${farmId}:${permission}`;
    let result = recipients.get(key);
    if (!result) {
      result = recipientsWithPermission(farmId, permission);
      recipients.set(key, result);
    }
    return result;
  };

  const healthRecords = HealthRecord.find({
    voided: false,
    type: { $in: ['vaccination', 'checkup'] },
    nextDueOn: { $gte: today, $lte: through },
  })
    .sort({ nextDueOn: 1, _id: 1 })
    .cursor();
  for await (const record of healthRecords) {
    const farmId = String(record.farmId);
    await notify({
      to: await forFarm(farmId, 'records.read'),
      type: 'farm.health_due',
      params: { link: `/farms/${farmId}/health?recordId=${record._id}` },
      eventKey: `farm-health-due:${record._id}:${dateKey(record.nextDueOn!)}`,
    });
  }

  const breedingRecords = BreedingRecord.find({
    voided: false,
    status: { $in: ['bred', 'pregnant'] },
    expectedDeliveryDate: { $gte: today, $lte: through },
  })
    .sort({ expectedDeliveryDate: 1, _id: 1 })
    .cursor();
  for await (const record of breedingRecords) {
    const farmId = String(record.farmId);
    await notify({
      to: await forFarm(farmId, 'breeding.read'),
      type: 'farm.breeding_due',
      params: { link: `/farms/${farmId}/breeding/${record._id}` },
      eventKey: `farm-breeding-due:${record._id}:${dateKey(record.expectedDeliveryDate!)}`,
    });
  }
}
