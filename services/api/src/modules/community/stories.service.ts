import { Types } from 'mongoose';
import type {
  ReactionType,
  StoryDTO,
  StoryReactionResult,
  StoryViewResult,
  StoryViewerDTO,
} from '@farmplus/shared-types';
import { STORY_TTL_MS } from '@farmplus/shared-types';
import type { CreateStoryInput, StoryReplySchemaInput } from '@farmplus/validation';
import type { Actor } from '../../context';
import { HttpError, badRequest, notFound } from '../../lib/errors';
import { Follow, Media, Story, StoryReaction, StoryReply, StoryView, User } from '../../models';
import type { StoryDoc } from '../../models';
import { recordAudit } from '../../services/audit.service';
import { notify } from '../notifications/service';
import { assertMediaUrlAllowed, type MediaPolicy } from '../animals/animals.service';
import type { PhotoStorage } from '../animals/photo-storage';
import { ProviderError, type VideoProvider } from '../media/provider';
import { cachedAssetPlayback } from '../media/playback-cache';
import { loadVisiblePost } from './posts.service';
import { authorOf, authorsById, isDuplicateKey, invalid } from './shared';
import { claimCommunityStoryPhotos, releaseCommunityStoryPhotos } from './photos.service';

const PLAYBACK_TTL_SECONDS = 3600;
const MAX_STORY_LIST = 200;

const visibleFilter = async (actor: Actor | null): Promise<Record<string, unknown>> => {
  const now = new Date();
  if (!actor) return { status: 'published', expiresAt: { $gt: now }, visibility: 'public' };

  const followed = await Follow.find({ followerId: actor.userId })
    .limit(2000)
    .select('followeeId')
    .lean();
  return {
    status: 'published',
    expiresAt: { $gt: now },
    $or: [
      { visibility: 'public' },
      { authorId: actor.userId },
      { visibility: 'followers', authorId: { $in: followed.map((item) => item.followeeId) } },
      { visibility: 'custom', allowedUserIds: actor.userId },
    ],
  };
};

async function loadVisibleStory(actor: Actor, id: Types.ObjectId): Promise<StoryDoc> {
  const story = await Story.findOne({ _id: id, ...(await visibleFilter(actor)) });
  if (!story) throw notFound('Story not found');
  return story;
}

