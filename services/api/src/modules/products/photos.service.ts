import { randomBytes } from 'node:crypto';
import type { Types } from 'mongoose';
import type { Actor } from '../../context';
import { HttpError, notFound } from '../../lib/errors';
import { AnimalPhoto } from '../../models';
import { PHOTO_MAX_BYTES, PHOTO_PATH, sniffImageType } from '../animals/animals.service';
import type { PhotoStorage } from '../animals/photo-storage';
import { assertFarmActive, requireFarmPermission, type FarmAccess } from '../farms/farm-access';

/**
 * Product photos uploaded from the seller's device. The browser already shrank them to WebP/JPEG in two sizes
 * (800 px for the page, 400 px for cards); each size is one upload. They are stored like animal photos (database or
 * R2, `animal_photos`), under the farm, and stay temporary until a product of that farm claims them.
 */
const TEMP_TTL_MS = 24 * 60 * 60_000;

const urlOf = (key: string, photos: PhotoStorage | null) =>
  photos ? photos.urlFor(key) : `${PHOTO_PATH}${key}`;

/** The storage key behind a URL this API serves (database path or bucket URL); null for an external link. */
export function storedPhotoKey(url: string, photos: PhotoStorage | null): string | null {
  if (url.startsWith(PHOTO_PATH)) {
    const key = url.slice(PHOTO_PATH.length);
    return /^[0-9a-f]{48}$/.test(key) ? key : null;
  }
  return photos?.keyOf(url) ?? null;
}

export async function uploadProductPhoto(
  actor: Actor,
  access: FarmAccess,
  bytes: Buffer,
  photos: PhotoStorage | null,
): Promise<{ url: string; mimeType: string }> {
  requireFarmPermission(access, 'listings.manage');
  assertFarmActive(access);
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
      farmId: access.farm._id,
      uploadedBy: actor.userId,
      mimeType,
      sizeBytes: bytes.length,
      storage: photos ? 'r2' : 'database',
      ...(photos ? {} : { data: bytes }),
      productId: null,
      productExpiresAt: new Date(Date.now() + TEMP_TTL_MS),
    });
  } catch (error) {
    await photos?.remove(key).catch(() => undefined);
    throw error;
  }
  return { url: urlOf(key, photos), mimeType };
}

/**
 * Every stored-photo URL a product refers to must be an upload of THIS farm that is either still unclaimed or already
 * this product's (a farm cannot borrow another farm's or another product's upload). External links are not checked here.
 * Call before saving; `claimProductPhotos` after.
 */
export async function assertProductPhotosUsable(
  access: FarmAccess,
  productId: Types.ObjectId | null,
  urls: string[],
  photos: PhotoStorage | null,
): Promise<string[]> {
  const keys = [...new Set(urls.map((u) => storedPhotoKey(u, photos)).filter((k) => k !== null))];
  if (keys.length === 0) return keys;
  const usable = await AnimalPhoto.countDocuments({
    key: { $in: keys },
    farmId: access.farm._id,
    $or: [
      { productId: null, productExpiresAt: { $gt: new Date() } },
      ...(productId ? [{ productId }] : []),
    ],
  });
  if (usable !== keys.length) throw notFound('Uploaded photo not found');
  return keys;
}

/** Attach the product's uploads to it and release (expire now) the uploads it no longer uses. */
export async function claimProductPhotos(
  access: FarmAccess,
  productId: Types.ObjectId,
  keys: string[],
): Promise<void> {
  const farmId = access.farm._id;
  await AnimalPhoto.updateMany(
    { key: { $in: keys }, farmId, $or: [{ productId: null }, { productId }] },
    { $set: { productId }, $unset: { productExpiresAt: 1 } },
  );
  await AnimalPhoto.updateMany(
    { farmId, productId, key: { $nin: keys } },
    { $set: { productId: null, productExpiresAt: new Date() } },
  );
}
