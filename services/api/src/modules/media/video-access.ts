import type { Types } from 'mongoose';
import type { Actor } from '../../context';
import { notFound } from '../../lib/errors';
import { Follow, Media, Post, type MediaDoc } from '../../models';
import { visiblePostForUser } from '../community/posts.service';

/** True when `viewerId` may see a published video of `ownerId` with this visibility. */
export async function mayViewVisibility(
  viewerId: string,
  ownerId: Types.ObjectId,
  visibility: 'public' | 'followers' | 'private',
): Promise<boolean> {
  if (visibility === 'public') return true;
  if (visibility === 'followers')
    return Boolean(await Follow.exists({ followerId: viewerId, followeeId: ownerId }));
  return false;
}

/**
 * ONE place decides who may see a video. The creator always sees their own (with processing/moderation state);
 * everyone else needs: published, finished processing, and the visibility rule. Anything else is a plain 404.
 */
export async function loadVisibleVideo(actor: Actor, id: Types.ObjectId): Promise<MediaDoc> {
  const video = await visibleVideoForUser(actor.userId, id);
  if (!video) throw notFound('Video not found');
  return video;
}

/** Reuses video and attached-post visibility rules for notification recipients. */
export async function visibleVideoForUser(
  viewerId: string,
  id: Types.ObjectId,
): Promise<MediaDoc | null> {
  const video = await Media.findById(id);
  if (!video || video.status === 'deleted') return null;
  if (String(video.ownerId) === viewerId) return video;
  if (video.status !== 'published' || video.processing.state !== 'ready') return null;
  if (!(await mayViewVisibility(viewerId, video.ownerId, video.visibility))) return null;
  const post = await Post.findOne({ 'media.mediaId': video._id }).select('_id');
  if (post && !(await visiblePostForUser(viewerId, post._id))) return null;
  return video;
}

/** Comments/likes are open only on a published video that finished processing. */
export const isVideoOpen = (video: Pick<MediaDoc, 'status' | 'processing'>): boolean =>
  video.status === 'published' && video.processing.state === 'ready';