async function toStoryDTOs(
  actor: Actor | null,
  stories: StoryDoc[],
  video: VideoProvider,
): Promise<StoryDTO[]> {
  if (!stories.length) return [];
  const videoIds = stories.flatMap((story) =>
    story.items.flatMap((item) => (item.mediaId ? [item.mediaId] : [])),
  );
  const videos = await Media.find({
    _id: { $in: videoIds },
    status: 'published',
    'processing.state': 'ready',
  })
    .select('_id providerAssetId')
    .lean();
  const videosById = new Map(videos.map((media) => [String(media._id), media]));
  const availableStories = stories.filter((story) =>
    story.items.every(
      (item) => !item.mediaId || videosById.get(String(item.mediaId))?.providerAssetId,
    ),
  );
  if (!availableStories.length) return [];
  const availableIds = availableStories.map((story) => story._id);
  const [authors, views, reactions] = await Promise.all([
    authorsById(availableStories.map((story) => story.authorId)),
    actor
      ? StoryView.find({ storyId: { $in: availableIds }, userId: actor.userId })
          .select('storyId')
          .lean()
      : Promise.resolve([]),
    actor
      ? StoryReaction.find({ storyId: { $in: availableIds }, userId: actor.userId })
          .select('storyId type')
          .lean()
      : Promise.resolve([]),
  ]);
  const seen = new Set(views.map((view) => String(view.storyId)));
  const reactionByStory = new Map(
    reactions.map((reaction) => [String(reaction.storyId), reaction.type]),
  );
  return Promise.all(
    availableStories.map(async (story) => {
      const isAuthor = Boolean(actor && String(story.authorId) === actor.userId);
      const items = await Promise.all(
        story.items.map(async (item) => {
          let url = item.url ?? '';
          let processingState: 'ready' | undefined;
          if (item.mediaId) {
            const media = videosById.get(String(item.mediaId));
            if (!media?.providerAssetId) throw notFound('Story not found');
            try {
              const playback = await cachedAssetPlayback(
                video,
                media.providerAssetId,
                PLAYBACK_TTL_SECONDS,
              );
              url = playback.url;
              processingState = 'ready';
            } catch (error) {
              if (error instanceof ProviderError)
                throw new HttpError(
                  502,
                  'PROVIDER_UNAVAILABLE',
                  'Story playback is unavailable, try again shortly',
                );
              throw error;
            }
          }
          return {
            id: String(item._id),
            kind: item.kind,
            url,
            ...(item.mediaId ? { mediaId: String(item.mediaId), processingState } : {}),
            mimeType: item.mimeType ?? null,
            caption: item.caption ?? null,
            textOverlay: item.textOverlay
              ? {
                  text: item.textOverlay.text,
                  ...(item.textOverlay.color ? { color: item.textOverlay.color } : {}),
                  ...(item.textOverlay.background
                    ? { background: item.textOverlay.background }
                    : {}),
                  ...(item.textOverlay.position ? { position: item.textOverlay.position } : {}),
                }
              : null,
            musicTitle: item.musicTitle ?? null,
            stickers: item.stickers,
            durationSeconds: item.durationSeconds,
          };
        }),
      );
      const reactionType = reactionByStory.get(String(story._id));
      return {
        id: String(story._id),
        author: authorOf(authors, story.authorId),
        items,
        visibility: story.visibility,
        status: story.status,
        createdAt: story.createdAt.toISOString(),
        expiresAt: story.expiresAt.toISOString(),
        viewCount: story.viewCount,
        reactionCount: story.reactionCount,
        viewer: {
          viewed: seen.has(String(story._id)),
          isAuthor,
          reacted: Boolean(reactionType),
          reactionType: reactionType ?? null,
        },
      };
    }),
  );
}

export async function listStories(
  actor: Actor | null,
  video: VideoProvider,
): Promise<{ items: StoryDTO[] }> {
  const stories = await Story.find(await visibleFilter(actor))
    .sort({ createdAt: -1, _id: -1 })
    .limit(MAX_STORY_LIST);
  return { items: await toStoryDTOs(actor, stories, video) };
}

export async function getStory(
  actor: Actor,
  id: Types.ObjectId,
  video: VideoProvider,
): Promise<{ story: StoryDTO }> {
  const story = await loadVisibleStory(actor, id);
  const dto = (await toStoryDTOs(actor, [story], video))[0];
  if (!dto) throw notFound('Story not found');
  return { story: dto };
}

