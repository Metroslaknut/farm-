import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type CSSProperties,
} from 'react';
import {
  REACTION_TYPES,
  type ReactionType,
  type StoryDTO,
  type StoryItemDTO,
  type VideoDTO,
  type VideoLimitsDTO,
  type VideoUploadTicket,
} from '@farmplus/shared-types';
import { createStorySchema, createVideoUploadSchema } from '@farmplus/validation';
import { api } from '../../api';
import { useAuth } from '../../auth/AuthContext';
import { Alert, Button, Modal, Select, TextField } from '../../components/ui';
import { useT } from '../../i18n';
import { errorMessage } from '../../lib/format';
import { apiFileUrl } from '../../lib/fileUrl';
import { resolveUploadUrl, uploadToProvider, type UploadHandle } from '../videos/uploadFile';
import { validateVideoFile } from '../videos/videoFeed';
import './stories.css';

const REACTION_EMOJI: Record<ReactionType, string> = {
  like: '👍',
  love: '❤️',
  haha: '😂',
  wow: '😮',
  sad: '😢',
  angry: '😡',
};

type StoryPatch = {
  viewCount?: number;
  reactionCount?: number;
  viewer?: Partial<StoryDTO['viewer']>;
};

function groupedStories(items: StoryDTO[]): StoryDTO[][] {
  const groups = new Map<string, StoryDTO[]>();
  for (const story of items) {
    const group = groups.get(story.author.id) ?? [];
    group.push(story);
    groups.set(story.author.id, group);
  }
  return [...groups.values()].map((group) =>
    group.sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
  );
}

export function StoryCarousel() {
  const t = useT('community');
  const { status } = useAuth();
  const signedIn = status === 'authenticated';
  const [stories, setStories] = useState<StoryDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [activeStory, setActiveStory] = useState(0);
  const [viewerInstance, setViewerInstance] = useState(0);
  const [viewerOpen, setViewerOpen] = useState(false);
  const groups = useMemo(() => groupedStories(stories), [stories]);
  const updateStory = useCallback((id: string, patch: StoryPatch) => {
    setStories((all) =>
      all.map((story) =>
        story.id === id
          ? {
              ...story,
              ...patch,
              viewer: { ...story.viewer, ...patch.viewer },
            }
          : story,
      ),
    );
  }, []);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      if (signal?.aborted) return;
      setLoading(true);
      try {
        const result = await api.request<{ items: StoryDTO[] }>(
          'GET',
          signedIn ? '/stories' : '/stories/public',
          { signal },
        );
        setStories(result.items);
        setError('');
      } catch (e) {
        if (!signal?.aborted) setError(errorMessage(e));
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [signedIn],
  );

  useEffect(() => {
    const controller = new AbortController();
    queueMicrotask(() => void load(controller.signal));
    return () => controller.abort();
  }, [load]);

  const openGroup = (group: StoryDTO[]) => {
    const firstUnseen = group.find((story) => !story.viewer.viewed);
    const target = firstUnseen ?? group[0];
    if (!target) return;
    setActiveStory(stories.findIndex((story) => story.id === target.id));
    setViewerInstance((instance) => instance + 1);
    setViewerOpen(true);
  };

  return (
    <section className="story-carousel" aria-label={t('stories.title')}>
      <header className="story-carousel__header">
        <h2>{t('stories.title')}</h2>
        {signedIn && <StoryCreator onCreated={() => void load()} />}
      </header>
      {error && (
        <Alert tone="danger">
          {error}{' '}
          <Button size="sm" onClick={() => void load()}>
            {t('common.tryAgain')}
          </Button>
        </Alert>
      )}
      {loading && stories.length === 0 ? (
        <div className="story-carousel__items" aria-label={t('common.loading')}>
          {[0, 1, 2, 3].map((item) => (
            <span className="story-carousel__skeleton" key={item} />
          ))}
        </div>
      ) : (
        <div className="story-carousel__items">
          {groups.map((group) => {
            const first = group[0]!;
            const unseen = group.some((story) => !story.viewer.viewed);
            return (
              <button
                type="button"
                className="story-carousel__card"
                key={first.author.id}
                onClick={() => openGroup(group)}
                aria-label={t('stories.openUser', { name: first.author.displayName })}
              >
                <span className={`story-carousel__avatar${unseen ? ' is-unseen' : ''}`}>
                  {first.author.avatarUrl ? (
                    <img src={apiFileUrl(first.author.avatarUrl)} alt="" loading="lazy" />
                  ) : (
                    first.author.displayName.slice(0, 1)
                  )}
                  {group.length > 1 && <small>{group.length}</small>}
                </span>
                <span className="story-carousel__name">{first.author.displayName}</span>
              </button>
            );
          })}
          {!loading && groups.length === 0 && (
            <p className="story-carousel__empty">{t('stories.empty')}</p>
          )}
        </div>
      )}
      <StoryViewer
        key={`${viewerInstance}:${activeStory}`}
        stories={stories}
        initialIndex={activeStory}
        open={viewerOpen}
        onClose={() => setViewerOpen(false)}
        onChanged={updateStory}
      />
    </section>
  );
}

