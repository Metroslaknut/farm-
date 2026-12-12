import { useId, useRef, useState } from 'react';
import { PRODUCT_LIMITS } from '@farmplus/shared-types';
import { api } from '../../api';
import { Alert, Button, TextField } from '../../components/ui';
import { errorMessage } from '../../lib/format';
import { ACCEPTED_IMAGE_TYPES, productPhotoVariants } from '../../lib/imageVariants';
import { useShopT } from './common';
import { ProductImage } from './ProductImage';

/** Photos uploaded to the API are stored as this path; everything else is an https link typed by the seller. */
export const isUploadedPhoto = (url: string) => url.startsWith('/api/v1/animal-photos/');

/**
 * The product form's photos: https links (as before) and photos uploaded from this device. Each upload is shrunk in
 * the browser to an 800 px and a 400 px copy (WebP, or JPEG where WebP cannot be encoded) and both are uploaded;
 * `thumbs` maps the 800 px URL to its 400 px copy.
 */
export function ProductPhotosField({
  farmId,
  photos,
  thumbs,
  onChange,
  error,
}: {
  farmId: string;
  photos: string[];
  thumbs: Record<string, string>;
  onChange: (photos: string[], thumbs: Record<string, string>) => void;
  error?: string | undefined;
}) {
  const t = useShopT();
  const input = useRef<HTMLInputElement>(null);
  const inputId = useId();
  const [busy, setBusy] = useState<{ done: number; total: number } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const used = photos.filter((u) => u.trim()).length;
  const room = PRODUCT_LIMITS.photos - used;

  const upload = async (files: File[]) => {
    setFailed(null);
    const chosen = files.filter((f) => ACCEPTED_IMAGE_TYPES.includes(f.type)).slice(0, room);
    if (chosen.length < files.length)
      setFailed(t('form.photoSkipped', { max: PRODUCT_LIMITS.photos }));
    const links = photos.filter((u) => u.trim());
    const nextThumbs = { ...thumbs };
    try {
      for (const [i, file] of chosen.entries()) {
        setBusy({ done: i + 1, total: chosen.length });
        const { large, small } = await productPhotoVariants(file);
        const send = (body: Blob) =>
          api.request<{ url: string }>('POST', `/farms/${farmId}/products/photos`, { body });
        const big = await send(large);
        const thumb = await send(small);
        links.push(big.url);
        nextThumbs[big.url] = thumb.url;
        onChange([...links], { ...nextThumbs });
      }
    } catch (e) {
      setFailed(t('form.photoUploadFailed', { error: errorMessage(e) }));
    } finally {
      setBusy(null);
      if (input.current) input.current.value = '';
    }
  };

  const remove = (i: number) => {
    const url = photos[i]!;
    const rest = { ...thumbs };
    delete rest[url];
    const next = photos.filter((_, j) => j !== i);
    onChange(next.length ? next : [''], rest);
  };

  return (
    <>
      {photos.map((u, i) =>
        isUploadedPhoto(u) ? (
          <div
            key={u}
            className="ds-row"
            style={{ alignItems: 'center', marginBottom: 'var(--ds-space-3)' }}
          >
            <ProductImage
              photo={{ url: u, ...(thumbs[u] ? { thumbUrl: thumbs[u] } : {}) }}
              alt={t('form.uploadedPhoto', { n: i + 1 })}
              sizes="120px"
              style={{ width: 120 }}
            />
            <Button size="sm" onClick={() => remove(i)}>
              {t('form.remove')}
            </Button>
          </div>
        ) : (
          <TextField
            key={i}
            label={t('form.photoLink', { n: i + 1 })}
            value={u}
            onChange={(e) =>
              onChange(
                photos.map((x, j) => (j === i ? e.target.value : x)),
                thumbs,
              )
            }
          />
        ),
      )}
      {error && <Alert tone="danger">{error}</Alert>}
      {failed && <Alert tone="danger">{failed}</Alert>}
      <div className="ds-row" style={{ gap: 'var(--ds-space-2)', flexWrap: 'wrap' }}>
        <Button size="sm" onClick={() => onChange([...photos, ''], thumbs)} disabled={room <= 0}>
          {t('form.addPhoto')}
        </Button>
        <input
          ref={input}
          id={inputId}
          type="file"
          accept={ACCEPTED_IMAGE_TYPES.join(',')}
          multiple
          hidden
          onChange={(e) => void upload([...(e.target.files ?? [])])}
        />
        <Button
          size="sm"
          variant="primary"
          loading={busy !== null}
          disabled={busy !== null || room <= 0}
          onClick={() => input.current?.click()}
        >
          {busy
            ? t('form.uploadingPhoto', { done: busy.done, total: busy.total })
            : t('form.uploadPhotos')}
        </Button>
      </div>
      <p className="ds-field__hint">{t('form.uploadPhotosHint', { max: PRODUCT_LIMITS.photos })}</p>
    </>
  );
}
