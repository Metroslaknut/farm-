import { useEffect, useRef, useState } from 'react';
import type { PlaybackInfo, PostMedia } from '@farmplus/shared-types';
import { Button, Modal } from '../../components/ui';
import { useT } from '../../i18n';
import { api } from '../../api';
import './media-viewer.css';

/** Renders one external media file. Never sends a referrer; images load lazily. */
export function MediaItem({
  media,
  full = false,
  publicOnly = false,
}: {
  media: PostMedia;
  full?: boolean;
  publicOnly?: boolean;
}) {
  const t = useT('community');
  const label = media.caption ?? (media.kind === 'image' ? t('media.photo') : t('media.video'));
  if (media.kind === 'image')
    return (
      <img
        src={media.url}
        alt={label}
        loading="lazy"
        referrerPolicy="no-referrer"
        style={{
          width: '100%',
          height: full ? 'auto' : '100%',
          maxHeight: full ? '70vh' : undefined,
          objectFit: full ? 'contain' : 'cover',
          display: 'block',
        }}
      />
    );
  return <VideoPostMedia media={media} label={label} full={full} publicOnly={publicOnly} />;
}

function VideoPostMedia({
  media,
  label,
  full,
  publicOnly,
}: {
  media: PostMedia;
  label: string;
  full: boolean;
  publicOnly: boolean;
}) {
  const t = useT('community');
  const [src, setSrc] = useState(media.mediaId ? '' : media.url);
  const [visible, setVisible] = useState(full || typeof IntersectionObserver === 'undefined');
  const [error, setError] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  const saveData = Boolean(
    (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData,
  );
  useEffect(() => {
    const element = video.current;
    if (!element || full || !media.mediaId || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      ([entry]) => setVisible(Boolean(entry && entry.intersectionRatio >= 0.5)),
      { threshold: [0, 0.5, 1] },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [full, media.id, media.mediaId]);
  useEffect(() => {
    if (media.processingState !== 'ready' || !media.mediaId || !visible || src) return;
    let cancelled = false;
    const route = publicOnly
      ? `/videos/public/${media.mediaId}/playback`
      : `/videos/${media.mediaId}/playback`;
    void api
      .request<PlaybackInfo>('GET', route)
      .then((playback) => {
        if (!cancelled) setSrc(playback.url);
      })
      .catch(() => {
        if (!cancelled) setError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [media.mediaId, media.processingState, publicOnly, src, visible]);
  useEffect(() => {
    if (!video.current || !src) return;
    if (!visible) video.current.pause();
    else if (!reduced && !saveData)
      void Promise.resolve(video.current.play()).catch(() => undefined);
  }, [reduced, saveData, src, visible]);
  return (
    <>
      <video
        ref={video}
        src={src || undefined}
        aria-label={label}
        controls={full || (visible && !reduced && !saveData)}
        autoPlay={Boolean(src && visible && !reduced && !saveData)}
        playsInline
        muted
        preload="none"
        onError={() => setError(true)}
        style={{
          width: '100%',
          height: full ? 'auto' : '100%',
          maxHeight: full ? '70vh' : undefined,
          objectFit: 'cover',
          display: 'block',
        }}
      />
      {!src && media.processingState === 'processing' && (
        <span role="status" className="community-video-status">
          {t('post.videoProcessing')}
        </span>
      )}
      {!src && media.processingState === 'failed' && (
        <span role="status" className="community-video-status">
          {t('post.videoFailed')}
        </span>
      )}
      {error && (
        <span role="status" className="community-video-status">
          {t('post.videoUnavailable')}
        </span>
      )}
    </>
  );
}

const KIND = { image: 'media.kind.image', video: 'media.kind.video' } as const;

/** Thumbnails of a post's media; activating one opens the viewer on it. */
export function MediaGrid({
  media,
  publicOnly = false,
}: {
  media: PostMedia[];
  publicOnly?: boolean;
}) {
  const t = useT('community');
  const [index, setIndex] = useState<number | null>(null);
  if (media.length === 0) return null;
  const cols = media.length === 1 ? 1 : 2;
  const current = index === null ? undefined : media[index];
  return (
    <>
      <ul
        aria-label={t('media.attached')}
        style={{
          listStyle: 'none',
          padding: 0,
          margin: 'var(--ds-space-3) 0',
          display: 'grid',
          gap: 'var(--ds-space-2)',
          gridTemplateColumns: `repeat(${cols}, 1fr)`,
        }}
      >
        {media.map((m, i) => (
          <li
            key={m.id}
            style={{
              aspectRatio: media.length === 1 ? '16 / 9' : '1 / 1',
              overflow: 'hidden',
              borderRadius: 'var(--ds-radius-md, 8px)',
              position: 'relative',
            }}
          >
            <button
              type="button"
              onClick={() => setIndex(i)}
              aria-label={
                m.caption
                  ? t('media.openCaption', { kind: t(KIND[m.kind]), caption: m.caption })
                  : t('media.openIndex', {
                      kind: t(KIND[m.kind]),
                      index: i + 1,
                      total: media.length,
                    })
              }
              style={{
                all: 'unset',
                cursor: 'zoom-in',
                display: 'block',
                width: '100%',
                height: '100%',
              }}
            >
              <MediaItem media={m} publicOnly={publicOnly} />
              {m.kind === 'video' && (
                <span
                  aria-hidden="true"
                  style={{
                    position: 'absolute',
                    inset: 0,
                    display: 'grid',
                    placeItems: 'center',
                    fontSize: '2.5rem',
                    color: '#fff',
                    textShadow: '0 1px 6px #000',
                  }}
                >
                  ▶
                </span>
              )}
            </button>
          </li>
        ))}
      </ul>
      <Modal
        open={current !== undefined}
        onClose={() => setIndex(null)}
        title={
          current?.caption ??
          (current
            ? t('media.title', {
                kind: current.kind === 'image' ? t('media.photo') : t('media.video'),
                index: (index ?? 0) + 1,
                total: media.length,
              })
            : '')
        }
        footer={
          media.length > 1 ? (
            <>
              <Button
                disabled={(index ?? 0) === 0}
                onClick={() => setIndex((i) => Math.max(0, (i ?? 0) - 1))}
              >
                {t('media.previous')}
              </Button>
              <Button
                disabled={(index ?? 0) >= media.length - 1}
                onClick={() => setIndex((i) => Math.min(media.length - 1, (i ?? 0) + 1))}
              >
                {t('media.next')}
              </Button>
            </>
          ) : undefined
        }
      >
        {current && <MediaItem key={current.id} media={current} full publicOnly={publicOnly} />}
      </Modal>
    </>
  );
}
