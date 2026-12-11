import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { PlaybackInfo, PostMedia } from '@farmplus/shared-types';
import { Button } from '../../components/ui';
import { Icon } from '../../components/layout/Icon';
import { useT } from '../../i18n';
import { api } from '../../api';
import { apiFileUrl } from '../../lib/fileUrl';
import './media-viewer.css';

/** Renders one external media file. Never sends a referrer; images load lazily. */
export function MediaItem({
  media,
  full = false,
  publicOnly = false,
  single = false,
}: {
  media: PostMedia;
  full?: boolean;
  publicOnly?: boolean;
  /** The post's only photo: shown whole at the card's width (its own shape), at most 80% of the screen tall. */
  single?: boolean;
}) {
  const t = useT('community');
  const label = media.caption ?? (media.kind === 'image' ? t('media.photo') : t('media.video'));
  if (media.kind === 'image')
    return <ImageMedia media={media} label={label} full={full} single={single} />;
  return <VideoPostMedia media={media} label={label} full={full} publicOnly={publicOnly} />;
}

/** A photo; one that cannot be loaded shows a placeholder with an icon instead of a broken image and its alt text. */
function ImageMedia({
  media,
  label,
  full,
  single,
}: {
  media: PostMedia;
  label: string;
  full: boolean;
  single: boolean;
}) {
  const t = useT('community');
  const [broken, setBroken] = useState(false);
  if (broken)
    return (
      <div className="community-media__missing" role="img" aria-label={label}>
        <Icon name="alert" size={28} />
        <span>{t('media.unavailable')}</span>
      </div>
    );
  return (
    <img
      src={apiFileUrl(media.url)}
      alt={label}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setBroken(true)}
      style={{
        width: '100%',
        height: full || single ? 'auto' : '100%',
        maxHeight: full ? '70vh' : single ? '80vh' : undefined,
        objectFit: full || single ? 'contain' : 'cover',
        display: 'block',
        margin: single ? '0 auto' : undefined,
      }}
    />
  );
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
  const [src, setSrc] = useState(media.mediaId ? '' : apiFileUrl(media.url));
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
        className="community-media"
        style={{
          listStyle: 'none',
          padding: 0,
          display: 'grid',
          gap: 'var(--ds-space-2)',
          gridTemplateColumns: `repeat(${cols}, 1fr)`,
        }}
      >
        {media.map((m, i) => (
          <li
            key={m.id}
            style={{
              // One photo keeps its own shape (no cropping); a video keeps a 16:9 box; several are squares.
              aspectRatio:
                media.length === 1 ? (m.kind === 'image' ? undefined : '16 / 9') : '1 / 1',
              maxHeight: media.length === 1 ? '80vh' : undefined,
              background: media.length === 1 ? 'var(--ds-surface-2)' : undefined,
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
              <MediaItem media={m} publicOnly={publicOnly} single={media.length === 1} />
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
            {m.kind === 'video' && <SoundToggle />}
          </li>
        ))}
      </ul>
      <FullscreenViewer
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
        previous={
          media.length > 1
            ? {
                disabled: (index ?? 0) === 0,
                go: () => setIndex((i) => Math.max(0, (i ?? 0) - 1)),
              }
            : undefined
        }
        next={
          media.length > 1
            ? {
                disabled: (index ?? 0) >= media.length - 1,
                go: () => setIndex((i) => Math.min(media.length - 1, (i ?? 0) + 1)),
              }
            : undefined
        }
        isVideo={current?.kind === 'video'}
      >
        {current && <MediaItem key={current.id} media={current} full publicOnly={publicOnly} />}
      </FullscreenViewer>
    </>
  );
}

/** Feed videos play muted (autoplay rules): this turns the sound on or off for the video next to it. */
function SoundToggle() {
  const t = useT('community');
  const [muted, setMuted] = useState(true);
  return (
    <button
      type="button"
      className="community-video-sound"
      aria-pressed={!muted}
      aria-label={muted ? t('video.unmute') : t('video.mute')}
      onClick={(event) => {
        const el = event.currentTarget.parentElement?.querySelector('video');
        if (!el) return;
        el.muted = !muted;
        if (muted) void Promise.resolve(el.play()).catch(() => undefined);
        setMuted(!muted);
      }}
    >
      <span aria-hidden="true">{muted ? '🔇' : '🔊'}</span>
    </button>
  );
}

/**
 * Photos and videos on a black, full-screen layer: ✕ to close, Esc, or swipe down; previous / next; videos can go
 * into the browser's own full screen. A native <dialog> keeps the focus trap and returns focus to the thumbnail.
 */
function FullscreenViewer({
  open,
  onClose,
  title,
  previous,
  next,
  isVideo,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  previous?: { disabled: boolean; go: () => void } | undefined;
  next?: { disabled: boolean; go: () => void } | undefined;
  isVideo: boolean;
  children: ReactNode;
}) {
  const t = useT('community');
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [drag, setDrag] = useState(0);
  const start = useRef<number | null>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      if (typeof dialog.showModal === 'function') dialog.showModal();
      else dialog.setAttribute('open', '');
    } else if (!open && dialog.open) {
      if (typeof dialog.close === 'function') dialog.close();
      else dialog.removeAttribute('open');
    }
  }, [open]);

  const fullscreen = () => {
    const video = ref.current?.querySelector('video') as
      (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null;
    if (!video) return;
    if (video.requestFullscreen) void video.requestFullscreen().catch(() => undefined);
    else video.webkitEnterFullscreen?.(); // iPhone Safari
  };

  return (
    <dialog
      ref={ref}
      className="community-viewer"
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <div className="community-viewer__bar">
        <h2 id={titleId}>{title}</h2>
        {isVideo && (
          <button type="button" onClick={fullscreen}>
            {t('video.fullscreen')}
          </button>
        )}
        <button type="button" aria-label={t('viewer.close')} onClick={onClose}>
          <span aria-hidden="true">✕</span>
        </button>
      </div>
      <div
        className="community-viewer__stage"
        style={drag ? { transform: `translateY(${drag}px)`, opacity: 1 - drag / 400 } : undefined}
        onPointerDown={(event) => {
          if (event.pointerType === 'mouse') return;
          start.current = event.clientY;
        }}
        onPointerMove={(event) => {
          if (start.current === null) return;
          setDrag(Math.max(0, event.clientY - start.current));
        }}
        onPointerUp={() => {
          if (start.current !== null && drag > 120) onClose();
          start.current = null;
          setDrag(0);
        }}
        onPointerCancel={() => {
          start.current = null;
          setDrag(0);
        }}
      >
        {children}
      </div>
      {(previous || next) && (
        <div className="community-viewer__nav">
          {previous && (
            <Button disabled={previous.disabled} onClick={previous.go}>
              {t('media.previous')}
            </Button>
          )}
          {next && (
            <Button disabled={next.disabled} onClick={next.go}>
              {t('media.next')}
            </Button>
          )}
        </div>
      )}
      <p className="community-viewer__hint">{t('viewer.swipeHint')}</p>
    </dialog>
  );
}