export async function createStory(
  actor: Actor,
  input: CreateStoryInput,
  policy: MediaPolicy,
  photos: PhotoStorage | null,
  video: VideoProvider,
): Promise<{ story: StoryDTO }> {
  const allowedUserIds = [...new Set(input.allowedUserIds ?? [])];
  if (input.visibility === 'custom') {
    if (!allowedUserIds.length) throw invalid('allowedUserIds', 'Choose at least one person');
    const activeCount = await User.countDocuments({
      _id: { $in: allowedUserIds },
      status: 'active',
    });
    if (activeCount !== allowedUserIds.length)
      throw invalid('allowedUserIds', 'One or more selected users are unavailable');
  }
  if (input.sharedPostId) await loadVisiblePost(actor, new Types.ObjectId(input.sharedPostId));

  const photoKeys = input.items.flatMap((item) => (item.photoKey ? [item.photoKey] : []));
  const mediaIds = input.items.flatMap((item) => (item.mediaId ? [item.mediaId] : []));
  if (new Set(mediaIds).size !== mediaIds.length)
    throw invalid('items', 'A video cannot be attached more than once');
  for (const [index, item] of input.items.entries()) {
    if (item.url) assertMediaUrlAllowed(item.url, policy);
    if (item.kind === 'video' && item.mediaId && item.durationSeconds > 60)
      throw invalid(`items.${index}.durationSeconds`, 'Story videos can be at most 60 seconds');
  }

  const media = await Media.find({
    _id: { $in: mediaIds },
    ownerId: actor.userId,
    status: 'published',
    'processing.state': 'ready',
  }).select('_id');
  if (media.length !== mediaIds.length) throw notFound('Story video not found');

  const now = new Date();
  const expiresAt = new Date(now.getTime() + STORY_TTL_MS);
  const id = new Types.ObjectId();
  const claimed = await claimCommunityStoryPhotos(actor, id, photoKeys, expiresAt, photos);
  try {
    const story = await Story.create({
      _id: id,
      authorId: actor.userId,
      items: input.items.map((item) => ({
        kind: item.kind,
        url: item.photoKey ? claimed.get(item.photoKey)?.url : item.url,
        mediaId: item.mediaId,
        photoKey: item.photoKey,
        mimeType: item.photoKey ? claimed.get(item.photoKey)?.mimeType : item.mimeType,
        caption: item.caption,
        textOverlay: item.textOverlay,
        musicTitle: item.musicTitle,
        stickers: item.stickers,
        durationSeconds: item.durationSeconds,
      })),
      visibility: input.visibility,
      allowedUserIds,
      sharedPostId: input.sharedPostId,
      expiresAt,
    });
    await recordAudit({
      actorId: actor.userId,
      action: 'story.created',
      targetType: 'story',
      targetId: story._id,
      metadata: {
        items: story.items.length,
        mediaTypes: [...new Set(story.items.map((item) => item.kind))],
      },
      ip: actor.ip,
    });
    return { story: (await toStoryDTOs(actor, [story], video))[0]! };
  } catch (error) {
    await Story.deleteOne({ _id: id, authorId: actor.userId });
    await releaseCommunityStoryPhotos(id);
    throw error;
  }
}

export async function markStoryViewed(actor: Actor, id: Types.ObjectId): Promise<StoryViewResult> {
  const story = await loadVisibleStory(actor, id);
  if (String(story.authorId) === actor.userId) return { viewed: false, viewCount: story.viewCount };
  try {
    await StoryView.create({ storyId: id, userId: actor.userId });
  } catch (error) {
    if (!isDuplicateKey(error)) throw error;
    return { viewed: false, viewCount: story.viewCount };
  }
  const updated = await Story.findByIdAndUpdate(
    id,
    { $inc: { viewCount: 1 } },
    { returnDocument: 'after' },
  );
  return { viewed: true, viewCount: updated?.viewCount ?? story.viewCount + 1 };
}

export async function reactToStory(
  actor: Actor,
  id: Types.ObjectId,
  type: ReactionType,
): Promise<StoryReactionResult> {
  const story = await loadVisibleStory(actor, id);
  if (String(story.authorId) === actor.userId)
    throw badRequest('You cannot react to your own story', 'CANNOT_REACT_TO_OWN_CONTENT');
  const prior = await StoryReaction.findOneAndUpdate(
    { storyId: id, userId: actor.userId },
    { $set: { type } },
    { returnDocument: 'before' },
  );
  if (prior) return { reacted: true, type, reactionCount: story.reactionCount };
  try {
    await StoryReaction.create({ storyId: id, userId: actor.userId, type });
  } catch (error) {
    if (!isDuplicateKey(error)) throw error;
    return { reacted: true, type, reactionCount: story.reactionCount };
  }
  const updated = await Story.findByIdAndUpdate(
    id,
    { $inc: { reactionCount: 1 } },
    { returnDocument: 'after' },
  );
  const sender = await User.findById(actor.userId).select('displayName');
  await notify({
    to: [story.authorId],
    exclude: [actor.userId],
    type: 'social.story_reacted',
    params: {
      who: sender?.displayName ?? 'Someone',
      link: `/community/stories/${id}`,
    },
    eventKey: `story:${id}:reaction:${actor.userId}`,
  });
  return { reacted: true, type, reactionCount: updated?.reactionCount ?? story.reactionCount + 1 };
}

