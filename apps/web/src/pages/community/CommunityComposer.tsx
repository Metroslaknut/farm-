import { useContext, useEffect, useRef, useState, type ChangeEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  LIVE_ACCESS,
  POST_LIMITS,
  POST_VISIBILITIES,
  type CommunityPostVisibility,
  type LiveDTO,
  type LiveIngest,
  type PostVisibility,
  type LiveAccess,
  type VideoDTO,
  type VideoLimitsDTO,
  type VideoUploadTicket,
} from '@farmplus/shared-types';
import {
  createPostSchema,
  createLiveSchema,
  createVideoUploadSchema,
  fieldErrorsFromZod,
} from '@farmplus/validation';
import { api } from '../../api';
import { AuthContext } from '../../auth/AuthContext';
import { Button, Modal, Select, TextField, Textarea } from '../../components/ui';
import { useT } from '../../i18n';
import { errorMessage } from '../../lib/format';
import { localizeFieldErrors } from './localize';
import {
  UploadError,
  resolveUploadUrl,
  uploadToProvider,
  type UploadHandle,
} from '../videos/uploadFile';
import { validateVideoFile } from '../videos/videoFeed';
import './community-composer.css';

type ComposerMedia = {
  kind: 'image' | 'video';
  url?: string;
  photoKey?: string;
  mediaId?: string;
  caption?: string;
  preview: string;
  name: string;
  progress: number;
  state: 'uploading' | 'processing' | 'ready' | 'failed';
};

export interface CommunityComposerValue {
  body: string;
  visibility: CommunityPostVisibility;
  media: { kind: 'image' | 'video'; url?: string; photoKey?: string; mediaId?: string }[];
  location?: { name: string };
  poll?: {
    question: string;
    options: string[];
    allowMultiple: boolean;
    expiresInHours?: number;
  };
}

const VISIBILITY_LABEL = {
  public: 'visibility.public',
  followers: 'visibility.followers',
  private: 'visibility.private',
} as const satisfies Record<PostVisibility, string>;

