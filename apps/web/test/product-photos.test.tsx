import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const request = vi.hoisted(() => vi.fn());
vi.mock('../src/api', () => ({ api: { request } }));
const variants = vi.hoisted(() => vi.fn());
vi.mock('../src/lib/imageVariants', () => ({
  ACCEPTED_IMAGE_TYPES: ['image/jpeg', 'image/png', 'image/webp'],
  productPhotoVariants: variants,
}));

import { ProductImage } from '../src/pages/shop/ProductImage';
import { ProductPhotosField } from '../src/pages/shop/ProductPhotosField';

const KEY = (c: string) => `/api/v1/animal-photos/${c.repeat(48)}`;

describe('ProductImage', () => {
  it('uploaded photo: 400/800 srcset, fixed 4:3 frame, lazy and async by default', () => {
    render(<ProductImage photo={{ url: KEY('a'), thumbUrl: KEY('b') }} alt="Feed bag" />);
    const img = screen.getByRole('img', { name: 'Feed bag' });
    expect(img.getAttribute('srcset')).toBe(`${KEY('b')} 400w, ${KEY('a')} 800w`);
    expect(img.getAttribute('sizes')).toBeTruthy();
    expect(img.getAttribute('loading')).toBe('lazy');
    expect(img.getAttribute('decoding')).toBe('async');
    expect(img.getAttribute('width')).toBe('800');
    expect(img.getAttribute('height')).toBe('600');
    expect(img.style.aspectRatio).toBe('4 / 3');
  });

  it('a link has no srcset; the first gallery photo loads eagerly', () => {
    render(<ProductImage photo={{ url: 'https://cdn.test/a.jpg' }} alt="Link" eager />);
    const img = screen.getByRole('img', { name: 'Link' });
    expect(img.getAttribute('srcset')).toBeNull();
    expect(img.getAttribute('loading')).toBe('eager');
  });

  it('no photo, or a photo that fails to load: the placeholder icon in the same frame', () => {
    const { rerender } = render(<ProductImage photo={undefined} alt="No photo" />);
    expect(screen.getByTestId('product-image-placeholder')).toHaveProperty('ariaLabel', 'No photo');
    rerender(<ProductImage photo={{ url: 'https://cdn.test/broken.jpg' }} alt="Broken" />);
    fireEvent.error(screen.getByRole('img', { name: 'Broken' }));
    expect(screen.getByTestId('product-image-placeholder')).toBeTruthy();
  });
});

function Harness({ initial = [''] }: { initial?: string[] }) {
  const [photos, setPhotos] = useState(initial);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  return (
    <>
      <ProductPhotosField
        farmId="f1"
        photos={photos}
        thumbs={thumbs}
        onChange={(p, t) => {
          setPhotos(p);
          setThumbs(t);
        }}
      />
      <output data-testid="state">{JSON.stringify({ photos, thumbs })}</output>
    </>
  );
}

describe('ProductPhotosField', () => {
  beforeEach(() => {
    request.mockReset();
    variants.mockReset();
  });

  it('shrinks each chosen photo to two sizes, uploads both, and keeps url + thumb', async () => {
    const large = new Blob(['L'], { type: 'image/webp' });
    const small = new Blob(['S'], { type: 'image/webp' });
    variants.mockResolvedValue({ large, small });
    request
      .mockResolvedValueOnce({ url: KEY('1'), mimeType: 'image/webp' })
      .mockResolvedValueOnce({ url: KEY('2'), mimeType: 'image/webp' });
    const { container } = render(<Harness />);
    const file = new File(['x'], 'bag.jpg', { type: 'image/jpeg' });
    await userEvent.upload(container.querySelector('input[type="file"]')!, file);
    await waitFor(() =>
      expect(JSON.parse(screen.getByTestId('state').textContent!)).toEqual({
        photos: [KEY('1')],
        thumbs: { [KEY('1')]: KEY('2') },
      }),
    );
    expect(variants).toHaveBeenCalledWith(file);
    expect(request).toHaveBeenNthCalledWith(1, 'POST', '/farms/f1/products/photos', {
      body: large,
    });
    expect(request).toHaveBeenNthCalledWith(2, 'POST', '/farms/f1/products/photos', {
      body: small,
    });
    // The uploaded photo shows as a preview with a remove button, not as a link field.
    expect(screen.getByRole('img', { name: 'Uploaded photo 1' })).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(JSON.parse(screen.getByTestId('state').textContent!)).toEqual({
      photos: [''],
      thumbs: {},
    });
  });

  it('a failed upload is reported; links keep working as before', async () => {
    variants.mockResolvedValue({ large: new Blob(['L']), small: new Blob(['S']) });
    request.mockRejectedValue(new Error('Too many requests'));
    const { container } = render(<Harness initial={['https://cdn.test/a.jpg']} />);
    expect(screen.getByLabelText('Photo 1 link (https)')).toHaveProperty(
      'value',
      'https://cdn.test/a.jpg',
    );
    await userEvent.upload(
      container.querySelector('input[type="file"]')!,
      new File(['x'], 'a.png', { type: 'image/png' }),
    );
    expect(await screen.findByText(/The photo could not be uploaded/)).toBeTruthy();
    expect(JSON.parse(screen.getByTestId('state').textContent!).photos).toEqual([
      'https://cdn.test/a.jpg',
    ]);
  });
});