function StoryCreator({ onCreated }: { onCreated: () => void }) {
  const t = useT('community');
  const [open, setOpen] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const [visibility, setVisibility] = useState<'public' | 'followers' | 'private'>('public');
  const [overlay, setOverlay] = useState('');
  const [musicTitle, setMusicTitle] = useState('');
  const [stickers, setStickers] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const uploadRef = useRef<UploadHandle | undefined>(undefined);

  const close = () => {
    if (busy) return;
    setOpen(false);
    setFiles([]);
    setOverlay('');
    setMusicTitle('');
    setStickers([]);
    setProgress(0);
    setError('');
  };

  const chooseFiles = (event: ChangeEvent<HTMLInputElement>) => {
    const selected = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (!selected.length) return;
    const hasVideo = selected.some((file) => file.type.startsWith('video/'));
    if (
      (hasVideo && selected.length !== 1) ||
      selected.some((file) => !/^(image|video)\//.test(file.type))
    ) {
      setError(t('stories.fileMixError'));
      return;
    }
    setFiles(selected.slice(0, 10));
    setError('');
  };

  const submit = async () => {
    if (!files.length) {
      setError(t('stories.fileRequired'));
      return;
    }
    setBusy(true);
    setProgress(0);
    setError('');
    const photoKeys: string[] = [];
    let mediaId: string | undefined;
    try {
      const items = [];
      for (let index = 0; index < files.length; index++) {
        const file = files[index]!;
        const storyOptions = {
          ...(overlay ? { textOverlay: { text: overlay, position: 'center' as const } } : {}),
          ...(musicTitle ? { musicTitle } : {}),
          stickers,
        };
        if (file.type.startsWith('image/')) {
          const photo = await api.request<{ key: string }>('POST', '/posts/photos', {
            body: file,
          });
          photoKeys.push(photo.key);
          items.push({
            kind: 'image' as const,
            photoKey: photo.key,
            ...storyOptions,
            durationSeconds: 5,
          });
          setProgress((index + 1) / files.length);
          continue;
        }

        const limits = await api.request<VideoLimitsDTO>('GET', '/videos/limits');
        const issue = validateVideoFile(file, limits);
        if (issue) {
          const key = !limits.mimeTypes.includes(file.type)
            ? 'stories.fileTypeError'
            : file.size <= 0
              ? 'stories.fileEmptyError'
              : 'stories.fileSizeError';
          throw new Error(t(key, { mb: Math.floor(limits.maxUploadBytes / 1024 / 1024) }));
        }
        const input = createVideoUploadSchema.parse({
          title: file.name.slice(0, 120),
          filename: file.name,
          mimeType: file.type,
          sizeBytes: file.size,
          visibility,
        });
        const ticket = await api.request<VideoUploadTicket>('POST', '/videos/uploads', {
          body: input,
        });
        mediaId = ticket.video.id;
        uploadRef.current = uploadToProvider(
          file,
          ticket.upload,
          resolveUploadUrl(
            ticket.upload.url,
            import.meta.env.VITE_API_BASE_URL ?? '',
            window.location.origin,
          ),
          setProgress,
        );
        await uploadRef.current.promise;
        for (let attempt = 0; attempt < 120; attempt++) {
          const result = await api.request<{ video: VideoDTO }>(
            'POST',
            `/videos/${ticket.video.id}/refresh`,
          );
          if (result.video.processing.state === 'ready') break;
          if (result.video.processing.state === 'failed')
            throw new Error(result.video.processing.failure?.message ?? t('stories.videoFailed'));
          if (attempt === 119) throw new Error(t('stories.videoTimeout'));
          await new Promise((resolve) => setTimeout(resolve, 1000));
        }
        items.push({
          kind: 'video' as const,
          mediaId: ticket.video.id,
          ...storyOptions,
          durationSeconds: 60,
        });
      }

      const payload = createStorySchema.parse({ items, visibility });
      await api.request('POST', '/stories', { body: payload });
      setOpen(false);
      setFiles([]);
      setOverlay('');
      setMusicTitle('');
      setStickers([]);
      onCreated();
    } catch (e) {
      await Promise.all([
        ...photoKeys.map((key) =>
          api.request('DELETE', `/posts/photos/${key}`).catch(() => undefined),
        ),
        ...(mediaId ? [api.request('DELETE', `/videos/${mediaId}`).catch(() => undefined)] : []),
      ]);
      setError(errorMessage(e));
    } finally {
      uploadRef.current = undefined;
      setBusy(false);
    }
  };

  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}>
        {t('stories.create')}
      </Button>
      <input
        ref={inputRef}
        hidden
        type="file"
        accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime,video/webm"
        multiple
        onChange={chooseFiles}
        aria-label={t('stories.chooseMedia')}
      />
      <Modal
        open={open}
        onClose={close}
        title={t('stories.create')}
        className="story-creator-modal"
        footer={
          <>
            <Button disabled={busy} onClick={close}>
              {t('common.cancel')}
            </Button>
            <Button variant="primary" loading={busy} onClick={() => void submit()}>
              {t('stories.publish')}
            </Button>
          </>
        }
      >
        {error && <Alert tone="danger">{error}</Alert>}
        <p>{t('stories.createHint')}</p>
        <Button disabled={busy} onClick={() => inputRef.current?.click()}>
          {t('stories.chooseMedia')}
        </Button>
        {files.length > 0 && (
          <ul className="story-creator__files">
            {files.map((file, index) => (
              <li key={`${file.name}:${file.size}:${index}`}>{file.name}</li>
            ))}
          </ul>
        )}
        {busy && <progress max={1} value={progress} aria-label={t('composer.uploadProgress')} />}
        <TextField
          label={t('stories.textOverlay')}
          maxLength={200}
          value={overlay}
          onChange={(event) => setOverlay(event.target.value)}
        />
        <TextField
          label={t('stories.musicTitle')}
          maxLength={100}
          value={musicTitle}
          onChange={(event) => setMusicTitle(event.target.value)}
          hint={t('stories.musicHint')}
        />
        <div className="story-creator__stickers" aria-label={t('stories.stickers')}>
          {['✨', '❤️', '🌱', '🐄', '🐓', '🌾'].map((sticker) => (
            <Button
              key={sticker}
              size="sm"
              aria-pressed={stickers.includes(sticker)}
              onClick={() =>
                setStickers((current) =>
                  current.includes(sticker)
                    ? current.filter((value) => value !== sticker)
                    : [...current, sticker],
                )
              }
            >
              {sticker}
            </Button>
          ))}
        </div>
        <Select
          label={t('composer.visibility')}
          value={visibility}
          onChange={(event) => setVisibility(event.target.value as typeof visibility)}
        >
          <option value="public">{t('visibility.public')}</option>
          <option value="followers">{t('visibility.followers')}</option>
          <option value="private">{t('visibility.private')}</option>
        </Select>
      </Modal>
    </>
  );
}

