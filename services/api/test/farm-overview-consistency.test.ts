import { Types } from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Animal, Setting, WeightRecord } from '../src/models';
import {
  createFarmer,
  daysAgo,
  makeFarm,
  mkAnimal,
  startHarness,
  typeIdOf,
  type Session,
  type TestHarness,
} from './helpers';

/**
 * The "My farm" overview reads one farm through four endpoints/sections (summary, dashboard animals, dashboard growth,
 * tips). They must agree on which animals are ON the farm: not archived, active or for sale. Regression: a sold
 * animal showed up as the best grower while the same page said the farm had no animals.
 */
let h: TestHarness;
beforeAll(async () => {
  h = await startHarness();
  await Setting.updateOne(
    { key: 'analytics.cacheSeconds' },
    { $set: { value: 0 } },
    { upsert: true },
  );
});
afterAll(async () => {
  await h.stop();
});

const thaiDay = (n: number) => new Date(`${daysAgo(n)}T00:00:00+07:00`);
const get = async (who: Session, path: string) => {
  const res = await request(h.app).get(`/api/v1${path}`).set(who.auth);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body;
};
const overview = async (who: Session, farmId: string) => {
  const [summary, dashboard, tips] = await Promise.all([
    get(who, `/farms/${farmId}/summary`),
    get(who, `/farms/${farmId}/dashboard?from=${daysAgo(60)}&to=${daysAgo(0)}`),
    get(who, `/assistant/suggestions?farmId=${farmId}`),
  ]);
  return {
    onFarm: summary.totals.onFarm as number,
    animals: dashboard.sections.animals.metrics,
    growth: dashboard.sections.growth.metrics,
    growers: dashboard.sections.growth.tables.gainByAnimal.rows as unknown[][],
    rules: (tips.tips as { rule: string }[]).map((t) => t.rule),
  };
};

async function farmWithWeighedAnimal(code: string) {
  const owner = await createFarmer(h.app);
  const farmId = await makeFarm(h.app, owner);
  const type = await typeIdOf(h.app, owner, 'chicken');
  const animal = await mkAnimal(h.app, owner, farmId, {
    animalCode: code,
    animalTypeId: type,
    sex: 'female',
    birthDate: daysAgo(90),
  });
  // 1.62 → 1.91 kg over 8 days = 0.29 kg / 8 d = 36.25 g/day, shown as 36.
  const base = {
    farmId: new Types.ObjectId(farmId),
    animalId: new Types.ObjectId(animal.id),
    createdBy: owner.id,
    method: 'scale',
  };
  await WeightRecord.create([
    { ...base, weighedOn: thaiDay(20), weightKg: 1.62 },
    { ...base, weighedOn: thaiDay(12), weightKg: 1.91 },
  ] as never);
  return { owner, farmId, animalId: animal.id };
}

describe('farm overview: every widget uses the same "on the farm" animals', () => {
  it('an animal on the farm: counted everywhere; its daily gain and the dates it is based on', async () => {
    const { owner, farmId } = await farmWithWeighedAnimal('A-00001');
    const o = await overview(owner, farmId);
    expect(o.onFarm).toBe(1);
    expect(o.animals.animalsOnFarm).toBe(1);
    expect(o.growth).toMatchObject({ weighingsInRange: 2, animalsWithGainEstimate: 1 });
    // (1.91 − 1.62) kg ÷ 8 days × 1000 = 36.25 g/day; the mean is rounded to 0.1 (floating point: 36.2).
    expect(o.growth.averageDailyGainG).toBeCloseTo(36.25, 0);
    expect(o.growers).toEqual([['A-00001', 1.62, 1.91, 8, 36, daysAgo(20), daysAgo(12)]]);
    expect(o.rules).not.toContain('first-animal');
    expect(o.rules).not.toContain('no-animals-on-farm');
  });

  it.each(['sold', 'deceased', 'transferred', 'lost'] as const)(
    'its only animal %s: no grower, no gain; weighings still counted; "none on the farm now", not "add your first"',
    async (status) => {
      const { owner, farmId, animalId } = await farmWithWeighedAnimal('A-00001');
      await Animal.updateOne({ _id: animalId }, { $set: { currentStatus: status } });
      const o = await overview(owner, farmId);
      expect(o.onFarm).toBe(0);
      expect(o.animals).toEqual({ animalsOnFarm: 0, totalRecorded: 1 });
      expect(o.growers).toEqual([]);
      expect(o.growth).toMatchObject({
        weighingsInRange: 2, // work done before the sale is still work done
        animalsWeighed: 1,
        animalsWithGainEstimate: 0,
        averageDailyGainG: null,
      });
      expect(o.rules).toContain('no-animals-on-farm');
      expect(o.rules).not.toContain('first-animal');
    },
  );

  it('its only animal archived: same — and the farm still "had" an animal', async () => {
    const { owner, farmId, animalId } = await farmWithWeighedAnimal('A-00001');
    await Animal.updateOne({ _id: animalId }, { $set: { archivedAt: new Date() } });
    const o = await overview(owner, farmId);
    expect(o.onFarm).toBe(0);
    expect(o.animals).toEqual({ animalsOnFarm: 0, totalRecorded: 0 });
    expect(o.growers).toEqual([]);
    expect(o.rules).toContain('no-animals-on-farm');
    expect(o.rules).not.toContain('first-animal');
  });

  it('a farm that never had an animal: "add your first animal"', async () => {
    const owner = await createFarmer(h.app);
    const farmId = await makeFarm(h.app, owner);
    const o = await overview(owner, farmId);
    expect(o.onFarm).toBe(0);
    expect(o.rules).toContain('first-animal');
    expect(o.rules).not.toContain('no-animals-on-farm');
  });
});
