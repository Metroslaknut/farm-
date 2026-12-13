import { Types } from 'mongoose';
import type {
  ContentStatus,
  CursorPage,
  FeedScope,
  FeedSort,
  PostDTO,
  PostMedia,
} from '@farmplus/shared-types';
import type { CreatePostInput, UpdatePostInput } from '@farmplus/validation';
import { escapeRegex } from '@farmplus/shared-utils';
import type { Actor } from '../../context';
import { HttpError, conflict, notFound } from '../../lib/errors';
import { reportError } from '../../lib/error-reporter';
import {
  Follow,
  Group,
  GroupMember,
  HiddenPost,
  LiveSession,
  Media,
  PollVote,
  Post,
  SavedPost,
  User,
  type PostDoc,
} from '../../models';
import { recordAudit } from '../../services/audit.service';
import { notify } from '../notifications/service';
import { assertMediaUrlAllowed, type MediaPolicy } from '../animals/animals.service';
import type { PhotoStorage } from '../animals/photo-storage';
import type { VideoProvider } from '../media/provider';
import { closeSession } from '../media/live.service';
import {
  claimCommunityPhotos,
  deletePostCommunityPhotos,
  removeDetachedCommunityPhotos,
  releaseCommunityPhotos,
} from './photos.service';
import {
  MODERATION_NOTICE,
  authorOf,
  authorsById,
  decodeCursor,
  encodeCursor,
  followedSet,
  invalid,
  isDuplicateKey,
  reactedSet,
} from './shared';
import { requireGroupMember } from './group-access';

const TRENDING_DAYS = 7;
const MAX_FOLLOWEES_IN_FEED = 2000;
/** Newest hidden posts considered by one feed request (the list goes into `$nin`). */
const MAX_HIDDEN_IN_FEED = 1000;
/** The saved list reads saves in batches (newest saved first) and skips posts the caller may no longer see. */
const SAVED_BATCH = 100;
const MAX_SAVED_ROUNDS = 10;
/** Free-text search is an unanchored regex over post bodies: bound it so one request cannot scan the whole collection. */
const MIN_PUBLIC_SEARCH_LENGTH = 2;
const SEARCH_MAX_TIME_MS = 2000;
const MAX_EDIT_HISTORY = 10;
const HASHTAG_PATTERN = /#([\p{L}\p{N}_]{1,60})/gu;

const usesEngagementSort = (sort: FeedSort) => sort !== 'recent';

/** Runs a feed query; with a search term the scan is capped by time and a timeout is a clean, retryable error. */
async function findFeedPage(
  and: Record<string, unknown>[],
  sort: Record<string, 1 | -1>,
  limit: number,
  searching: boolean,
): Promise<PostDoc[]> {
  const find = Post.find({ $and: and })
    .sort(sort)
    .limit(limit + 1);
  if (!searching) return await find;
  try {
    return await find.maxTimeMS(SEARCH_MAX_TIME_MS);
  } catch (error) {
    if ((error as { code?: unknown }).code === 50)
      throw new HttpError(503, 'TIMEOUT', 'Search took too long, try a more specific term');
    throw error;
  }
}

// ---------------------------------------------------------------------------
// Visibility: ONE place decides who may see a post. Everything else (feed, by id, comments, reactions, reports)
// goes through `loadVisiblePost`, so a hidden/private post cannot leak through a side door.
// ---------------------------------------------------------------------------
export async function loadVisiblePost(
  actor: Actor,
  postId: Types.ObjectId,
  options: { allowOwnPendingGroupPost?: boolean; allowPublicGroupRead?: boolean } = {},
): Promise<PostDoc> {
  const post = await visiblePostForUser(actor.userId, postId, options);
  if (!post) throw notFound('Post not found');
  return post;
}

/** Reuses the same visibility rules when a background event needs to check a recipient, not a request actor. */
export async function visiblePostForUser(
  userId: string,
  postId: Types.ObjectId,
  options: { allowOwnPendingGroupPost?: boolean; allowPublicGroupRead?: boolean } = {},
): Promise<PostDoc | null> {
  const post = await Post.findById(postId);
  if (!post || post.status === 'deleted') return null;
  const isAuthor = String(post.authorId) === userId;
  if (post.groupId) {
    const group = await Group.findOne({ _id: post.groupId, status: 'active' });
    if (!group) return null;
    const member = await GroupMember.findOne({
      groupId: post.groupId,
      userId,
      state: 'active',
    });
    if (group.visibility === 'private' && !member) return null;
    if (!member && !options.allowPublicGroupRead) return null;
    if (isAuthor && (post.status !== 'published' || post.publicationState !== 'published'))
      return post;
    if (post.status !== 'published' || post.publicationState !== 'published') return null;
    if (post.groupPostState !== 'approved') {
      if (
        options.allowOwnPendingGroupPost &&
        (isAuthor || member?.role === 'owner' || member?.role === 'moderator')
      )
        return post;
      return null;
    }
    return post;
  }
  if (isAuthor) return post; // authors always see their own (also when moderated, with a notice)
  if (post.status !== 'published' || post.publicationState !== 'published') return null;
  if (post.visibility === 'public') return post;
  if (post.visibility === 'followers') {
    const follows = await Follow.exists({ followerId: userId, followeeId: post.authorId });
    if (follows) return post;
  }
  if (
    post.visibility === 'custom' &&
    (post.allowedUserIds ?? []).some((allowedId) => String(allowedId) === userId)
  )
    return post;
  return null; // private, or followers-only to a non-follower: indistinguishable from missing
}

