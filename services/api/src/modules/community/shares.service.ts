import type { Types } from 'mongoose';
import type { PostDTO, SharePlatform } from '@farmplus/shared-types';
import type { Actor } from '../../context';
import { notFound } from '../../lib/errors';
import { Post, PostShare } from '../../models';
import { loadPublicPost, loadVisiblePost, toPostDTOs } from './posts.service';
import { isDuplicateKey } from './shared';

/**
 * A shared link's landing page and the web Worker's link preview: a post anyone may read (published, public, outside
 * groups). Everything else is 404, like a post that does not exist, so nothing about it leaks.
 */
export async function getPublicPost(actor: Actor | null, id: Types.ObjectId): Promise<PostDTO> {
  const [post] = await toPostDTOs(actor, [await loadPublicPost(id)]);
  if (!post) throw notFound('Post not found');
  return post;
}

/**
 * The share sheet reports where a signed-in user shared a post. `shareCount` goes up once per (user, post, platform,
 * UTC day): repeating the same share adds nothing (`counted: false`). Guests are not counted.
 */
export async function recordShare(
  actor: Actor,
  id: Types.ObjectId,
  platform: SharePlatform,
): Promise<{ counted: boolean; shareCount: number }> {
  const post = await loadVisiblePost(actor, id);
  if (post.status !== 'published' || post.publicationState !== 'published')
    throw notFound('Post not found');
  const day = new Date().toISOString().slice(0, 10);
  try {
    await PostShare.create({ postId: id, userId: actor.userId, platform, day });
  } catch (error) {
    if (!isDuplicateKey(error)) throw error;
    return { counted: false, shareCount: post.shareCount };
  }
  const updated = await Post.findByIdAndUpdate(id, { $inc: { shareCount: 1 } }, { new: true })
    .select('shareCount')
    .lean();
  return { counted: true, shareCount: updated?.shareCount ?? post.shareCount + 1 };
}
