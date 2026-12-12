import type { AnimalStatus } from '@farmplus/shared-types';

/**
 * ONE definition of "an animal on the farm" for every count, list and widget (farm summary, dashboard, tips):
 * not archived and still kept here — active or for sale. Sold, deceased, transferred and lost animals keep their
 * history (weighings, health records) but are no longer on the farm.
 */
export const ON_FARM_STATUSES = ['active', 'for_sale'] as const satisfies readonly AnimalStatus[];

/** Mongo filter for the on-farm animals of a farm (add `_id`, `animalTypeId`, … as needed). */
export const onFarmAnimalFilter = <F>(farmId: F) => ({
  farmId,
  archivedAt: null,
  currentStatus: { $in: [...ON_FARM_STATUSES] },
});
