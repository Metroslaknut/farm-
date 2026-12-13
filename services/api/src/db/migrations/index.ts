import type mongoose from 'mongoose';
import { fightingCockCatalogue } from '../../modules/animal-types/fighting-cock-catalogue';

type Db = mongoose.mongo.Db;

/**
 * Data migrations: changes to existing DOCUMENTS or to indexes that cannot be expressed by "create what is missing"
 * (e.g. replacing a unique index with a different one). Rules — see docs/ops/migrations.md:
 *  - **Forward only and idempotent**: running `up` twice must be harmless (check before you change).
 *  - **Expand → migrate → contract**: a release must work both before and after its migration runs, so the previous
 *    release can still serve traffic if you roll the application back. Destructive "contract" steps ship one release later.
 *  - **Never edit an applied migration** (its checksum is recorded; a mismatch blocks the run). Add a new one.
 *  - Large collections: process in batches, never load everything into memory.
 *  - Each migration needs an approved plan before it is applied to production (dry-run output is attached to it).
 */
export interface MigrationContext {
  db: Db;
  log: (message: string) => void;
}
export interface Migration {
  /** `NNNN-short-name`; applied in lexical order. */
  id: string;
  description: string;
  up(context: MigrationContext): Promise<void>;
}

export const MIGRATIONS: Migration[] = [
  {
    id: '0001-baseline',
    description: 'Marks the schema as managed by migrations. Changes nothing.',
    async up({ log }) {
      log('baseline recorded; no data change');
    },
  },
  {
    id: '0002-fighting-cock-catalogue',
    description:
      'Adds the fighting-cock rearing type, 5 breed groups and 39 breeds to the chicken animal type (only entries that ' +
      'are missing; nothing existing is renamed, deactivated or removed), files an already-existing breed with the same ' +
      'key under its catalogue group where it has none, and marks chicken/duck as egg-laying where unset.',
    async up({ db, log }) {
      // Untyped on purpose: the migration must not depend on today's model types.
      const types = db.collection<Record<string, unknown>>('animal_types');
      const catalogue = fightingCockCatalogue();
      const chicken = await types.findOne({ key: 'chicken' });
      if (!chicken) {
        // Very old or hand-built databases: create the type with the catalogue (never touches other types).
        await types.insertOne({
          key: 'chicken',
          name: 'Chicken',
          nameTh: 'ไก่',
          status: 'active',
          reproduction: 'egg',
          isSeeded: true,
          gestationDays: null,
          minBreedingAgeDays: null,
          maxWeightKg: null,
          ...catalogue,
          createdAt: new Date(),
          updatedAt: new Date(),
        });
        log('chicken type created with the fighting-cock catalogue');
      } else {
        const has = (list: unknown, key: string) =>
          Array.isArray(list) && list.some((x: { key?: string }) => x?.key === key);
        const rearing = catalogue.rearingTypes.filter((r) => !has(chicken['rearingTypes'], r.key));
        const groups = catalogue.breedGroups.filter((x) => !has(chicken['breedGroups'], x.key));
        const breeds = catalogue.breeds.filter((x) => !has(chicken['breeds'], x.key));
        if (rearing.length + groups.length + breeds.length > 0) {
          const push: Record<string, { $each: unknown[] }> = {
            rearingTypes: { $each: rearing },
            breedGroups: { $each: groups },
            breeds: { $each: breeds },
          };
          await types.updateOne({ _id: chicken._id }, {
            $push: push,
            $set: { updatedAt: new Date() },
          } as unknown as mongoose.mongo.UpdateFilter<Record<string, unknown>>);
        }
        log(
          `chicken: added ${rearing.length} rearing type(s), ${groups.length} group(s), ${breeds.length} breed(s)`,
        );
        // A breed that already existed under a catalogue key (e.g. added by hand) gets the catalogue's group and
        // composition only where those fields are unset; its name, Thai name and active flag are left as they are.
        let filed = 0;
        for (const b of catalogue.breeds) {
          if (!has(chicken['breeds'], b.key)) continue;
          const set: Record<string, unknown> = { 'breeds.$[b].groupKey': b.groupKey };
          const res = await types.updateOne(
            { _id: chicken._id },
            { $set: set },
            { arrayFilters: [{ 'b.key': b.key, 'b.groupKey': { $in: [null] } }] },
          );
          if (b.composition) {
            await types.updateOne(
              { _id: chicken._id },
              { $set: { 'breeds.$[b].composition': b.composition } },
              { arrayFilters: [{ 'b.key': b.key, 'b.composition': { $in: [null] } }] },
            );
          }
          filed += res.modifiedCount;
        }
        log(`chicken: filed ${filed} existing breed(s) under their catalogue group`);
      }
      const egg = await types.updateMany(
        { key: { $in: ['chicken', 'duck'] }, reproduction: { $exists: false } },
        { $set: { reproduction: 'egg' } },
      );
      log(`reproduction=egg set on ${egg.modifiedCount} type(s) that had none`);
    },
  },
  {
    id: '0003-product-category-name-th',
    description:
      'Fills the new optional product_categories.nameTh for the 5 built-in categories (seed keys), only where it is ' +
      'empty and the English name is still the seeded one. Categories an administrator created or renamed are untouched.',
    async up({ db, log }) {
      let filled = 0;
      for (const c of CATEGORY_NAMES_TH_0003) {
        const res = await db.collection('product_categories').updateOne(
          {
            key: c.key,
            name: c.name,
            $or: [{ nameTh: { $exists: false } }, { nameTh: null }, { nameTh: '' }],
          },
          { $set: { nameTh: c.nameTh } },
        );
        filled += res.modifiedCount;
      }
      log(`nameTh set on ${filled} built-in categor${filled === 1 ? 'y' : 'ies'}`);
    },
  },
  {
    id: '0004-community-post-publication-state',
    description:
      'Adds explicit standard post kind and published publication state to legacy posts; additive, idempotent and backward compatible.',
    async up({ db, log }) {
      const posts = db.collection('posts');
      let updated = 0;
      while (true) {
        const batch = await posts
          .find(
            { $or: [{ kind: { $exists: false } }, { publicationState: { $exists: false } }] },
            { projection: { _id: 1 }, sort: { _id: 1 }, limit: 500 },
          )
          .toArray();
        if (!batch.length) break;
        const result = await posts.bulkWrite(
          batch.map(({ _id }) => ({
            updateOne: {
              filter: { _id },
              update: [
                {
                  $set: {
                    kind: { $ifNull: ['$kind', 'standard'] },
                    publicationState: { $ifNull: ['$publicationState', 'published'] },
                  },
                },
              ],
            },
          })),
          { ordered: false },
        );
        updated += result.modifiedCount;
      }
      log(`updated ${updated} legacy post(s)`);
    },
  },
  {
    id: '0005-poll-one-ballot-per-user',
    description:
      'Backfills legacy single-option poll votes and adds a unique per-user ballot index without deleting vote records.',
    async up({ db, log }) {
      const votes = db.collection('poll_votes');
      const legacy = await votes.updateMany(
        { optionIds: { $exists: false }, optionId: { $type: 'string' } },
        [{ $set: { optionIds: ['$optionId'] } }],
      );
      log(`backfilled ${legacy.modifiedCount} legacy poll vote(s)`);
      const duplicates = await votes
        .aggregate([
          {
            $group: {
              _id: { postId: '$postId', userId: '$userId' },
              count: { $sum: 1 },
            },
          },
          { $match: { count: { $gt: 1 } } },
          { $limit: 1 },
        ])
        .toArray();
      if (duplicates.length)
        throw new Error(
          `poll_votes contains multiple ballots for one user/post; review before adding poll_ballot_once: ${JSON.stringify(duplicates[0]?._id)}`,
        );
      await votes.createIndex({ postId: 1, userId: 1 }, { unique: true, name: 'poll_ballot_once' });
      log('created unique poll_ballot_once index');
    },
  },
  {
    id: '0006-post-feed-indexes',
    description:
      'Expand: adds the community feed indexes post_feed_recent and post_feed_engagement (equality, sort, then range). Drops nothing; the superseded status_1_visibility_1_createdAt_-1_engagement_-1__id_-1 index is removed by a later contract migration.',
    async up({ db, log }) {
      const posts = db.collection('posts');
      const existing = new Set((await posts.indexes()).map((index) => index.name));
      const wanted = [
        {
          name: 'post_feed_recent',
          key: {
            status: 1,
            publicationState: 1,
            groupId: 1,
            createdAt: -1,
            _id: -1,
            visibility: 1,
          },
        },
        {
          name: 'post_feed_engagement',
          key: {
            status: 1,
            publicationState: 1,
            groupId: 1,
            engagement: -1,
            _id: -1,
            createdAt: -1,
            visibility: 1,
          },
        },
      ] as const;
      for (const index of wanted) {
        if (existing.has(index.name)) {
          log(`${index.name} already exists`);
          continue;
        }
        await posts.createIndex(index.key, { name: index.name });
        log(`created ${index.name}`);
      }
    },
  },
  {
    id: '0007-live-session-one-active-per-host',
    description:
      'Replaces an older live_sessions hostId_1 index (plain, or unique over fewer states without "scheduled") with the declared unique partial one: one session that is not over per host. Refuses if a host already has two such sessions; drops nothing else.',
    async up({ db, log }) {
      const sessions = db.collection('live_sessions');
      const filter = { state: { $in: LIVE_ACTIVE_STATES_0007 } };
      const current = (await sessions.indexes()).find((index) => index.name === 'hostId_1');
      if (
        current?.unique === true &&
        JSON.stringify(current.partialFilterExpression) === JSON.stringify(filter)
      ) {
        log('hostId_1 is already unique per active session');
        return;
      }
      const duplicates = await sessions
        .aggregate([
          { $match: filter },
          { $group: { _id: '$hostId', count: { $sum: 1 } } },
          { $match: { count: { $gt: 1 } } },
          { $limit: 1 },
        ])
        .toArray();
      if (duplicates.length)
        throw new Error(
          `live_sessions has a host with more than one session that is not over; end one before adding the index: ${JSON.stringify(duplicates[0]?._id)}`,
        );
      if (current) {
        await sessions.dropIndex('hostId_1');
        log('dropped the old hostId_1 index');
      }
      await sessions.createIndex(
        { hostId: 1 },
        { name: 'hostId_1', unique: true, partialFilterExpression: filter },
      );
      log('created unique partial hostId_1');
    },
  },
  {
    id: '0008-notification-retention-90-days',
    description: 'Shortens notification TTL retention from 180 days to 90 days.',
    async up({ db, log }) {
      const notifications = db.collection('notifications');
      let indexes: Awaited<ReturnType<typeof notifications.indexes>>;
      try {
        indexes = await notifications.indexes();
      } catch (error) {
        if ((error as { code?: number }).code !== 26) throw error;
        indexes = [];
      }
      const ttl = indexes.find((index) => index.name === 'notif_ttl');
      if (!ttl) {
        await notifications.createIndex(
          { createdAt: 1 },
          { name: 'notif_ttl', expireAfterSeconds: 90 * 24 * 3600 },
        );
        log('created notif_ttl with 90-day retention');
      } else if (ttl.expireAfterSeconds !== 90 * 24 * 3600) {
        await db.command({
          collMod: 'notifications',
          index: { name: 'notif_ttl', expireAfterSeconds: 90 * 24 * 3600 },
        });
        log('updated notif_ttl to 90-day retention');
      } else {
        log('notif_ttl already uses 90-day retention');
      }
    },
  },
  {
    id: '0009-farm-due-reminder-indexes',
    description: 'Adds indexes for scanning upcoming health and breeding due dates.',
    async up({ db, log }) {
      await db.collection('health_records').createIndex(
        { voided: 1, type: 1, nextDueOn: 1 },
        {
          name: 'health_due_reminders',
          partialFilterExpression: { nextDueOn: { $type: 'date' } },
        },
      );
      await db.collection('breeding_records').createIndex(
        { voided: 1, status: 1, expectedDeliveryDate: 1 },
        {
          name: 'breeding_due_reminders',
          partialFilterExpression: { expectedDeliveryDate: { $type: 'date' } },
        },
      );
      log('created due-date reminder indexes');
    },
  },
];

/** Frozen copy for migration 0007: `ACTIVE_LIVE_STATES` in models/live-session.model.ts when it was written (a test checks it). */
export const LIVE_ACTIVE_STATES_0007 = ['created', 'scheduled', 'live', 'interrupted'];

/**
 * Frozen copy for migration 0003 (an applied migration must not change behaviour when the seed is edited later).
 * Matches `SEED_CATEGORIES` in modules/products/compliance.ts at the time of writing (a test checks it).
 */
export const CATEGORY_NAMES_TH_0003 = [
  { key: 'feed', name: 'Animal feed', nameTh: 'อาหารสัตว์' },
  { key: 'supplements', name: 'Feed supplements & minerals', nameTh: 'อาหารเสริมและแร่ธาตุ' },
  { key: 'equipment', name: 'Farm equipment', nameTh: 'อุปกรณ์ฟาร์ม' },
  { key: 'medicines', name: 'Veterinary medicines', nameTh: 'ยาสัตว์' },
  { key: 'medicated_feed', name: 'Medicated feed', nameTh: 'อาหารสัตว์ผสมยา' },
] as const;
