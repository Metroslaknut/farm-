import express, { Router, type Request, type RequestHandler } from 'express';
import {
  commentListQuerySchema,
  createCommentSchema,
  createPostSchema,
  feedQuerySchema,
  pollVoteSchema,
  reactionSchema,
  recordShareSchema,
  reportSchema,
  sharePostSchema,
  updateCommentSchema,
  updatePostSchema,
  userSearchQuerySchema,
} from '@farmplus/validation';
import type { AppContext } from '../../context';
import { parse, requireActor } from '../../lib/http';
import { parseObjectId } from '../../lib/object-id';
import { authenticate, authenticateOptional } from '../../middleware/authenticate';
import { rateLimits } from '../../middleware/rate-limit';
import { createComment, deleteComment, listComments, updateComment } from './comments.service';
import { follow, listFriends, profileOf, unfollow } from './follows.service';
import { declineFriendRequest, listFriendRequests, searchUsers } from './friends.service';
import { reportContent } from './moderation.service';
import {
  createPost,
  deletePost,
  getPost,
  listFeed,
  listPublicFeed,
  listTrendingHashtags,
  hidePost,
  savePost,
  sharePost,
  unhidePost,
  unsavePost,
  updatePost,
  voteOnPoll,
} from './posts.service';
import { removeCommunityPhoto, uploadCommunityPhoto } from './photos.service';
import { react, unreact } from './reactions.service';
import { getPublicPost, recordShare } from './shares.service';

const id = (req: Request, name = 'id') => parseObjectId(req.params[name]);

function policy(ctx: AppContext) {
  return {
    allowedHosts: ctx.env.MEDIA_ALLOWED_HOSTS,
    production: ctx.env.NODE_ENV === 'production',
  };
}

/**
 * `/api/v1/posts` and `/api/v1/comments`. Every route needs a signed-in, active user, except reading: the public feed and
 * the comments of a public post are open to visitors too.
 */
export function postsRouter(ctx: AppContext): Router {
  const router = Router();
  const limits = rateLimits(ctx.env, 'postsRouter');
  router.get('/public', authenticateOptional(ctx), limits.assistant, async (req, res) => {
    const query = parse(feedQuerySchema, req.query);
    res.json(await listPublicFeed(req.actor ?? null, query));
  });
  // Comments of a public post can be read without an account (writing, reacting and reporting still need one).
  router.get('/:id/comments', authenticateOptional(ctx), limits.assistant, async (req, res) => {
    res.json(
      await listComments(req.actor ?? null, id(req), parse(commentListQuerySchema, req.query)),
    );
  });
  // One public post (a shared link's landing page, the web Worker's link preview). Not public → 404.
  router.get('/:id/public', authenticateOptional(ctx), limits.assistant, async (req, res) => {
    res.json({ post: await getPublicPost(req.actor ?? null, id(req)) });
  });
  router.use(authenticate(ctx));

  router.get('/', async (req, res) => {
    res.json(await listFeed(requireActor(req), parse(feedQuerySchema, req.query)));
  });
  router.get('/hashtags/trending', async (_req, res) => {
    res.json({ items: await listTrendingHashtags() });
  });
  router.post(
    '/photos',
    limits.upload,
    express.raw({ type: 'image/*', limit: '3mb' }),
    async (req, res) => {
      const bytes = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      res.status(201).json(await uploadCommunityPhoto(requireActor(req), bytes, ctx.photos));
    },
  );
  router.delete('/photos/:key', async (req, res) => {
    await removeCommunityPhoto(requireActor(req), String(req.params['key']), ctx.photos);
    res.status(204).end();
  });
  router.post('/', limits.post, async (req, res) => {
    res.status(201).json({
      post: await createPost(
        requireActor(req),
        parse(createPostSchema, req.body),
        policy(ctx),
        ctx.photos,
      ),
    });
  });
  router.get('/:id', async (req, res) => {
    res.json({ post: await getPost(requireActor(req), id(req)) });
  });
  router.patch('/:id', limits.post, async (req, res) => {
    res.json({
      post: await updatePost(
        requireActor(req),
        id(req),
        parse(updatePostSchema, req.body),
        policy(ctx),
        ctx.photos,
      ),
    });
  });
  router.delete('/:id', async (req, res) => {
    await deletePost(requireActor(req), id(req), ctx.photos, ctx.video);
    res.status(204).end();
  });
  router.post('/:id/poll-votes', limits.react, async (req, res) => {
    const { optionIds } = parse(pollVoteSchema, req.body ?? {});
    res.json({ post: await voteOnPoll(requireActor(req), id(req), optionIds) });
  });
  router.post('/:id/saved', async (req, res) => {
    await savePost(requireActor(req), id(req));
    res.json({ saved: true });
  });
  router.delete('/:id/saved', async (req, res) => {
    await unsavePost(requireActor(req), id(req));
    res.json({ saved: false });
  });
  router.post('/:id/hide', async (req, res) => {
    await hidePost(requireActor(req), id(req));
    res.status(204).end();
  });
  router.delete('/:id/hide', async (req, res) => {
    await unhidePost(requireActor(req), id(req));
    res.status(204).end();
  });
  router.post('/:id/share', limits.post, async (req, res) => {
    const shared = await sharePost(
      requireActor(req),
      id(req),
      parse(sharePostSchema, req.body ?? {}),
    );
    res.status(201).json({ post: shared });
  });

  // The share sheet: where the post was shared (Facebook, LINE, copy link, …); counted once per platform and day.
  router.post('/:id/shares', limits.react, async (req, res) => {
    const { platform } = parse(recordShareSchema, req.body ?? {});
    res.json(await recordShare(requireActor(req), id(req), platform));
  });
  router.post('/:id/reactions', limits.react, async (req, res) => {
    const { type } = parse(reactionSchema, req.body ?? {});
    res.json(await react(requireActor(req), 'post', id(req), type));
  });
  router.delete('/:id/reactions', limits.react, async (req, res) => {
    res.json(await unreact(requireActor(req), 'post', id(req)));
  });

  router.post('/:id/comments', limits.comment, async (req, res) => {
    res.status(201).json({
      comment: await createComment(
        requireActor(req),
        id(req),
        parse(createCommentSchema, req.body),
      ),
    });
  });
  router.post('/:id/reports', limits.report, async (req, res) => {
    res
      .status(201)
      .json(await reportContent(requireActor(req), 'post', id(req), parse(reportSchema, req.body)));
  });
  return router;
}

