import { Router } from 'express';
import {
  createGroupSchema,
  createPostSchema,
  groupListQuerySchema,
  groupMemberQuerySchema,
  groupMemberRoleSchema,
  groupPostsQuerySchema,
  updateGroupSchema,
} from '@farmplus/validation';
import type { AppContext } from '../../context';
import { parse, requireActor } from '../../lib/http';
import { parseObjectId } from '../../lib/object-id';
import { authenticate, authenticateOptional } from '../../middleware/authenticate';
import { rateLimits } from '../../middleware/rate-limit';
import { createPost } from './posts.service';
import { requireGroupMember } from './group-access';
import {
  archiveGroup,
  createGroup,
  getGroup,
  joinGroup,
  leaveGroup,
  listGroupPosts,
  listGroups,
  listMembers,
  listPendingGroupPosts,
  removeMember,
  reviewGroupPost,
  reviewMembership,
  setMemberRole,
  updateGroup,
} from './groups.service';

const groupId = (req: { params: Record<string, unknown> }) => parseObjectId(req.params['id']);
const userId = (req: { params: Record<string, unknown> }) => parseObjectId(req.params['userId']);
const postId = (req: { params: Record<string, unknown> }) => parseObjectId(req.params['postId']);

export function groupsRouter(ctx: AppContext): Router {
  const router = Router();
  const limits = rateLimits(ctx.env, 'groupsRouter');
  const policy = {
    allowedHosts: ctx.env.MEDIA_ALLOWED_HOSTS,
    production: ctx.env.NODE_ENV === 'production',
  };

  router.get('/', authenticateOptional(ctx), async (req, res) => {
    res.json(await listGroups(req.actor ?? null, parse(groupListQuerySchema, req.query)));
  });
  router.get('/:id', authenticateOptional(ctx), async (req, res) => {
    res.json(await getGroup(req.actor ?? null, groupId(req)));
  });
  router.get('/:id/posts', authenticateOptional(ctx), async (req, res) => {
    const query = parse(groupPostsQuerySchema, req.query);
    res.json(await listGroupPosts(req.actor ?? null, groupId(req), query.limit, query.cursor));
  });

  router.use(authenticate(ctx));
  router.post('/', limits.post, async (req, res) => {
    res
      .status(201)
      .json({ group: await createGroup(requireActor(req), parse(createGroupSchema, req.body)) });
  });
  router.patch('/:id', limits.post, async (req, res) => {
    res.json({
      group: await updateGroup(requireActor(req), groupId(req), parse(updateGroupSchema, req.body)),
    });
  });
  router.post('/:id/archive', async (req, res) => {
    await archiveGroup(requireActor(req), groupId(req));
    res.status(204).end();
  });
  router.post('/:id/join', limits.follow, async (req, res) => {
    res.json({ group: await joinGroup(requireActor(req), groupId(req)) });
  });
  router.delete('/:id/membership', limits.follow, async (req, res) => {
    await leaveGroup(requireActor(req), groupId(req));
    res.status(204).end();
  });
  router.get('/:id/members', async (req, res) => {
    res.json(
      await listMembers(requireActor(req), groupId(req), parse(groupMemberQuerySchema, req.query)),
    );
  });
  router.post('/:id/members/:userId/approve', limits.members, async (req, res) => {
    res.json({
      group: await reviewMembership(requireActor(req), groupId(req), userId(req), 'approve'),
    });
  });
  router.post('/:id/members/:userId/reject', limits.members, async (req, res) => {
    res.json({
      group: await reviewMembership(requireActor(req), groupId(req), userId(req), 'reject'),
    });
  });
  router.patch('/:id/members/:userId/role', limits.members, async (req, res) => {
    const { role } = parse(groupMemberRoleSchema, req.body);
    await setMemberRole(requireActor(req), groupId(req), userId(req), role);
    res.status(204).end();
  });
  router.delete('/:id/members/:userId', limits.members, async (req, res) => {
    await removeMember(requireActor(req), groupId(req), userId(req));
    res.status(204).end();
  });
  router.post('/:id/posts', limits.post, async (req, res) => {
    const actor = requireActor(req);
    const id = groupId(req);
    await requireGroupMember(actor, id);
    res.status(201).json({
      post: await createPost(actor, parse(createPostSchema, req.body), policy, ctx.photos, id),
    });
  });
  router.get('/:id/pending-posts', async (req, res) => {
    const query = parse(groupPostsQuerySchema, req.query);
    res.json(
      await listPendingGroupPosts(requireActor(req), groupId(req), query.limit, query.cursor),
    );
  });
  router.post('/:id/posts/:postId/approve', limits.post, async (req, res) => {
    await reviewGroupPost(requireActor(req), groupId(req), postId(req), 'approve');
    res.status(204).end();
  });
  router.post('/:id/posts/:postId/reject', limits.post, async (req, res) => {
    await reviewGroupPost(requireActor(req), groupId(req), postId(req), 'reject');
    res.status(204).end();
  });
  return router;
}
