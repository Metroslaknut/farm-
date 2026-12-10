import { Router } from 'express';
import type { AppContext } from '../../context';
import { authenticate, authenticateOptional } from '../../middleware/authenticate';
import { forGuests } from '../../middleware/public-read';
import { rateLimits } from '../../middleware/rate-limit';
import { requirePermission } from '../../middleware/authorize';
import { animalTypesController as c } from './animal-types.controller';

/** `/api/v1/animal-types` — public read (the marketplace filters need it), changes need `animal_types.manage`. */
export function animalTypesRouter(ctx: AppContext): Router {
  const router = Router();
  const limits = rateLimits(ctx.env, 'animalTypesRouter');
  router.get('/', authenticateOptional(ctx), forGuests(limits.publicBrowse), c.list);
  router.use(authenticate(ctx));
  router.post('/', requirePermission('animal_types.manage'), c.create);
  router.patch('/:id', requirePermission('animal_types.manage'), c.update);
  router.post('/:id/breeds', requirePermission('animal_types.manage'), c.addBreed);
  router.patch('/:id/breeds/:breedKey', requirePermission('animal_types.manage'), c.updateBreed);
  router.post('/:id/rearing-types', requirePermission('animal_types.manage'), c.addRearingType);
  router.patch(
    '/:id/rearing-types/:key',
    requirePermission('animal_types.manage'),
    c.updateRearingType,
  );
  router.post('/:id/breed-groups', requirePermission('animal_types.manage'), c.addBreedGroup);
  router.patch(
    '/:id/breed-groups/:key',
    requirePermission('animal_types.manage'),
    c.updateBreedGroup,
  );
  return router;
}