/**
 * A post anyone may read without an account: the same set as the public feed (published, public, outside groups).
 * Everything else is "not found" to a visitor, exactly like a post that does not exist.
 */
export async function loadPublicPost(postId: Types.ObjectId): Promise<PostDoc> {
  const post = await Post.findOne({
    _id: postId,
    status: 'published',
    publicationState: 'published',
    visibility: 'public',
    groupId: null,
  });
  if (!post) throw notFound('Post not found');
  return post;
}

export async function toPostDTOs(actor: Actor | null, posts: PostDoc[]): Promise<PostDTO[]> {
  const videoIds = posts
    .flatMap((p) => p.media.map((m) => m.mediaId))
    .filter((id): id is Types.ObjectId => Boolean(id));
  const liveIds = posts
    .map((p) => p.liveSessionId)
    .filter((id): id is Types.ObjectId => Boolean(id));
  const groupIds = posts.flatMap((post) => (post.groupId ? [post.groupId] : []));
  const authorIds = posts.flatMap((post) => [post.authorId, ...(post.taggedUserIds ?? [])]);
  const postIds = posts.map((post) => post._id);
  const [
    authors,
    reacted,
    followed,
    attachedVideos,
    lives,
    groups,
    pollCounts,
    pollTotals,
    viewerVotes,
    saved,
  ] = await Promise.all([
    authorsById(authorIds),
    actor
      ? reactedSet(
          actor.userId,
          'post',
          posts.map((p) => p._id),
        )
      : Promise.resolve(new Set<string>()),
    actor
      ? followedSet(
          actor.userId,
          posts.map((p) => p.authorId),
        )
      : Promise.resolve(new Set<string>()),
    Media.find({ _id: { $in: videoIds } })
      .select('_id processing.state status')
      .lean()
      .then(
        (rows) =>
          rows as unknown as {
            _id: Types.ObjectId;
            processing: { state: string };
            status: string;
          }[],
      ),
    LiveSession.find({ _id: { $in: liveIds } })
      .select('_id state')
      .lean()
      .then((rows) => rows as unknown as { _id: Types.ObjectId; state: string }[]),
    Group.find({ _id: { $in: groupIds } }).select('_id name'),
    PollVote.aggregate<{ _id: { postId: Types.ObjectId; optionId: string }; count: number }>([
      { $match: { postId: { $in: postIds } } },
      { $unwind: '$optionIds' },
      { $group: { _id: { postId: '$postId', optionId: '$optionIds' }, count: { $sum: 1 } } },
    ]),
    PollVote.aggregate<{ _id: Types.ObjectId; count: number }>([
      { $match: { postId: { $in: postIds } } },
      { $group: { _id: '$postId', count: { $sum: 1 } } },
    ]),
    actor
      ? PollVote.find({ postId: { $in: postIds }, userId: actor.userId })
          .select('postId optionIds')
          .lean()
      : Promise.resolve([]),
    actor
      ? SavedPost.find({ userId: actor.userId, postId: { $in: postIds } })
          .select('postId')
          .lean()
      : Promise.resolve([]),
  ]);
  const pollCountByOption = new Map(
    pollCounts.map((row) => [`${row._id.postId}:${row._id.optionId}`, row.count]),
  );
  const pollTotalByPost = new Map(pollTotals.map((row) => [String(row._id), row.count]));
  const viewerVotesByPost = new Map(
    viewerVotes.map((vote) => [String(vote.postId), vote.optionIds]),
  );
  const savedPostIds = new Set(saved.map((item) => String(item.postId)));
  const videoById = new Map(attachedVideos.map((m) => [String(m._id), m]));
  const liveById = new Map(lives.map((l) => [String(l._id), l]));
  const groupById = new Map(groups.map((group) => [String(group._id), group.name]));
  return posts.map((p) => {
    const isAuthor = Boolean(actor && String(p.authorId) === actor.userId);
    const notice = isAuthor ? MODERATION_NOTICE[p.status] : undefined;
    const media: PostMedia[] = p.media.map((m) => {
      const attached = m.mediaId ? videoById.get(String(m.mediaId)) : undefined;
      return {
        id: String(m._id),
        kind: m.kind,
        url: m.url ?? '',
        ...(m.mediaId ? { mediaId: String(m.mediaId) } : {}),
        ...(attached
          ? { processingState: attached.processing.state as 'processing' | 'ready' | 'failed' }
          : {}),
        mimeType: m.mimeType ?? null,
        caption: m.caption ?? null,
      };
    });
    return {
      id: String(p._id),
      author: authorOf(authors, p.authorId),
      body: p.body,
      kind: p.kind ?? 'standard',
      publicationState: p.publicationState ?? 'published',
      ...(p.liveSessionId ? { liveSessionId: String(p.liveSessionId) } : {}),
      ...(p.liveSessionId && liveById.get(String(p.liveSessionId))
        ? {
            liveState: liveById.get(String(p.liveSessionId))!.state as
              'live' | 'ended' | 'interrupted',
          }
        : {}),
      ...(p.groupId
        ? {
            group: {
              id: String(p.groupId),
              name: groupById.get(String(p.groupId)) ?? 'Community group',
            },
            groupPostState: p.groupPostState ?? 'approved',
          }
        : {}),
      media,
      visibility: p.visibility,
      status: p.status,
      ...(p.location ? { location: p.location } : {}),
      ...(p.taggedUserIds?.length
        ? { taggedUsers: p.taggedUserIds.map((userId) => authorOf(authors, userId)) }
        : {}),
      ...(p.hashtags?.length ? { hashtags: p.hashtags } : {}),
      ...(p.sharedPostId ? { sharedPostId: String(p.sharedPostId) } : {}),
      ...(p.poll
        ? {
            poll: {
              question: p.poll.question,
              options: p.poll.options.map((option) => ({
                id: option.id,
                text: option.text,
                voteCount: pollCountByOption.get(`${p._id}:${option.id}`) ?? 0,
              })),
              totalVotes: pollTotalByPost.get(String(p._id)) ?? 0,
              allowMultiple: p.poll.allowMultiple,
              expiresAt: p.poll.expiresAt?.toISOString() ?? null,
              viewerVotedOptionIds: viewerVotesByPost.get(String(p._id)) ?? [],
            },
          }
        : {}),
      reactionCount: p.reactionCount,
      commentCount: p.commentCount,
      shareCount: p.shareCount,
      createdAt: p.createdAt.toISOString(),
      editedAt: p.editedAt?.toISOString() ?? null,
      viewer: {
        reacted: reacted.has(String(p._id)),
        isAuthor,
        followsAuthor: followed.has(String(p.authorId)),
        ...(actor ? { saved: savedPostIds.has(String(p._id)) } : {}),
      },
      ...(notice ? { moderationNotice: notice } : {}),
    };
  });
}

