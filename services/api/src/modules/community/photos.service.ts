import { randomBytes } from 'node:crypto';
import type { Types } from 'mongoose';
import type { Actor } from '../../context';
import { HttpError, notFound } from '../../lib/errors';
import { AnimalPhoto } from '../../models';
import { PHOTO_MAX_BYTES, sniffImageType } from '../animals/animals.service';
import type { PhotoStorage } from '../animals/photo-storage';

const TEMP_TTL_MS = 24 * 60 * 60_000;

/** Store an author-owned image using the existing photo storage adapter; unattached files expire after a day. */
export async function uploadCommunityPhoto(
  actor: Actor,
  bytes: Buffer,
  photos: PhotoStorage | null,
): Promise<{ key: string; url: string; mimeType: string }> {
  if (!bytes.length) throw new HttpError(400, 'EMPTY_FILE', 'The file is empty');
  if (bytes.length > PHOTO_MAX_BYTES)
    throw new HttpError(413, 'FILE_TOO_LARGE', 'The photo is too large');
  const mimeType = sniffImageType(bytes);
  if (!mimeType)
    throw new HttpError(
      415,
      'UNSUPPORTED_MEDIA_TYPE',
      'Only JPEG, PNG or WebP photos are accepted',
    );
  const key = randomBytes(24).toString('hex');
  if (photos) await photos.put(key, bytes, mimeType);
  try {
    await AnimalPhoto.create({
      key,
      uploadedBy: actor.userId,
      mimeType,
      sizeBytes: bytes.length,
      storage: photos ? 'r2' : 'database',
      ...(photos ? {} : { data: bytes }),
      communityPostId: null,
      communityExpiresAt: new Date(Date.now() + TEMP_TTL_MS),
    });
  } catch (error) {
    await photos?.remove(key).catch(() => undefined);
    throw error;
  }
  return {
    key,
    url: photos?.urlFor(key) ?? `/api/v1/animal-photos/${key}`,
    mimeType,
  };
}

/** Claim temporary photos for a new post. Keys cannot be attached by another author or reused by another post. */
export async function claimCommunityPhotos(
  actor: Actor,
  postId: Types.ObjectId,
  keys: string[],
  photos: PhotoStorage | null,
): Promise<Map<string, { url: string; mimeType: string }>> {
  if (!keys.length) return new Map();
  if (new Set(keys).size !== keys.length)
    throw new HttpError(400, 'DUPLICATE_MEDIA', 'A photo is attached twice');
  const rows = await AnimalPhoto.find({
    key: { $in: keys },
    uploadedBy: actor.userId,
    communityExpiresAt: { $gt: new Date() },
    communityPostId: null,
  }).select('key mimeType storage');
  if (rows.length !== new Set(keys).size) throw notFound('Uploaded photo not found');
  const res = await AnimalPhoto.updateMany(
    { _id: { $in: rows.map((r) => r._id) }, communityPostId: null },
    { $set: { communityPostId: postId }, $unset: { communityExpiresAt: 1 } },
  );
  if (res.modifiedCount !== rows.length) {
    await AnimalPhoto.updateMany(
      { _id: { $in: rows.map((r) => r._id) }, communityPostId: postId },
      { $set: { communityPostId: null, communityExpiresAt: new Date(Date.now() + TEMP_TTL_MS) } },
    );
    throw notFound('Uploaded photo not found');
  }
  return new Map(
    rows.map((r) => [
      r.key,
      {
        url: photos?.urlFor(r.key) ?? `/api/v1/animal-photos/${r.key}`,
        mimeType: r.mimeType,
      },
    ]),
  );
}

/** Claim temporary community uploads for an ephemeral story until the story expires. */
export async function claimCommunityStoryPhotos(
  actor: Actor,
  storyId: Types.ObjectId,
  keys: string[],
  expiresAt: Date,
  photos: PhotoStorage | null,
): Promise<Map<string, { url: string; mimeType: string }>> {
  if (!keys.length) return new Map();
  if (new Set(keys).size !== keys.length)
    throw new HttpError(400, 'DUPLICATE_MEDIA', 'A photo is attached twice');
  const rows = await AnimalPhoto.find({
    key: { $in: keys },
    uploadedBy: actor.userId,
    communityExpiresAt: { $gt: new Date() },
    communityPostId: null,
    communityStoryId: null,
  }).select('key mimeType storage');
  if (rows.length !== keys.length) throw notFound('Uploaded photo not found');
  const result = await AnimalPhoto.updateMany(
    {
      _id: { $in: rows.map((row) => row._id) },
      communityPostId: null,
      communityStoryId: null,
    },
    { $set: { communityStoryId: storyId, communityExpiresAt: expiresAt } },
  );
  if (result.modifiedCount !== rows.length) {
    await AnimalPhoto.updateMany(
      { _id: { $in: rows.map((row) => row._id) }, communityStoryId: storyId },
      { $set: { communityStoryId: null, communityExpiresAt: new Date(Date.now() + TEMP_TTL_MS) } },
    );
    throw notFound('Uploaded photo not found');
  }
  return new Map(
    rows.map((row) => [
      row.key,
      {
        url: photos?.urlFor(row.key) ?? `/api/v1/animal-photos/${row.key}`,
        mimeType: row.mimeType,
      },
    ]),
  );
}

export async function releaseCommunityStoryPhotos(storyId: Types.ObjectId): Promise<void> {
  await AnimalPhoto.updateMany(
    { communityStoryId: storyId },
    { $set: { communityStoryId: null, communityExpiresAt: new Date() } },
  );
}

export async function releaseCommunityPhotos(postId: Types.ObjectId): Promise<void> {
  await AnimalPhoto.updateMany(
    { communityPostId: postId },
    { $set: { communityPostId: null, communityExpiresAt: new Date(Date.now() + TEMP_TTL_MS) } },
  );
}

export async function removeCommunityPhoto(
  actor: Actor,
  key: string,
  photos: PhotoStorage | null,
): Promise<void> {
  const row = await AnimalPhoto.findOneAndDelete({
    key,
    uploadedBy: actor.userId,
    communityExpiresAt: { $gt: new Date() },
    communityPostId: null,
  }).select('storage');
  if (!row) throw notFound('Uploaded photo not found');
  if (row.storage === 'r2') await photos?.remove(key);
}

export async function deletePostCommunityPhotos(
  postId: Types.ObjectId,
  photos: PhotoStorage | null,
): Promise<void> {
  const rows = await AnimalPhoto.find({ communityPostId: postId }).select('key storage');
  await AnimalPhoto.deleteMany({ communityPostId: postId });
  await Promise.all(
    rows.filter((r) => r.storage === 'r2').map((r) => photos?.remove(r.key).catch(() => undefined)),
  );
}

export async function removeDetachedCommunityPhotos(
  postId: Types.ObjectId,
  retainedKeys: string[],
  photos: PhotoStorage | null,
): Promise<void> {
  const rows = await AnimalPhoto.find({
    communityPostId: postId,
    key: { $nin: retainedKeys },
  }).select('key storage');
  for (const row of rows) {
    if (row.storage === 'r2') {
      if (!photos) continue;
      try {
        await photos.remove(row.key);
      } catch {
        continue;
      }
    }
    await AnimalPhoto.deleteOne({ _id: row._id, communityPostId: postId });
  }
}
