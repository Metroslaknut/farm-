import type { ImagePickerAsset } from 'expo-image-picker';
import { appConfig } from '@/config/env';
import { session } from '@/auth/session';

export interface UploadedCommunityPhoto {
  key: string;
  url: string;
  mimeType: string;
}

export function communityPhotoMimeType(
  asset: Pick<ImagePickerAsset, 'mimeType' | 'fileName'>,
): string | undefined {
  if (asset.mimeType && ['image/jpeg', 'image/png', 'image/webp'].includes(asset.mimeType))
    return asset.mimeType;
  const extension = asset.fileName?.split('.').pop()?.toLowerCase();
  return extension === 'jpg' || extension === 'jpeg'
    ? 'image/jpeg'
    : extension === 'png'
      ? 'image/png'
      : extension === 'webp'
        ? 'image/webp'
        : undefined;
}

function readLocalBlob(uri: string): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.responseType = 'blob';
    request.onload = () => resolve(request.response as Blob);
    request.onerror = () => reject(new Error('Unable to read selected photo'));
    request.open('GET', uri);
    request.send();
  });
}

async function send(asset: ImagePickerAsset, token: string): Promise<UploadedCommunityPhoto> {
  if (!appConfig.apiBaseUrl) throw new Error('API is not configured');
  const blob = await readLocalBlob(asset.uri);
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open('POST', `${appConfig.apiBaseUrl}/api/v1/posts/photos`);
    request.setRequestHeader('authorization', `Bearer ${token}`);
    request.setRequestHeader(
      'content-type',
      communityPhotoMimeType(asset) ?? 'application/octet-stream',
    );
    request.onload = () => {
      if (request.status >= 200 && request.status < 300) {
        try {
          resolve(JSON.parse(request.responseText) as UploadedCommunityPhoto);
        } catch {
          reject(new Error('Invalid photo upload response'));
        }
      } else
        reject(
          Object.assign(new Error(`Photo upload failed (${request.status})`), {
            status: request.status,
          }),
        );
    };
    request.onerror = () => reject(new Error('Photo upload network error'));
    request.send(blob);
  });
}

/** Uploads through the existing author-authenticated endpoint and refreshes once on an expired access token. */
export async function uploadCommunityPhoto(
  asset: ImagePickerAsset,
): Promise<UploadedCommunityPhoto> {
  let token = session.getAccessToken();
  if (!token && (await session.refresh())) token = session.getAccessToken();
  if (!token) throw new Error('Sign in again to upload photos');
  try {
    return await send(asset, token);
  } catch (error) {
    if ((error as { status?: number }).status !== 401 || !(await session.refresh())) throw error;
    token = session.getAccessToken();
    if (!token) throw error;
    return send(asset, token);
  }
}