/** Public, read-only feed. Guests receive only published public posts and no viewer-specific state. */
export async function listPublicFeed(
  actor: Actor | null,
  query: Pick<FeedQuery, 'cursor' | 'limit' | 'sort' | 'hashtag' | 'q'>,
): Promise<CursorPage<PostDTO>> {
  const and: Record<string, unknown>[] = [
    { status: 'published', visibility: 'public', publicationState: 'published', groupId: null },
  ];
  if (query.hashtag) and.push({ hashtags: query.hashtag.toLowerCase() });
  if (query.q) {
    // Anyone can call this route: a one-letter search would match nearly every post, so it finds nothing.
    if ([...query.q].length < MIN_PUBLIC_SEARCH_LENGTH) return { items: [] };
    and.push({ body: { $regex: escapeRegex(query.q), $options: 'i' } });
  }
  if (query.sort === 'recommended' && actor) {
    const followed = await Follow.find({ followerId: actor.userId })
      .sort({ _id: -1 })
      .limit(MAX_FOLLOWEES_IN_FEED)
      .select('followeeId')
      .lean();
    and.push({ authorId: { $nin: [...followed.map((item) => item.followeeId), actor.userId] } });
  }
  const cursor = decodeCursor(query.cursor);
  let sort: Record<string, 1 | -1>;
  if (usesEngagementSort(query.sort)) {
    const days = query.sort === 'trending' ? TRENDING_DAYS : 30;
    and.push({ createdAt: { $gte: new Date(Date.now() - days * 86_400_000) } });
    sort = { engagement: -1, _id: -1 };
    if (cursor)
      and.push({
        $or: [{ engagement: { $lt: cursor.k } }, { engagement: cursor.k, _id: { $lt: cursor.id } }],
      });
  } else {
    sort = { createdAt: -1, _id: -1 };
    if (cursor)
      and.push({
        $or: [
          { createdAt: { $lt: new Date(cursor.k) } },
          { createdAt: new Date(cursor.k), _id: { $lt: cursor.id } },
        ],
      });
  }
  const rows = await findFeedPage(and, sort, query.limit, Boolean(query.q));
  const page = rows.slice(0, query.limit);
  const last = page[page.length - 1];
  const nextCursor =
    rows.length > query.limit && last
      ? encodeCursor(
          usesEngagementSort(query.sort) ? last.engagement : last.createdAt.getTime(),
          last._id,
        )
      : undefined;
  return { items: await toPostDTOs(actor, page), ...(nextCursor ? { nextCursor } : {}) };
}

const audit = (actor: Actor, action: string, post: PostDoc, extra: Record<string, unknown> = {}) =>
  recordAudit({
    actorId: actor.userId,
    action,
    targetType: 'post',
    targetId: post._id,
    metadata: { visibility: post.visibility, ...extra },
    ip: actor.ip,
  });

function checkMedia(media: CreatePostInput['media'], policy: MediaPolicy): void {
  const seen = new Set<string>();
  media.forEach((m, i) => {
    if (!m.url) return;
    assertMediaUrlAllowed(m.url, policy);
    if (seen.has(m.url)) throw invalid(`media.${i}.url`, 'This file is attached twice');
    seen.add(m.url);
  });
}

function extractHashtags(body: string): string[] {
  return [
    ...new Set([...body.matchAll(HASHTAG_PATTERN)].map((match) => match[1]!.toLocaleLowerCase())),
  ];
}