/** Facebook-style launcher and popup composer, shared by /community and mobile web Home. */
export function CommunityComposer({
  onSubmit,
  onLoginRequired,
  openRef,
}: {
  onSubmit: (value: CommunityComposerValue) => Promise<void>;
  onLoginRequired?: () => void;
  /** Lets the page open the composer (e.g. "Write the first post" on an empty feed). */
  openRef?: { current: (() => void) | null };
}) {
  const t = useT('community');
  const tv = useT('videos');
  const tl = useT('live');
  const navigate = useNavigate();
  const auth = useContext(AuthContext);
  const signedIn = auth?.status === 'authenticated';
  const [open, setOpen] = useState(false);
  const [body, setBody] = useState('');
  const [location, setLocation] = useState('');
  const [visibility, setVisibility] = useState<PostVisibility>('public');
  const [pollEnabled, setPollEnabled] = useState(false);
  const [pollQuestion, setPollQuestion] = useState('');
  const [pollOptions, setPollOptions] = useState(['', '']);
  const [pollMultiple, setPollMultiple] = useState(false);
  const [pollExpiry, setPollExpiry] = useState('24');
  const [items, setItems] = useState<ComposerMedia[]>([]);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [limits, setLimits] = useState<VideoLimitsDTO>();
  const [liveSetupOpen, setLiveSetupOpen] = useState(false);
  const [liveTitle, setLiveTitle] = useState('');
  const [liveAccess, setLiveAccess] = useState<LiveAccess>('public');
  const [liveBusy, setLiveBusy] = useState(false);
  const [liveError, setLiveError] = useState('');
  const imageInput = useRef<HTMLInputElement>(null);
  const videoInput = useRef<HTMLInputElement>(null);
  const uploadHandle = useRef<UploadHandle | undefined>(undefined);
  const abort = useRef<AbortController | undefined>(undefined);
  const ownedVideoIds = useRef(new Set<string>());
  const previews = useRef(new Set<string>());
  useEffect(
    () => () => {
      uploadHandle.current?.abort();
      abort.current?.abort();
      // Composer dismissal does not orphan one-time video uploads or temporary photo objects.
      for (const id of ownedVideoIds.current)
        void api.request('DELETE', `/videos/${id}`).catch(() => undefined);
      for (const preview of previews.current) URL.revokeObjectURL(preview);
    },
    [],
  );

  const discard = async (item: ComposerMedia) => {
    setItems((all) => all.filter((x) => x !== item));
    previews.current.delete(item.preview);
    URL.revokeObjectURL(item.preview);
    if (item.photoKey)
      await api.request('DELETE', `/posts/photos/${item.photoKey}`).catch(() => undefined);
    if (item.mediaId) {
      ownedVideoIds.current.delete(item.mediaId);
      await api.request('DELETE', `/videos/${item.mediaId}`).catch(() => undefined);
    }
  };

  const addImages = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (!files.length) return;
    if (items.some((x) => x.kind === 'video') || items.length + files.length > POST_LIMITS.media) {
      setError(t('composer.mediaLimit'));
      return;
    }
    setError(undefined);
    for (const file of files) {
      const preview = URL.createObjectURL(file);
      previews.current.add(preview);
      setItems((all) => [
        ...all,
        { kind: 'image', preview, name: file.name, progress: 0, state: 'uploading' },
      ]);
      const controller = new AbortController();
      abort.current = controller;
      try {
        const uploaded = await api.request<{ key: string; url: string; mimeType: string }>(
          'POST',
          '/posts/photos',
          { body: file, signal: controller.signal },
        );
        setItems((all) =>
          all.map((x) =>
            x.preview === preview
              ? { ...x, photoKey: uploaded.key, url: uploaded.url, state: 'ready', progress: 1 }
              : x,
          ),
        );
      } catch (e) {
        URL.revokeObjectURL(preview);
        previews.current.delete(preview);
        setItems((all) => all.filter((x) => x.preview !== preview));
        setError(errorMessage(e));
        break;
      }
    }
  };

  const addVideo = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (items.length) return setError(t('composer.videoOnly'));
    setError(undefined);
    const preview = URL.createObjectURL(file);
    previews.current.add(preview);
    const row: ComposerMedia = {
      kind: 'video',
      preview,
      name: file.name,
      progress: 0,
      state: 'uploading',
    };
    setItems([row]);
    try {
      const rules = limits ?? (await api.request<VideoLimitsDTO>('GET', '/videos/limits'));
      setLimits(rules);
      const fileIssue = validateVideoFile(file, rules);
      if (fileIssue) {
        const key = !rules.mimeTypes.includes(file.type)
          ? 'upload.file.type'
          : file.size <= 0
            ? 'upload.file.empty'
            : 'upload.file.tooLarge';
        setItems((all) =>
          all.map((item) => (item.preview === preview ? { ...item, state: 'failed' } : item)),
        );
        setError(tv(key, { mb: Math.floor(rules.maxUploadBytes / 1024 / 1024) }));
        return;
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
      row.mediaId = ticket.video.id;
      ownedVideoIds.current.add(ticket.video.id);
      uploadHandle.current = uploadToProvider(
        file,
        ticket.upload,
        resolveUploadUrl(
          ticket.upload.url,
          import.meta.env.VITE_API_BASE_URL ?? '',
          window.location.origin,
        ),
        (progress) =>
          setItems((all) => all.map((x) => (x.preview === preview ? { ...x, progress } : x))),
      );
      await uploadHandle.current.promise;
      setItems((all) =>
        all.map((x) => (x.preview === preview ? { ...x, state: 'processing', progress: 1 } : x)),
      );
      for (let i = 0; i < 120; i++) {
        const result = await api.request<{ video: VideoDTO }>(
          'POST',
          `/videos/${ticket.video.id}/refresh`,
        );
        if (
          result.video.processing.state === 'ready' ||
          result.video.processing.state === 'processing'
        ) {
          setItems((all) =>
            all.map((x) =>
              x.preview === preview
                ? {
                    ...x,
                    mediaId: ticket.video.id,
                    state: result.video.processing.state === 'ready' ? 'ready' : 'processing',
                  }
                : x,
            ),
          );
          if (
            result.video.processing.state === 'ready' ||
            result.video.processing.state === 'processing'
          )
            break;
        }
        if (result.video.processing.state === 'failed')
          throw new Error(result.video.processing.failure?.message ?? t('composer.videoFailed'));
        await new Promise((resolve) => setTimeout(resolve, 2500));
      }
    } catch (e) {
      setItems((all) => all.map((x) => (x.preview === preview ? { ...x, state: 'failed' } : x)));
      setError(
        e instanceof UploadError
          ? tv(`upload.error.${e.uploadCode}`, { status: e.httpStatus ?? '' })
          : errorMessage(e),
      );
    }
  };

  const close = async () => {
    uploadHandle.current?.abort();
    abort.current?.abort();
    await Promise.all(items.map(discard));
    setItems([]);
    setBody('');
    setLocation('');
    setVisibility('public');
    setPollEnabled(false);
    setPollQuestion('');
    setPollOptions(['', '']);
    setPollMultiple(false);
    setPollExpiry('24');
    setError(undefined);
    setOpen(false);
  };

  const submit = async () => {
    if (!body.trim() && !items.length && !pollEnabled && !location.trim())
      return setError(t('composer.contentRequired'));
    if (items.some((x) => x.state === 'uploading' || x.state === 'processing'))
      return setError(t('composer.waitForUpload'));
    if (items.some((x) => x.state === 'failed')) return setError(t('composer.removeFailed'));
    const candidate = {
      body: body.trim(),
      visibility,
      ...(location.trim() ? { location: { name: location.trim() } } : {}),
      media: items.map((x) => ({
        kind: x.kind,
        ...(x.photoKey ? { photoKey: x.photoKey } : {}),
        ...(x.mediaId ? { mediaId: x.mediaId } : {}),
      })),
      ...(pollEnabled
        ? {
            poll: {
              question: pollQuestion,
              options: pollOptions,
              allowMultiple: pollMultiple,
              ...(pollExpiry ? { expiresInHours: Number(pollExpiry) } : {}),
            },
          }
        : {}),
    };
    const parsed = createPostSchema.safeParse(candidate);
    if (!parsed.success) return setError(t('poll.invalid'));
    setBusy(true);
    setError(undefined);
    try {
      await onSubmit(parsed.data);
      ownedVideoIds.current.clear();
      for (const preview of previews.current) URL.revokeObjectURL(preview);
      previews.current.clear();
      setItems([]);
      setBody('');
      setLocation('');
      setVisibility('public');
      setPollEnabled(false);
      setPollQuestion('');
      setPollOptions(['', '']);
      setPollMultiple(false);
      setPollExpiry('24');
      setOpen(false);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const openComposer = () => {
    if (!signedIn) {
      onLoginRequired?.();
      return false;
    }
    setOpen(true);
    return true;
  };
  useEffect(() => {
    if (!openRef) return;
    openRef.current = () => void openComposer();
    return () => {
      openRef.current = null;
    };
  });
  const openLiveSetup = () => {
    if (!signedIn) return onLoginRequired?.();
    setLiveError('');
    setLiveSetupOpen(true);
  };
  const startLive = async () => {
    const parsed = createLiveSchema.safeParse({
      title: liveTitle,
      access: liveAccess,
      mode: 'whip',
    });
    if (!parsed.success)
      return setLiveError(
        Object.values(localizeFieldErrors(fieldErrorsFromZod(parsed.error)))[0] ?? tl('host.title'),
      );
    setLiveBusy(true);
    setLiveError('');
    try {
      const created = await api.request<{ live: LiveDTO; ingest: LiveIngest }>('POST', '/live', {
        body: parsed.data,
      });
      setLiveSetupOpen(false);
      navigate('/live/host', { state: { live: created.live, ingest: created.ingest } });
    } catch (e) {
      setLiveError(
        (e as { code?: string }).code === 'LIVE_HOST_REQUIRED'
          ? tl('host.notAllowed')
          : errorMessage(e),
      );
    } finally {
      setLiveBusy(false);
    }
  };

  return (
    <>
      <section className="community-composer-launcher" aria-label={t('composer.createAria')}>
        <div className="community-composer-launcher__row">
          <span className="community-composer-launcher__avatar" aria-hidden="true">
            {auth?.user?.displayName?.slice(0, 1) ?? 'F'}
          </span>
          <button type="button" onClick={openComposer} aria-label={t('composer.open')}>
            {t('composer.placeholder')}
          </button>
        </div>
        <div className="community-composer-launcher__actions">
          <button
            type="button"
            onClick={() => {
              if (openComposer()) imageInput.current?.click();
            }}
          >
            <span aria-hidden="true">🖼</span> {t('composer.quickImage')}
          </button>
          <button
            type="button"
            onClick={() => {
              if (openComposer()) videoInput.current?.click();
            }}
          >
            <span aria-hidden="true">🎬</span> {t('composer.quickVideo')}
          </button>
          <button
            type="button"
            onClick={openLiveSetup}
            className="community-composer-launcher__live"
          >
            <span aria-hidden="true">🔴</span> {t('composer.quickLive')}
          </button>
        </div>
      </section>
      <input
        ref={imageInput}
        hidden
        type="file"
        accept="image/jpeg,image/png,image/webp"
        multiple
        onChange={(e) => void addImages(e)}
        aria-label={t('composer.quickImage')}
      />
      <input
        ref={videoInput}
        hidden
        type="file"
        accept="video/*"
        onChange={(e) => void addVideo(e)}
        aria-label={t('composer.quickVideo')}
      />
      <Modal
        open={open}
        onClose={() => void close()}
        title={t('composer.title')}
        className="community-composer-modal"
        fullscreenOnPhone
        footer={<Button onClick={() => void close()}>{t('common.cancel')}</Button>}
        primaryAction={
          <Button variant="primary" loading={busy} onClick={() => void submit()}>
            {t('feed.post')}
          </Button>
        }
      >
        <div className="community-composer">
          {error && (
            <p role="alert" className="community-composer__error">
              {error}
            </p>
          )}
          <Textarea
            label={t('composer.label')}
            rows={5}
            maxLength={POST_LIMITS.body}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder={t('composer.placeholder')}
          />
          <TextField
            label={t('composer.location')}
            value={location}
            maxLength={120}
            onChange={(event) => setLocation(event.target.value)}
          />
          <div className="community-composer__media">
            {items.map((item) => (
              <article key={item.preview} className="community-composer__item">
                {item.kind === 'image' ? (
                  <img src={item.preview} alt={item.name} />
                ) : (
                  <video src={item.preview} muted controls playsInline />
                )}
                <div>
                  <strong>{item.name}</strong>
                  <progress
                    max={1}
                    value={item.progress}
                    aria-label={t('composer.uploadProgress')}
                  />
                  <span>
                    {t(
                      item.state === 'processing'
                        ? 'composer.videoProcessing'
                        : item.state === 'failed'
                          ? 'composer.videoFailed'
                          : item.state === 'ready'
                            ? 'composer.uploadReady'
                            : 'composer.uploading',
                    )}
                  </span>
                  <Button size="sm" onClick={() => void discard(item)}>
                    {t('common.remove')}
                  </Button>
                </div>
              </article>
            ))}
          </div>
          <div className="community-composer__tools">
            <Button
              disabled={items.length >= POST_LIMITS.media || items.some((x) => x.kind === 'video')}
              onClick={() => imageInput.current?.click()}
            >
              {t('composer.quickImage')}
            </Button>
            <Button disabled={items.length > 0} onClick={() => videoInput.current?.click()}>
              {t('composer.quickVideo')}
            </Button>
            <Select
              label={t('composer.visibility')}
              value={visibility}
              onChange={(e) => setVisibility(e.target.value as PostVisibility)}
            >
              {POST_VISIBILITIES.map((v) => (
                <option key={v} value={v}>
                  {t(VISIBILITY_LABEL[v])}
                </option>
              ))}
            </Select>
            <Button onClick={() => setPollEnabled((enabled) => !enabled)}>
              {pollEnabled ? t('poll.remove') : t('poll.add')}
            </Button>
          </div>
          {pollEnabled && (
            <fieldset className="community-composer__poll">
              <legend>{t('poll.title')}</legend>
              <TextField
                label={t('poll.question')}
                value={pollQuestion}
                maxLength={200}
                onChange={(event) => setPollQuestion(event.target.value)}
              />
              {pollOptions.map((option, index) => (
                <div className="ds-row" key={index}>
                  <TextField
                    label={t('poll.option', { index: index + 1 })}
                    value={option}
                    maxLength={100}
                    onChange={(event) =>
                      setPollOptions((all) =>
                        all.map((current, optionIndex) =>
                          optionIndex === index ? event.target.value : current,
                        ),
                      )
                    }
                  />
                  {pollOptions.length > 2 && (
                    <Button
                      size="sm"
                      onClick={() =>
                        setPollOptions((all) =>
                          all.filter((_, optionIndex) => optionIndex !== index),
                        )
                      }
                    >
                      {t('common.remove')}
                    </Button>
                  )}
                </div>
              ))}
              {pollOptions.length < 6 && (
                <Button size="sm" onClick={() => setPollOptions((all) => [...all, ''])}>
                  {t('poll.addOption')}
                </Button>
              )}
              <label>
                <input
                  type="checkbox"
                  checked={pollMultiple}
                  onChange={(event) => setPollMultiple(event.target.checked)}
                />
                {t('poll.multiple')}
              </label>
              <TextField
                type="number"
                label={t('poll.expiry')}
                min={1}
                max={720}
                value={pollExpiry}
                onChange={(event) => setPollExpiry(event.target.value)}
              />
            </fieldset>
          )}
        </div>
      </Modal>
      <Modal
        open={liveSetupOpen}
        onClose={() => setLiveSetupOpen(false)}
        title={tl('host.create')}
        className="community-live-setup-modal"
        fullscreenOnPhone
        footer={<Button onClick={() => setLiveSetupOpen(false)}>{t('common.cancel')}</Button>}
        primaryAction={
          <Button variant="primary" loading={liveBusy} onClick={() => void startLive()}>
            {tl('host.create')}
          </Button>
        }
      >
        <p>{t('composer.liveSetupIntro')}</p>
        {liveError && (
          <p role="alert" className="community-composer__error">
            {liveError}
            {liveError === tl('host.notAllowed') && (
              <>
                {' '}
                <Link to="/farms/owner-request">{tl('host.applyOwner')}</Link>
                {' · '}
                <Link to="/farms/seller">{tl('host.applySeller')}</Link>
              </>
            )}
          </p>
        )}
        <TextField
          label={tl('host.title')}
          value={liveTitle}
          maxLength={120}
          onChange={(event) => setLiveTitle(event.target.value)}
        />
        <Select
          label={tl('host.whoCanWatch')}
          value={liveAccess}
          onChange={(event) => setLiveAccess(event.target.value as LiveAccess)}
        >
          {LIVE_ACCESS.map((access) => (
            <option key={access} value={access}>
              {tl(`host.access.${access}`)}
            </option>
          ))}
        </Select>
        <p>{tl('host.modeBrowser')}</p>
      </Modal>
    </>
  );
}