function StoryViewer({
  stories,
  initialIndex,
  open,
  onClose,
  onChanged,
}: {
  stories: StoryDTO[];
  initialIndex: number;
  open: boolean;
  onClose: () => void;
  onChanged: (id: string, patch: StoryPatch) => void;
}) {
  const t = useT('community');
  const { status } = useAuth();
  const canInteract = status === 'authenticated';
  const [storyIndex, setStoryIndex] = useState(initialIndex);
  const [itemIndex, setItemIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [reply, setReply] = useState('');
  const [error, setError] = useState('');
  const [viewerData, setViewerData] = useState<{
    storyId: string;
    items: { id: string; name: string }[];
  }>();
  const touchStart = useRef<number | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const story = stories[storyIndex];
  const item: StoryItemDTO | undefined = story?.items[itemIndex];
  const storyId = story?.id;
  const isAuthor = story?.viewer.isAuthor ?? false;
  const viewers = viewerData && viewerData.storyId === storyId ? viewerData.items : [];

  useEffect(() => {
    if (!open || !storyId || !canInteract) return;
    const controller = new AbortController();
    void api
      .request<{ viewed: boolean; viewCount: number }>('POST', `/stories/${storyId}/views`, {
        signal: controller.signal,
      })
      .then((result) => {
        if (result.viewed)
          onChanged(storyId, {
            viewCount: result.viewCount,
            viewer: { viewed: true },
          });
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(errorMessage(e));
      });
    if (isAuthor) {
      void api
        .request<{ items: { id: string; name: string }[] }>('GET', `/stories/${storyId}/viewers`, {
          signal: controller.signal,
        })
        .then((result) => setViewerData({ storyId, items: result.items }))
        .catch((e) => {
          if (!controller.signal.aborted) setError(errorMessage(e));
        });
    }
    return () => controller.abort();
  }, [canInteract, isAuthor, onChanged, open, storyId]);

  const advance = useCallback(
    (direction: 1 | -1) => {
      if (!story) return;
      const nextItem = itemIndex + direction;
      if (nextItem >= 0 && nextItem < story.items.length) {
        setItemIndex(nextItem);
        setPaused(false);
        return;
      }
      const nextStory = storyIndex + direction;
      if (nextStory >= 0 && nextStory < stories.length) {
        setStoryIndex(nextStory);
        setItemIndex(direction > 0 ? 0 : stories[nextStory]!.items.length - 1);
        setPaused(false);
        return;
      }
      if (direction > 0) onClose();
    },
    [itemIndex, onClose, stories, story, storyIndex],
  );

  useEffect(() => {
    if (!open || paused || !item) return;
    const timer = window.setTimeout(() => advance(1), item.durationSeconds * 1000);
    return () => window.clearTimeout(timer);
  }, [advance, open, paused, item]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (!open || paused) {
      video.pause();
      return;
    }
    void video.play().catch((e: unknown) => setError(errorMessage(e)));
  }, [item?.id, open, paused]);

  if (!story || !item) return null;

  const react = async (type: ReactionType) => {
    try {
      const togglingOff = story.viewer.reactionType === type;
      const result = togglingOff
        ? await api.request<{ reactionCount: number; type: ReactionType | null }>(
            'DELETE',
            `/stories/${story.id}/reactions`,
          )
        : await api.request<{ reactionCount: number; type: ReactionType | null }>(
            'POST',
            `/stories/${story.id}/reactions`,
            { body: { type } },
          );
      onChanged(story.id, {
        reactionCount: result.reactionCount,
        viewer: {
          reacted: Boolean(result.type),
          reactionType: result.type,
        },
      });
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const sendReply = async () => {
    try {
      await api.request('POST', `/stories/${story.id}/replies`, { body: { body: reply } });
      setReply('');
      setError('');
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('stories.viewerTitle', { name: story.author.displayName })}
      className="story-viewer-modal"
    >
      <div
        className="story-viewer"
        onTouchStart={(event) => {
          touchStart.current = event.changedTouches[0]?.clientX ?? null;
        }}
        onTouchEnd={(event) => {
          if (touchStart.current === null) return;
          const delta = event.changedTouches[0]!.clientX - touchStart.current;
          if (Math.abs(delta) > 60) advance(delta < 0 ? 1 : -1);
          touchStart.current = null;
        }}
      >
        <div className="story-viewer__progress" aria-hidden="true">
          {story.items.map((storyItem, index) => (
            <span key={storyItem.id}>
              <i
                className={
                  index < itemIndex ? 'is-complete' : index === itemIndex ? 'is-active' : ''
                }
                style={
                  index === itemIndex
                    ? ({
                        '--story-duration': `${storyItem.durationSeconds}s`,
                        animationPlayState: paused ? 'paused' : 'running',
                      } as CSSProperties)
                    : undefined
                }
              />
            </span>
          ))}
        </div>
        <header className="story-viewer__header">
          <strong>{story.author.displayName}</strong>
          <div>
            <Button size="sm" onClick={() => setPaused((value) => !value)}>
              {paused ? t('stories.resume') : t('stories.pause')}
            </Button>
            <Button size="sm" onClick={onClose} aria-label={t('stories.close')}>
              ×
            </Button>
          </div>
        </header>
        <div className="story-viewer__media">
          {item.kind === 'image' ? (
            <img src={apiFileUrl(item.url)} alt={item.caption ?? ''} referrerPolicy="no-referrer" />
          ) : (
            <video
              ref={videoRef}
              src={apiFileUrl(item.url)}
              autoPlay
              muted
              playsInline
              controls
              onEnded={() => advance(1)}
            />
          )}
          {item.textOverlay && (
            <span
              className="story-viewer__overlay"
              style={{ color: item.textOverlay.color ?? undefined }}
            >
              {item.textOverlay.text}
            </span>
          )}
          {item.stickers.length > 0 && (
            <span className="story-viewer__stickers" aria-label={t('stories.stickers')}>
              {item.stickers.join(' ')}
            </span>
          )}
          <button
            type="button"
            className="story-viewer__previous"
            onClick={() => advance(-1)}
            aria-label={t('stories.previous')}
          />
          <button
            type="button"
            className="story-viewer__next"
            onClick={() => advance(1)}
            aria-label={t('stories.next')}
          />
        </div>
        {item.caption && <p className="story-viewer__caption">{item.caption}</p>}
        {item.musicTitle && <p className="story-viewer__music">♫ {item.musicTitle}</p>}
        {error && <Alert tone="danger">{error}</Alert>}
        <div className="story-viewer__actions">
          {isAuthor ? (
            <span>{t('stories.views', { count: story.viewCount })}</span>
          ) : canInteract ? (
            <div className="story-viewer__reactions" aria-label={t('stories.react')}>
              {REACTION_TYPES.map((type) => (
                <Button
                  key={type}
                  size="sm"
                  aria-label={t('stories.reactWith', { reaction: t(`reaction.${type}`) })}
                  aria-pressed={story.viewer.reactionType === type}
                  onClick={() => void react(type)}
                >
                  {REACTION_EMOJI[type]}
                </Button>
              ))}
            </div>
          ) : (
            <span>{t('stories.signInToReact')}</span>
          )}
        </div>
        {isAuthor ? (
          <ul className="story-viewer__viewers" aria-label={t('stories.viewerList')}>
            {viewers.map((viewer) => (
              <li key={viewer.id}>{viewer.name}</li>
            ))}
          </ul>
        ) : canInteract ? (
          <form
            className="story-viewer__reply"
            onSubmit={(event) => {
              event.preventDefault();
              void sendReply();
            }}
          >
            <TextField
              label={t('stories.reply')}
              maxLength={500}
              value={reply}
              onChange={(event) => setReply(event.target.value)}
            />
            <Button type="submit" disabled={!reply.trim()}>
              {t('stories.sendReply')}
            </Button>
          </form>
        ) : (
          <p>{t('stories.signInToReply')}</p>
        )}
        <div className="story-viewer__navigation">
          <Button
            size="sm"
            disabled={storyIndex === 0 && itemIndex === 0}
            onClick={() => advance(-1)}
          >
            {t('stories.previous')}
          </Button>
          <Button size="sm" onClick={() => advance(1)}>
            {t('stories.next')}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