async function validateAllowedUsers(
  actor: Actor,
  visibility: CreatePostInput['visibility'],
  userIds: string[] | undefined,
): Promise<Types.ObjectId[]> {
  if (visibility !== 'custom') return [];
  const uniqueIds = [...new Set(userIds ?? [])];
  if (!uniqueIds.length) throw invalid('allowedUserIds', 'Choose at least one person');
  const activeCount = await User.countDocuments({ _id: { $in: uniqueIds }, status: 'active' });
  if (activeCount !== uniqueIds.length)
    throw invalid('allowedUserIds', 'One or more selected users are unavailable');
  return uniqueIds.map((id) => new Types.ObjectId(id));
}

async function validateTaggedUsers(userIds: string[] | undefined): Promise<Types.ObjectId[]> {
  const uniqueIds = [...new Set(userIds ?? [])];
  if (!uniqueIds.length) return [];
  const activeCount = await User.countDocuments({ _id: { $in: uniqueIds }, status: 'active' });
  if (activeCount !== uniqueIds.length)
    throw invalid('taggedUserIds', 'One or more selected users are unavailable');
  return uniqueIds.map((id) => new Types.ObjectId(id));
}

async function notifyPostMentions(
  postId: Types.ObjectId,
  userIds: Types.ObjectId[],
  actorId: string,
  eventKey: string,
): Promise<void> {
  try {
    const recipients: string[] = [];
    for (const userId of userIds) {
      const id = String(userId);
      if (id !== actorId && (await visiblePostForUser(id, postId))) recipients.push(id);
    }
    if (!recipients.length) return;
    const actor = await User.findById(actorId).select('displayName');
    await notify({
      to: recipients,
      actorId,
      type: 'social.mentioned',
      params: { who: actor?.displayName ?? 'Someone', link: `/community/posts/${postId}` },
      eventKey,
    });
  } catch (error) {
    reportError(error, { source: 'job', route: 'notifications.communityMentioned' });
  }
}

// ---------------------------------------------------------------------------
// Create / read / update / delete
// ---------------------------------------------------------------------------
export async function createPost(
  actor: Actor,
  input: CreatePostInput,
  policy: MediaPolicy,
  photos: PhotoStorage | null = null,
  groupId?: Types.ObjectId,
): Promise<PostDTO> {
  let groupPostState: 'pending' | 'approved' = 'approved';
  if (groupId) {
    const { group } = await requireGroupMember(actor, groupId);
    if (group.requirePostApproval) groupPostState = 'pending';
  }
  const allowedUserIds = groupId
    ? []
    : await validateAllowedUsers(actor, input.visibility, input.allowedUserIds);
  const taggedUserIds = await validateTaggedUsers(input.taggedUserIds);
  checkMedia(input.media, policy);
  const attached = input.media.filter((m) => m.mediaId);
  let publicationState: 'published' | 'processing' = 'published';
  if (attached.length) {
    const videoIds = attached.map((m) => m.mediaId).filter((id): id is string => Boolean(id));
    const videos = await Media.find({ _id: { $in: videoIds } });
    if (videos.length !== attached.length) throw notFound('Video not found');
    for (const video of videos) {
      if (String(video.ownerId) !== actor.userId || video.status !== 'published')
        throw notFound('Video not found');
      if (!['processing', 'ready'].includes(video.processing.state))
        throw invalid('media', 'Only processing or ready videos can be attached');
      if (video.processing.state === 'processing') publicationState = 'processing';
    }
  }
  const postId = new Types.ObjectId();
  const keys = input.media.flatMap((m) => (m.photoKey ? [m.photoKey] : []));
  const claimed = await claimCommunityPhotos(actor, postId, keys, photos);
  try {
    const post = await Post.create({
      _id: postId,
      authorId: actor.userId,
      body: input.body,
      kind: input.poll ? 'poll' : 'standard',
      publicationState,
      groupId: groupId ?? null,
      groupPostState,
      allowedUserIds,
      taggedUserIds,
      hashtags: extractHashtags(input.body),
      location: input.location ?? null,
      poll: input.poll
        ? {
            question: input.poll.question,
            options: input.poll.options.map((text) => ({
              id: new Types.ObjectId().toString(),
              text,
              voteCount: 0,
            })),
            allowMultiple: input.poll.allowMultiple,
            expiresAt: input.poll.expiresInHours
              ? new Date(Date.now() + input.poll.expiresInHours * 3_600_000)
              : null,
          }
        : null,
      media: input.media.map((m) => ({
        kind: m.kind,
        url: m.photoKey ? claimed.get(m.photoKey)?.url : m.url,
        mediaId: m.mediaId,
        photoKey: m.photoKey,
        mimeType: m.photoKey ? claimed.get(m.photoKey)?.mimeType : m.mimeType,
        caption: m.caption ?? null,
      })),
      visibility: groupId ? 'public' : input.visibility,
    });
    await audit(actor, 'post.created', post, {
      media: post.media.length,
      mediaTypes: [...new Set(post.media.map((m) => m.kind))],
    });
    if (post.publicationState === 'published' && post.groupPostState === 'approved')
      await notifyPostMentions(
        post._id,
        taggedUserIds,
        actor.userId,
        `post:${post._id}:mention:${post.createdAt.getTime()}`,
      );
    return (await toPostDTOs(actor, [post]))[0]!;
  } catch (error) {
    await Post.deleteOne({ _id: postId, authorId: actor.userId }).catch(() => undefined);
    await releaseCommunityPhotos(postId);
    if (isDuplicateKey(error))
      throw conflict('This video is already attached to a post', 'MEDIA_ALREADY_ATTACHED');
    throw error;
  }
}