export async function unreactToStory(
  actor: Actor,
  id: Types.ObjectId,
): Promise<StoryReactionResult> {
  await loadVisibleStory(actor, id);
  const removed = await StoryReaction.findOneAndDelete({ storyId: id, userId: actor.userId });
  if (!removed) {
    const story = await Story.findById(id).select('reactionCount');
    return { reacted: false, type: null, reactionCount: story?.reactionCount ?? 0 };
  }
  const updated = await Story.findByIdAndUpdate(
    id,
    { $inc: { reactionCount: -1 } },
    { returnDocument: 'after' },
  );
  return { reacted: false, type: null, reactionCount: Math.max(0, updated?.reactionCount ?? 0) };
}

export async function listStoryViewers(
  actor: Actor,
  id: Types.ObjectId,
): Promise<{ items: StoryViewerDTO[] }> {
  const story = await loadVisibleStory(actor, id);
  if (String(story.authorId) !== actor.userId) throw notFound('Story not found');
  const views = await StoryView.find({ storyId: id }).sort({ viewedAt: -1 }).limit(200).lean();
  const users = await User.find({
    _id: { $in: views.map((view) => view.userId) },
    status: 'active',
  })
    .select('displayName avatarUrl')
    .lean();
  const byId = new Map(users.map((user) => [String(user._id), user]));
  return {
    items: views.flatMap((view) => {
      const user = byId.get(String(view.userId));
      return user
        ? [
            {
              id: String(view.userId),
              name: user.displayName,
              avatarUrl: user.avatarUrl ?? null,
              viewedAt: view.viewedAt.toISOString(),
            },
          ]
        : [];
    }),
  };
}

export async function replyToStory(
  actor: Actor,
  id: Types.ObjectId,
  input: StoryReplySchemaInput,
): Promise<{ reply: { id: string; body: string; createdAt: string } }> {
  const story = await loadVisibleStory(actor, id);
  if (String(story.authorId) === actor.userId)
    throw badRequest('You cannot reply to your own story', 'CANNOT_REPLY_TO_OWN_CONTENT');
  const reply = await StoryReply.create({
    storyId: id,
    authorId: story.authorId,
    senderId: actor.userId,
    body: input.body,
  });
  const sender = await User.findById(actor.userId).select('displayName');
  await notify({
    to: [story.authorId],
    exclude: [actor.userId],
    type: 'social.story_replied',
    params: {
      who: sender?.displayName ?? 'Someone',
      link: `/community/stories/${id}`,
    },
    eventKey: `story:${id}:reply:${reply._id}`,
  });
  return {
    reply: {
      id: String(reply._id),
      body: reply.body,
      createdAt: reply.createdAt.toISOString(),
    },
  };
}

export async function deleteStory(actor: Actor, id: Types.ObjectId): Promise<void> {
  const story = await Story.findOne({
    _id: id,
    authorId: actor.userId,
    status: { $ne: 'deleted' },
  });
  if (!story) throw notFound('Story not found');
  story.status = 'deleted';
  story.deletedAt = new Date();
  story.moderation.push({
    at: new Date(),
    by: actor.userId as unknown as Types.ObjectId,
    action: 'author_deleted',
    from: 'published',
    to: 'deleted',
  });
  await story.save();
  await releaseCommunityStoryPhotos(id);
  await recordAudit({
    actorId: actor.userId,
    action: 'story.deleted',
    targetType: 'story',
    targetId: id,
    ip: actor.ip,
  });
}
