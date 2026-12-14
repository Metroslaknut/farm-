import { useState, type CSSProperties } from 'react';
import type { ProductPhoto } from '@farmplus/shared-types';
import { apiFileUrl } from '../../lib/fileUrl';
import { Icon } from '../../components/layout/Icon';

/**
 * A product photo in a fixed 4:3 frame (no layout shift): a neutral background while it loads, the box icon when there
 * is no photo or it fails to load, `srcset` when the 400 px copy exists (uploaded photos), lazy unless `eager`.
 */
const frame: CSSProperties = {
  display: 'block',
  width: '100%',
  aspectRatio: '4 / 3',
  objectFit: 'cover',
  borderRadius: 8,
  background: 'var(--ds-surface-2)',
};

export function ProductImage({
  photo,
  alt,
  sizes = '(min-width: 1024px) 25vw, (min-width: 768px) 33vw, 50vw',
  eager = false,
  style,
}: {
  photo: ProductPhoto | undefined;
  alt: string;
  /** How wide the image is shown, so the browser picks the 400 or the 800 px copy. */
  sizes?: string;
  /** The first, above-the-fold image: load at once with high priority. */
  eager?: boolean;
  style?: CSSProperties;
}) {
  const [broken, setBroken] = useState<string | null>(null);
  if (!photo || broken === photo.url)
    return (
      <div
        role="img"
        aria-label={alt}
        data-testid="product-image-placeholder"
        style={{
          ...frame,
          display: 'grid',
          placeItems: 'center',
          color: 'var(--ds-text-muted)',
          ...style,
        }}
      >
        <Icon name="box" size={40} strokeWidth={1.2} />
      </div>
    );
  const src = apiFileUrl(photo.url);
  const srcSet = photo.thumbUrl ? `${apiFileUrl(photo.thumbUrl)} 400w, ${src} 800w` : undefined;
  return (
    <img
      src={src}
      srcSet={srcSet}
      sizes={srcSet ? sizes : undefined}
      alt={alt}
      width={800}
      height={600}
      loading={eager ? 'eager' : 'lazy'}
      decoding="async"
      {...(eager ? { fetchPriority: 'high' as const } : {})}
      referrerPolicy="no-referrer"
      onError={() => setBroken(photo.url)}
      style={{ ...frame, height: 'auto', ...style }}
    />
  );
}