export async function getPost(actor: Actor, id: Types.ObjectId): Promise<PostDTO> {
  return (
    await toPostDTOs(actor, [
      await loadVisiblePost(actor, id, {
        allowOwnPendingGroupPost: true,
        allowPublicGroupRead: true,
      }),
    ])
  )[0]!;
}

async function loadOwnEditable(actor: Actor, id: Types.ObjectId): Promise<PostDoc> {
  const post = await Post.findById(id);
  // Not yours: same answer as a post that does not exist (no probing for private/hidden posts).
  if (!post || post.status === 'deleted' || String(post.authorId) !== actor.userId)
    throw notFound('Post not found');
  return post;
}

export async function updatePost(
  actor: Actor,
  id: Types.ObjectId,
  input: UpdatePostInput,
  policy: MediaPolicy,
  photos: PhotoStorage | null = null,
): Promise<PostDTO> {
  const post = await loadOwnEditable(actor, id);
  if (post.status !== 'published')
    throw conflict('Moderated posts can no longer be edited', 'CONTENT_LOCKED');

  const body = input.body ?? post.body;
  const requestedMedia = input.media?.map((item, index) => {
    const existing = post.media[index];
    // The legacy edit form knows the old URL but not mediaId. Keep an unchanged uploaded-video attachment intact.
    if (existing?.mediaId && item.kind === existing.kind && !item.url && !item.mediaId)
      return { ...item, mediaId: String(existing.mediaId) };
    if (
      existing?.photoKey &&
      item.kind === existing.kind &&
      item.url === existing.url &&
      !item.photoKey
    )
      return { ...item, photoKey: existing.photoKey };
    return item;
  });
  const media =
    requestedMedia ??
    post.media.map((m) => ({
      kind: m.kind,
      url: m.url,
      mimeType: m.mimeType ?? undefined,
      caption: m.caption ?? undefined,
    }));
  if (body.length === 0 && media.length === 0 && !post.poll && !post.location && !post.sharedPostId)
    throw invalid('body', 'Write something or attach a photo or video');
  if (requestedMedia) checkMedia(requestedMedia, policy);
  const existingPhotoKeys = new Set(post.media.flatMap((m) => (m.photoKey ? [m.photoKey] : [])));
  if (requestedMedia?.some((item) => item.photoKey && !existingPhotoKeys.has(item.photoKey)))
    throw notFound('Uploaded photo not found');
  let nextPublicationState: 'published' | 'processing' = 'published';
  if (requestedMedia?.some((item) => item.mediaId)) {
    const videoIds = requestedMedia
      .map((item) => item.mediaId)
      .filter((mediaId): mediaId is string => Boolean(mediaId));
    const videos = await Media.find({ _id: { $in: videoIds } });
    if (videos.length !== videoIds.length) throw notFound('Video not found');
    for (const video of videos) {
      if (String(video.ownerId) !== actor.userId || video.status !== 'published')
        throw notFound('Video not found');
      if (!['processing', 'ready'].includes(video.processing.state))
        throw invalid('media', 'Only processing or ready videos can be attached');
      if (video.processing.state === 'processing') nextPublicationState = 'processing';
    }
  }

  const bodyChanged = input.body !== undefined && input.body !== post.body;
  const mediaChanged =
    requestedMedia !== undefined &&
    JSON.stringify(
      requestedMedia.map((m) => [m.kind, m.url ?? '', m.mediaId ?? '', m.photoKey ?? '']),
    ) !==
      JSON.stringify(
        post.media.map((m) => [
          m.kind,
          m.url ?? '',
          m.mediaId ? String(m.mediaId) : '',
          m.photoKey ?? '',
        ]),
      );
  const visibilityChanged = input.visibility !== undefined && input.visibility !== post.visibility;
  const audienceChanged = input.allowedUserIds !== undefined;
  const taggedUsersChanged = input.taggedUserIds !== undefined;
  const previousTaggedUserIds = new Set((post.taggedUserIds ?? []).map(String));
  const locationChanged =
    input.location !== undefined &&
    JSON.stringify(input.location) !== JSON.stringify(post.location ?? null);
  if (
    !bodyChanged &&
    !mediaChanged &&
    !visibilityChanged &&
    !audienceChanged &&
    !taggedUsersChanged &&
    !locationChanged
  )
    return getPost(actor, id);

  if (bodyChanged) {
    post.edits.push({ at: new Date(), body: post.body });
    while (post.edits.length > MAX_EDIT_HISTORY) post.edits.shift();
    post.body = body;
  }
  if (requestedMedia && mediaChanged) {
    post.set(
      'media',
      requestedMedia.map((m) => ({
        kind: m.kind,
        url: m.url,
        mediaId: m.mediaId,
        photoKey: m.photoKey,
        mimeType: m.mimeType ?? null,
        caption: m.caption ?? null,
      })),
    );
    post.publicationState = nextPublicationState;
  }
  if (input.visibility) post.visibility = input.visibility;
  if (visibilityChanged || audienceChanged)
    post.allowedUserIds = await validateAllowedUsers(
      actor,
      input.visibility ?? post.visibility,
      input.allowedUserIds ?? (post.allowedUserIds ?? []).map(String),
    );
  if (taggedUsersChanged) post.taggedUserIds = await validateTaggedUsers(input.taggedUserIds);
  if (input.location !== undefined) post.location = input.location;
  if (bodyChanged) post.hashtags = extractHashtags(body);
  if (bodyChanged || mediaChanged) post.editedAt = new Date();
  try {
    await post.save();
  } catch (error) {
    if (isDuplicateKey(error))
      throw conflict('This video is already attached to a post', 'MEDIA_ALREADY_ATTACHED');
    throw error;
  }
  if (mediaChanged)
    await removeDetachedCommunityPhotos(
      post._id,
      post.media.flatMap((m) => (m.photoKey ? [m.photoKey] : [])),
      photos,
    );
  await audit(actor, 'post.updated', post, {
    bodyChanged,
    mediaChanged,
    visibilityChanged,
    audienceChanged,
    taggedUsersChanged,
    locationChanged,
  });
  const newlyTaggedUsers = (post.taggedUserIds ?? []).filter(
    (userId) => !previousTaggedUserIds.has(String(userId)),
  );
  if (
    newlyTaggedUsers.length &&
    post.publicationState === 'published' &&
    post.groupPostState === 'approved'
  )
    await notifyPostMentions(
      post._id,
      newlyTaggedUsers,
      actor.userId,
      `post:${post._id}:mention:${post.updatedAt.getTime()}`,
    );
  return getPost(actor, id);
}

