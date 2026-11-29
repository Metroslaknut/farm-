import { Types } from 'mongoose';
import type { ContentStatus, CursorPage, PostDTO, PostMedia } from '@farmplus/shared-types';
import type { CreatePostInput, UpdatePostInput } from '@farmplus/validation';
import type { Actor } from '../../context';
import { conflict, notFound } from '../../lib/errors';
import { Follow, LiveSession, Media, Post, type PostDoc } from '../../models';
import { recordAudit } from '../../services/audit.service';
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

const TRENDING_DAYS = 7;
const MAX_FOLLOWEES_IN_FEED = 2000;
const MAX_EDIT_HISTORY = 10;

// ---------------------------------------------------------------------------
// Visibility: ONE place decides who may see a post. Everything else (feed, by id, comments, reactions, reports)
// goes through `loadVisiblePost`, so a hidden/private post cannot leak through a side door.
// ---------------------------------------------------------------------------
export async function loadVisiblePost(actor: Actor, postId: Types.ObjectId): Promise<PostDoc> {
  const post = await Post.findById(postId);
  if (!post || post.status === 'deleted') throw notFound('Post not found');
  const isAuthor = String(post.authorId) === actor.userId;
  if (isAuthor) return post; // authors always see their own (also when moderated, with a notice)
  if (post.status !== 'published' || post.publicationState !== 'published')
    throw notFound('Post not found');
  if (post.visibility === 'public') return post;
  if (post.visibility === 'followers') {
    const follows = await Follow.exists({ followerId: actor.userId, followeeId: post.authorId });
    if (follows) return post;
  }
  throw notFound('Post not found'); // private, or followers-only to a non-follower: indistinguishable from missing
}

export async function toPostDTOs(actor: Actor | null, posts: PostDoc[]): Promise<PostDTO[]> {
  const videoIds = posts
    .flatMap((p) => p.media.map((m) => m.mediaId))
    .filter((id): id is Types.ObjectId => Boolean(id));
  const liveIds = posts
    .map((p) => p.liveSessionId)
    .filter((id): id is Types.ObjectId => Boolean(id));
  const [authors, reacted, followed, attachedVideos, lives] = await Promise.all([
    authorsById(posts.map((p) => p.authorId)),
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
  ]);
  const videoById = new Map(attachedVideos.map((m) => [String(m._id), m]));
  const liveById = new Map(lives.map((l) => [String(l._id), l]));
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
      media,
      visibility: p.visibility,
      status: p.status,
      reactionCount: p.reactionCount,
      commentCount: p.commentCount,
      createdAt: p.createdAt.toISOString(),
      editedAt: p.editedAt?.toISOString() ?? null,
      viewer: {
        reacted: reacted.has(String(p._id)),
        isAuthor,
        followsAuthor: followed.has(String(p.authorId)),
      },
      ...(notice ? { moderationNotice: notice } : {}),
    };
  });
}

/** Public, read-only feed. Guests receive only published public posts and no viewer-specific state. */
export async function listPublicFeed(
  actor: Actor | null,
  query: Pick<FeedQuery, 'cursor' | 'limit' | 'sort'>,
): Promise<CursorPage<PostDTO>> {
  const and: Record<string, unknown>[] = [
    { status: 'published', visibility: 'public', publicationState: 'published' },
  ];
  const cursor = decodeCursor(query.cursor);
  let sort: Record<string, 1 | -1>;
  if (query.sort === 'trending') {
    and.push({ createdAt: { $gte: new Date(Date.now() - TRENDING_DAYS * 86_400_000) } });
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
  const rows = await Post.find({ $and: and })
    .sort(sort)
    .limit(query.limit + 1);
  const page = rows.slice(0, query.limit);
  const last = page[page.length - 1];
  const nextCursor =
    rows.length > query.limit && last
      ? encodeCursor(
          query.sort === 'trending' ? last.engagement : last.createdAt.getTime(),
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

// ---------------------------------------------------------------------------
// Create / read / update / delete
// ---------------------------------------------------------------------------
export async function createPost(
  actor: Actor,
  input: CreatePostInput,
  policy: MediaPolicy,
  photos: PhotoStorage | null = null,
): Promise<PostDTO> {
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
      kind: 'standard',
      publicationState,
      media: input.media.map((m) => ({
        kind: m.kind,
        url: m.photoKey ? claimed.get(m.photoKey)?.url : m.url,
        mediaId: m.mediaId,
        photoKey: m.photoKey,
        mimeType: m.photoKey ? claimed.get(m.photoKey)?.mimeType : m.mimeType,
        caption: m.caption ?? null,
      })),
      visibility: input.visibility,
    });
    await audit(actor, 'post.created', post, {
      media: post.media.length,
      mediaTypes: [...new Set(post.media.map((m) => m.kind))],
    });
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
  return (await toPostDTOs(actor, [await loadVisiblePost(actor, id)]))[0]!;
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
  if (body.length === 0 && media.length === 0)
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
  if (!bodyChanged && !mediaChanged && !visibilityChanged) return getPost(actor, id);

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
  });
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
  scope: 'all' | 'following';
  sort: 'recent' | 'trending';
  authorId?: string | undefined;
}

export async function listFeed(actor: Actor, query: FeedQuery): Promise<CursorPage<PostDTO>> {
  const me = actor.userId;
  const and: Record<string, unknown>[] = [];
  const own = query.authorId === me;

  if (query.authorId) {
    and.push({ authorId: query.authorId });
    if (own) {
      // Your own profile also shows what a moderator hid, so you know about it.
      and.push({ status: { $in: ['published', 'hidden', 'removed'] } });
      and.push({ publicationState: { $in: ['published', 'processing', 'failed'] } });
    } else {
      and.push({ status: 'published' });
      and.push({ publicationState: 'published' });
      const follows = await Follow.exists({ followerId: me, followeeId: query.authorId });
      and.push({ visibility: follows ? { $in: ['public', 'followers'] } : 'public' });
    }
  } else {
    and.push({ status: 'published' });
    and.push({ publicationState: 'published' });
    const follows = await Follow.find({ followerId: me })
      .sort({ _id: -1 })
      .limit(MAX_FOLLOWEES_IN_FEED)
      .select('followeeId');
    const followeeIds = follows.map((f) => f.followeeId);
    if (query.scope === 'following') {
      and.push({ authorId: { $in: [...followeeIds, me] } });
    }
    and.push({
      $or: [
        { visibility: 'public' },
        { authorId: me },
        { visibility: 'followers', authorId: { $in: followeeIds } },
      ],
    });
  }

  const cursor = decodeCursor(query.cursor);
  let sort: Record<string, 1 | -1>;
  if (query.sort === 'trending') {
    and.push({ createdAt: { $gte: new Date(Date.now() - TRENDING_DAYS * 86_400_000) } });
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

  const rows = await Post.find({ $and: and })
    .sort(sort)
    .limit(query.limit + 1);
  const page = rows.slice(0, query.limit);
  const last = page[page.length - 1];
  const nextCursor =
    rows.length > query.limit && last
      ? encodeCursor(
          query.sort === 'trending' ? last.engagement : last.createdAt.getTime(),
          last._id,
        )
      : undefined;
  return { items: await toPostDTOs(actor, page), ...(nextCursor ? { nextCursor } : {}) };
}

export type { ContentStatus };
