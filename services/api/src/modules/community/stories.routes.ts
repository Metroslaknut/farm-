import { Router } from 'express';
import { createStorySchema, reactionSchema, storyReplySchema } from '@farmplus/validation';
import type { AppContext } from '../../context';
import { parse, requireActor } from '../../lib/http';
import { parseObjectId } from '../../lib/object-id';
import { authenticate, authenticateOptional } from '../../middleware/authenticate';
import { rateLimits } from '../../middleware/rate-limit';
import {
  createStory,
  deleteStory,
  getStory,
  listStories,
  listStoryViewers,
  markStoryViewed,
  reactToStory,
  replyToStory,
  unreactToStory,
} from './stories.service';

const id = (req: { params: Record<string, unknown> }) => parseObjectId(req.params['id']);

export function storiesRouter(ctx: AppContext): Router {
  const router = Router();
  const limits = rateLimits(ctx.env, 'storiesRouter');
  const policy = {
    allowedHosts: ctx.env.MEDIA_ALLOWED_HOSTS,
    production: ctx.env.NODE_ENV === 'production',
  };

  router.get('/public', authenticateOptional(ctx), limits.assistant, async (req, res) => {
    res.json(await listStories(req.actor ?? null, ctx.video));
  });
  router.use(authenticate(ctx));

  router.get('/', async (req, res) => {
    res.json(await listStories(requireActor(req), ctx.video));
  });
  router.post('/', limits.post, async (req, res) => {
    res
      .status(201)
      .json(
        await createStory(
          requireActor(req),
          parse(createStorySchema, req.body),
          policy,
          ctx.photos,
          ctx.video,
        ),
      );
  });
  router.get('/:id/viewers', async (req, res) => {
    res.json(await listStoryViewers(requireActor(req), id(req)));
  });
  router.post('/:id/views', limits.react, async (req, res) => {
    res.json(await markStoryViewed(requireActor(req), id(req)));
  });
  router.post('/:id/reactions', limits.react, async (req, res) => {
    const { type } = parse(reactionSchema, req.body ?? {});
    res.json(await reactToStory(requireActor(req), id(req), type));
  });
  router.delete('/:id/reactions', limits.react, async (req, res) => {
    res.json(await unreactToStory(requireActor(req), id(req)));
  });
  router.post('/:id/replies', limits.comment, async (req, res) => {
    res
      .status(201)
      .json(await replyToStory(requireActor(req), id(req), parse(storyReplySchema, req.body)));
  });
  router.get('/:id', async (req, res) => {
    res.json(await getStory(requireActor(req), id(req), ctx.video));
  });
  router.delete('/:id', async (req, res) => {
    await deleteStory(requireActor(req), id(req));
    res.status(204).end();
  });
  return router;
}