/** Soft delete: the author's content disappears for everyone, but moderators keep the evidence of earlier reports. */
export async function deletePost(
  actor: Actor,
  id: Types.ObjectId,
  photos: PhotoStorage | null = null,
  video?: VideoProvider,
): Promise<void> {
  const post = await loadOwnEditable(actor, id);
  const previous = post.status;
  post.status = 'deleted';
  post.deletedAt = new Date();
  post.moderation.push({
    at: new Date(),
    by: actor.userId as unknown as Types.ObjectId,
    action: 'author_deleted',
    from: previous,
    to: 'deleted',
  });
  await post.save();
  if (post.kind === 'live' && post.liveSessionId) {
    await LiveSession.updateOne({ _id: post.liveSessionId }, { $set: { status: 'deleted' } });
    if (video) await closeSession(post.liveSessionId, 'host', video);
  }
  await deletePostCommunityPhotos(post._id, photos);
  await audit(actor, 'post.deleted', post, { previous });
}

// ---------------------------------------------------------------------------
// Feed
// ---------------------------------------------------------------------------
export interface FeedQuery {
  cursor?: string | undefined;
  limit: number;
  scope: FeedScope;
  sort: FeedSort;
  authorId?: string | undefined;
  hashtag?: string | undefined;
  q?: string | undefined;
}

/** Who may see a post outside groups in a list: anyone (public), the author, their followers, or the chosen people. */
function feedAudience(me: string, followeeIds: Types.ObjectId[]): Record<string, unknown> {
  return {
    $or: [
      { visibility: 'public' },
      { authorId: me },
      { visibility: 'followers', authorId: { $in: followeeIds } },
      { visibility: 'custom', allowedUserIds: me },
    ],
  };
}

export async function listFeed(actor: Actor, query: FeedQuery): Promise<CursorPage<PostDTO>> {
  if (query.scope === 'saved' && !query.authorId) return listSaved(actor, query);
  const me = actor.userId;
  const and: Record<string, unknown>[] = [{ groupId: null }];
  const own = query.authorId === me;
  const follows = query.authorId
    ? await Follow.exists({ followerId: me, followeeId: query.authorId })
    : undefined;
  const followees = query.authorId
    ? []
    : await Follow.find({ followerId: me })
        .sort({ _id: -1 })
        .limit(MAX_FOLLOWEES_IN_FEED)
        .select('followeeId')
        .lean();
  const followeeIds = followees.map((follow) => follow.followeeId);

  if (query.authorId) {
    and.push({ authorId: query.authorId });
    if (own) {
      // Your own profile also shows what a moderator hid, so you know about it.
      and.push({ status: { $in: ['published', 'hidden', 'removed'] } });
      and.push({ publicationState: { $in: ['published', 'processing', 'failed'] } });
    } else {
      and.push({ status: 'published' });
      and.push({ publicationState: 'published' });
      and.push({
        $or: [
          { visibility: 'public' },
          ...(follows ? [{ visibility: 'followers' }] : []),
          { visibility: 'custom', allowedUserIds: me },
        ],
      });
    }
  } else {
    and.push({ status: 'published' });
    and.push({ publicationState: 'published' });
    if (query.scope === 'following') {
      and.push({ authorId: { $in: [...followeeIds, me] } });
    }
    if (query.sort === 'recommended')
      and.push({ authorId: { $nin: [...followeeIds, me] }, visibility: 'public' });
    else and.push(feedAudience(me, followeeIds));
  }

  if (query.scope === 'videos') and.push({ 'media.kind': 'video' });
  const hidden = await HiddenPost.find({ userId: me })
    .sort({ _id: -1 })
    .limit(MAX_HIDDEN_IN_FEED)
    .select('postId')
    .lean();
  if (hidden.length) and.push({ _id: { $nin: hidden.map((item) => item.postId) } });
  if (query.hashtag) and.push({ hashtags: query.hashtag.toLowerCase() });
  if (query.q) and.push({ body: { $regex: escapeRegex(query.q), $options: 'i' } });

  const cursor = decodeCursor(query.cursor);
  let sort: Record<string, 1 | -1>;
  if (usesEngagementSort(query.sort)) {
    const days = query.sort === 'trending' ? TRENDING_DAYS : 30;
    and.push({ createdAt: { $gte: new Date(Date.now() - days * 86_400_000) } });
    sort = { engagement: -1, _id: -1 };
    if (cursor)
      and.push({
        $or: [{ engagement: { $lt: cursor.k } }, { engagement: cursor.k, _id: { $lt: cursor.id } }],
      });
  } else {
    sort = { createdAt: -1, _id: -1 };
    if (cursor)
      and.push({
        $or: [
          { createdAt: { $lt: new Date(cursor.k) } },
          { createdAt: new Date(cursor.k), _id: { $lt: cursor.id } },
        ],
      });
  }

  const rows = await findFeedPage(and, sort, query.limit, Boolean(query.q));
  const page = rows.slice(0, query.limit);
  const last = page[page.length - 1];
  const nextCursor =
    rows.length > query.limit && last
      ? encodeCursor(
          usesEngagementSort(query.sort) ? last.engagement : last.createdAt.getTime(),
          last._id,
        )
      : undefined;
  return { items: await toPostDTOs(actor, page), ...(nextCursor ? { nextCursor } : {}) };
}