export function commentsRouter(ctx: AppContext): Router {
  const router = Router();
  const limits = rateLimits(ctx.env, 'commentsRouter');
  router.use(authenticate(ctx));
  router.patch('/:id', limits.comment, async (req, res) => {
    const { body } = parse(updateCommentSchema, req.body);
    res.json({ comment: await updateComment(requireActor(req), id(req), body) });
  });
  router.delete('/:id', async (req, res) => {
    await deleteComment(requireActor(req), id(req));
    res.status(204).end();
  });
  router.post('/:id/reactions', limits.react, async (req, res) => {
    const { type } = parse(reactionSchema, req.body ?? {});
    res.json(await react(requireActor(req), 'comment', id(req), type));
  });
  router.delete('/:id/reactions', limits.react, async (req, res) => {
    res.json(await unreact(requireActor(req), 'comment', id(req)));
  });
  router.post('/:id/reports', limits.report, async (req, res) => {
    res
      .status(201)
      .json(
        await reportContent(requireActor(req), 'comment', id(req), parse(reportSchema, req.body)),
      );
  });
  return router;
}

/** Mounted inside the users router (which already authenticates). */
export function mountUserCommunityRoutes(router: Router, ctx: AppContext): void {
  const limits = rateLimits(ctx.env, 'mountUserCommunityRoutes');
  const handler =
    (fn: (req: Request) => Promise<unknown>): RequestHandler =>
    async (req, res) => {
      res.json(await fn(req));
    };
  // Mutual follows ("friends"), for the community chat panel. Only the caller's own list.
  router.get(
    '/me/friends',
    handler((req) => listFriends(requireActor(req))),
  );
  // People who follow the caller and wait for a follow back; declining hides one (their follow stays).
  router.get(
    '/me/friend-requests',
    handler((req) => listFriendRequests(requireActor(req))),
  );
  router.post('/me/friend-requests/:userId/decline', limits.follow, async (req, res) => {
    await declineFriendRequest(requireActor(req), id(req, 'userId'));
    res.status(204).end();
  });
  // "Add friend" search: name or farm name, public fields only, rate limited.
  router.get(
    '/search',
    limits.assistant,
    handler((req) => searchUsers(requireActor(req), parse(userSearchQuerySchema, req.query).q)),
  );
  router.get(
    '/:id/profile',
    handler((req) => profileOf(requireActor(req), id(req))),
  );
  router.post(
    '/:id/follow',
    limits.follow,
    handler((req) => follow(requireActor(req), id(req))),
  );
  router.delete(
    '/:id/follow',
    limits.follow,
    handler((req) => unfollow(requireActor(req), id(req))),
  );
}