/**
 * "Saved posts", newest SAVE first (not newest post). Saves are read in bounded batches; a post that was deleted,
 * moderated, is still processing, moved out of the caller's audience, was hidden by the caller, or whose author is
 * no longer active is skipped, never shown. The cursor points at a save, so a page that only skipped (many saves of
 * gone posts) still returns a cursor and the next page continues after it.
 */
async function listSaved(
  actor: Actor,
  query: Pick<FeedQuery, 'cursor' | 'limit' | 'hashtag' | 'q'>,
): Promise<CursorPage<PostDTO>> {
  const me = actor.userId;
  const [followees, hidden] = await Promise.all([
    Follow.find({ followerId: me })
      .sort({ _id: -1 })
      .limit(MAX_FOLLOWEES_IN_FEED)
      .select('followeeId')
      .lean(),
    HiddenPost.find({ userId: me })
      .sort({ _id: -1 })
      .limit(MAX_HIDDEN_IN_FEED)
      .select('postId')
      .lean(),
  ]);
  const audience = feedAudience(
    me,
    followees.map((follow) => follow.followeeId),
  );
  const hiddenIds = new Set(hidden.map((item) => String(item.postId)));

  type SaveRow = { _id: Types.ObjectId; postId: Types.ObjectId; createdAt: Date };
  const picked: { save: SaveRow; post: PostDoc }[] = [];
  let after = decodeCursor(query.cursor);
  let lastScanned: SaveRow | undefined;
  let exhausted = false;
  for (let round = 0; round < MAX_SAVED_ROUNDS && picked.length <= query.limit; round += 1) {
    const saves = await SavedPost.find({
      userId: me,
      ...(after
        ? {
            $or: [
              { createdAt: { $lt: new Date(after.k) } },
              { createdAt: new Date(after.k), _id: { $lt: after.id } },
            ],
          }
        : {}),
    })
      .sort({ createdAt: -1, _id: -1 })
      .limit(SAVED_BATCH)
      .select('postId createdAt')
      .lean<SaveRow[]>();
    if (saves.length < SAVED_BATCH) exhausted = true;
    if (!saves.length) break;
    const and: Record<string, unknown>[] = [
      { _id: { $in: saves.map((save) => save.postId) } },
      { groupId: null },
      { status: 'published' },
      { publicationState: 'published' },
      audience,
    ];
    if (query.hashtag) and.push({ hashtags: query.hashtag.toLowerCase() });
    if (query.q) and.push({ body: { $regex: escapeRegex(query.q), $options: 'i' } });
    const posts = await Post.find({ $and: and });
    const activeAuthors = new Set(
      (
        await User.find({
          _id: { $in: [...new Set(posts.map((p) => String(p.authorId)))] },
          status: 'active',
        })
          .select('_id')
          .lean()
      ).map((u) => String(u._id)),
    );
    const byId = new Map(
      posts
        .filter((p) => activeAuthors.has(String(p.authorId)) && !hiddenIds.has(String(p._id)))
        .map((p) => [String(p._id), p]),
    );
    for (const save of saves) {
      lastScanned = save;
      const post = byId.get(String(save.postId));
      if (post) picked.push({ save, post });
      if (picked.length > query.limit) break;
    }
    if (exhausted) break;
    const last = saves[saves.length - 1]!;
    after = { k: last.createdAt.getTime(), id: last._id };
  }

  const page = picked.slice(0, query.limit);
  // More to read: a further visible save was found, or the scan stopped (round cap) before the end.
  const cursorSave =
    picked.length > query.limit ? page[page.length - 1]?.save : exhausted ? undefined : lastScanned;
  return {
    items: await toPostDTOs(
      actor,
      page.map((item) => item.post),
    ),
    ...(cursorSave
      ? { nextCursor: encodeCursor(cursorSave.createdAt.getTime(), cursorSave._id) }
      : {}),
  };
}

export async function voteOnPoll(
  actor: Actor,
  id: Types.ObjectId,
  optionIds: string[],
): Promise<PostDTO> {
  const post = await loadVisiblePost(actor, id);
  if (!post.poll || post.kind !== 'poll') throw notFound('Poll not found');
  if (post.status !== 'published' || post.publicationState !== 'published')
    throw conflict('This poll is no longer available', 'CONTENT_LOCKED');
  if (post.poll.expiresAt && post.poll.expiresAt <= new Date())
    throw conflict('This poll has ended', 'POLL_CLOSED');
  const uniqueOptionIds = [...new Set(optionIds)];
  if (uniqueOptionIds.length !== optionIds.length)
    throw invalid('optionIds', 'Choose each poll option only once');
  if (!post.poll.allowMultiple && uniqueOptionIds.length !== 1)
    throw invalid('optionIds', 'Choose one option');
  const validIds = new Set(post.poll.options.map((option) => option.id));
  if (uniqueOptionIds.some((optionId) => !validIds.has(optionId)))
    throw invalid('optionIds', 'Choose a valid poll option');

  const existing = await PollVote.findOne({ postId: id, userId: actor.userId }).lean();
  if (existing) {
    if (
      existing.optionIds.length === uniqueOptionIds.length &&
      existing.optionIds.every((optionId) => uniqueOptionIds.includes(optionId))
    )
      return getPost(actor, id);
    throw conflict('You have already voted in this poll', 'POLL_ALREADY_VOTED');
  }
  try {
    await PollVote.create({ postId: id, userId: actor.userId, optionIds: uniqueOptionIds });
  } catch (error) {
    if (!isDuplicateKey(error)) throw error;
    throw conflict('You have already voted in this poll', 'POLL_ALREADY_VOTED');
  }
  return getPost(actor, id);
}

export async function savePost(actor: Actor, id: Types.ObjectId): Promise<void> {
  await loadVisiblePost(actor, id);
  try {
    await SavedPost.create({ userId: actor.userId, postId: id });
  } catch (error) {
    if (!isDuplicateKey(error)) throw error;
  }
}

export async function unsavePost(actor: Actor, id: Types.ObjectId): Promise<void> {
  await SavedPost.deleteOne({ userId: actor.userId, postId: id });
}

export async function hidePost(actor: Actor, id: Types.ObjectId): Promise<void> {
  await loadVisiblePost(actor, id);
  try {
    await HiddenPost.create({ userId: actor.userId, postId: id });
  } catch (error) {
    if (!isDuplicateKey(error)) throw error;
  }
}

export async function unhidePost(actor: Actor, id: Types.ObjectId): Promise<void> {
  await HiddenPost.deleteOne({ userId: actor.userId, postId: id });
}

export async function sharePost(
  actor: Actor,
  id: Types.ObjectId,
  input: {
    body: string;
    visibility: CreatePostInput['visibility'];
    allowedUserIds?: string[];
  },
): Promise<PostDTO> {
  const original = await loadVisiblePost(actor, id, { allowPublicGroupRead: true });
  if (original.status !== 'published' || original.publicationState !== 'published')
    throw notFound('Post not found');
  if (original.groupId)
    throw invalid('sharedPostId', 'Group posts cannot be reshared outside the group');
  const allowedUserIds = await validateAllowedUsers(actor, input.visibility, input.allowedUserIds);
  const shared = await Post.create({
    authorId: actor.userId,
    body: input.body,
    kind: 'share',
    sharedPostId: original._id,
    visibility: input.visibility,
    allowedUserIds,
    hashtags: extractHashtags(input.body),
  });
  const updated = await Post.updateOne(
    { _id: original._id, status: 'published' },
    { $inc: { shareCount: 1 } },
  );
  if (!updated.matchedCount) {
    await Post.deleteOne({ _id: shared._id, authorId: actor.userId });
    throw notFound('Post not found');
  }
  await audit(actor, 'post.shared', shared, { sharedPostId: String(original._id) });
  const sender = await User.findById(actor.userId).select('displayName');
  await notify({
    to: [original.authorId],
    exclude: [actor.userId],
    type: 'social.post_shared',
    params: {
      who: sender?.displayName ?? 'Someone',
      link: `/community/posts/${shared._id}`,
    },
    eventKey: `post:${original._id}:shared:${shared._id}`,
  });
  return (await toPostDTOs(actor, [shared]))[0]!;
}

export async function listTrendingHashtags(): Promise<
  { tag: string; postCount: number; lastUsedAt: string }[]
> {
  const rows = await Post.aggregate<{
    _id: string;
    postCount: number;
    lastUsedAt: Date;
  }>([
    {
      $match: {
        status: 'published',
        publicationState: 'published',
        visibility: 'public',
        groupId: null,
        createdAt: { $gte: new Date(Date.now() - 30 * 86_400_000) },
        hashtags: { $exists: true, $ne: [] },
      },
    },
    { $unwind: '$hashtags' },
    { $group: { _id: '$hashtags', postCount: { $sum: 1 }, lastUsedAt: { $max: '$createdAt' } } },
    { $sort: { postCount: -1, lastUsedAt: -1, _id: 1 } },
    { $limit: 12 },
  ]);
  return rows.map((row) => ({
    tag: row._id,
    postCount: row.postCount,
    lastUsedAt: row.lastUsedAt.toISOString(),
  }));
}

export type { ContentStatus };
