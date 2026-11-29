import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  LIVE_ACCESS,
  type CursorPage,
  type LiveAccess,
  type LiveDTO,
  type LiveIngest,
  type PlaybackInfo,
  type VideoLimitsDTO,
} from '@farmplus/shared-types';
import {
  createLiveSchema,
  fieldErrorsFromDetails,
  fieldErrorsFromZod,
  type FieldErrors,
} from '@farmplus/validation';
import { api } from '../../api';
import { useAuth } from '../../auth/AuthContext';
import {
  Alert,
  Badge,
  Button,
  Card,
  Modal,
  Select,
  TextField,
  Textarea,
} from '../../components/ui';
import { useT } from '../../i18n';
import { errorMessage } from '../../lib/format';
import { pollWhileVisible } from '../../lib/poll';
import { useAsync } from '../../lib/useAsync';
import { localizeFieldErrors } from '../community/localize';
import { Player } from '../videos/Player';
import '../videos/videos.css';

const KEY_VISIBLE_MS = 60_000;

/** `/live/host` — create, monitor and end your live stream. Only the host ever sees the stream key. */
export default function LiveHostPage() {
  const t = useT('live');
  const location = useLocation();
  const handoff = location.state as { live?: LiveDTO; ingest?: LiveIngest } | null;
  // Whether this account may host (farm owners and approved sellers): said up front, not after "Create" (QA, 28 Nov).
  const eligibility = useAsync(
    (signal) => api.request<{ canHost: boolean }>('GET', '/live/eligibility', { signal }),
    [],
  );
  const notHost = eligibility.data?.canHost === false;
  const { user } = useAuth();
  const me = user?.id;
  const [live, setLive] = useState<LiveDTO | null | undefined>(() => handoff?.live ?? undefined);
  const [ingest, setIngest] = useState<LiveIngest | undefined>(() => handoff?.ingest);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [access, setAccess] = useState<LiveAccess>('public');
  const [mode, setMode] = useState<'rtmps' | 'whip'>('rtmps');
  const [errors, setErrors] = useState<FieldErrors>({});
  const [busy, setBusy] = useState(false);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [muted, setMuted] = useState(true);
  const hideTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [whipUrl, setWhipUrl] = useState<string | undefined>(() => handoff?.ingest?.whipUrl);
  // VIDEO_PROVIDER=none: a new live cannot be created (an existing one is still shown and can be ended).
  const limits = useAsync(
    (signal) => api.request<VideoLimitsDTO>('GET', '/videos/limits', { signal }),
    [],
  );
  const disabled = limits.data?.provider === 'none';

  const refresh = useCallback(async () => {
    if (!me) return;
    try {
      for (const state of ['live', 'created'] as const) {
        const page = await api.request<CursorPage<LiveDTO>>('GET', '/live', {
          query: { state, hostId: me, limit: 1 },
        });
        if (page.items[0]) return setLive(page.items[0]);
      }
      setLive(null);
    } catch (e) {
      setErrors({ _form: errorMessage(e) });
    }
  }, [me]);

  useEffect(() => {
    // Initial load, then follow the state while a session exists.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh();
    const stopPolling = pollWhileVisible(() => void refresh(), 5000);
    return () => {
      stopPolling();
      clearTimeout(hideTimer.current);
    };
  }, [refresh]);

  const showIngest = (value: LiveIngest) => {
    if (value.whipUrl) setWhipUrl(value.whipUrl);
    setIngest(value);
    clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => setIngest(undefined), KEY_VISIBLE_MS); // the key does not stay on screen
  };

  const create = async (event: FormEvent) => {
    event.preventDefault();
    const payload = {
      title: title.trim(),
      access,
      mode,
      ...(description.trim() ? { description: description.trim() } : {}),
    };
    const parsed = createLiveSchema.safeParse(payload);
    if (!parsed.success) return setErrors(localizeFieldErrors(fieldErrorsFromZod(parsed.error)));
    setBusy(true);
    setErrors({});
    try {
      const res = await api.request<{ live: LiveDTO; ingest: LiveIngest }>('POST', '/live', {
        body: parsed.data,
      });
      setLive(res.live);
      showIngest(res.ingest);
    } catch (e) {
      const mapped = fieldErrorsFromDetails(
        (e as { details?: { path: string; message: string }[] }).details,
      );
      setErrors(
        Object.keys(mapped).length ? localizeFieldErrors(mapped) : { _form: errorMessage(e) },
      );
    } finally {
      setBusy(false);
    }
  };

  const reveal = async () => {
    if (!live) return;
    setBusy(true);
    try {
      showIngest(await api.request<LiveIngest>('POST', `/live/${live.id}/ingest`));
    } catch (e) {
      setErrors({ _form: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  const end = async () => {
    if (!live) return;
    setBusy(true);
    try {
      await api.request('POST', `/live/${live.id}/end`);
      setIngest(undefined);
      setLive(null);
      setWhipUrl(undefined);
      setConfirmEnd(false);
    } catch (e) {
      setErrors({ _form: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  if (live === undefined) return <p role="status">{t('common.loading')}</p>;
  return (
    <>
      <p>
        <Link to="/live">{t('common.backToLive')}</Link>
      </p>
      <h1>{t('common.goLive')}</h1>
      {errors['_form'] && <Alert tone="danger">{errors['_form']}</Alert>}

      {live === null && disabled ? (
        <Alert tone="info" data-tour="live-unavailable">
          {t('host.unavailable')}
        </Alert>
      ) : live === null ? (
        <form onSubmit={create} noValidate>
          <Card>
            <p data-tour="live-intro">{t('host.intro')}</p>
            {notHost && (
              <Alert tone="warning">
                {t('host.notAllowed')} <Link to="/farms/owner-request">{t('host.applyOwner')}</Link>
                {' · '}
                <Link to="/farms/seller">{t('host.applySeller')}</Link>
              </Alert>
            )}
            <TextField
              data-tour="live-title"
              label={t('host.title')}
              value={title}
              maxLength={120}
              onChange={(e) => setTitle(e.target.value)}
              error={errors['title']}
            />
            <Textarea
              data-tour="live-description"
              label={t('host.description')}
              rows={2}
              maxLength={500}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              error={errors['description']}
            />
            <Select
              data-tour="live-access"
              label={t('host.whoCanWatch')}
              value={access}
              onChange={(e) => setAccess(e.target.value as LiveAccess)}
            >
              {LIVE_ACCESS.map((a) => (
                <option key={a} value={a}>
                  {t(`host.access.${a}`)}
                </option>
              ))}
            </Select>
            <Select
              label={t('host.mode')}
              value={mode}
              onChange={(e) => setMode(e.target.value as 'rtmps' | 'whip')}
            >
              <option value="rtmps">{t('host.modeRtmps')}</option>
              <option value="whip">{t('host.modeBrowser')}</option>
            </Select>
            <Button
              type="submit"
              variant="primary"
              loading={busy}
              disabled={notHost}
              data-tour="live-create"
            >
              {t('host.create')}
            </Button>
          </Card>
        </form>
      ) : (
        <>
          <Card title={live.title} headingLevel={2} data-tour="live-session">
            <p>
              <Badge tone={live.state === 'live' ? 'danger' : 'warning'}>
                {t(`host.state.${live.state}`)}
              </Badge>{' '}
              · {t(`host.accessShown.${live.access}`)}
            </p>
            {live.moderationNotice && <Alert tone="warning">{live.moderationNotice}</Alert>}
            {live.state === 'created' && <p role="status">{t('host.waiting')}</p>}
            {live.state === 'interrupted' && <p role="status">{t('host.interrupted')}</p>}
            <div className="ds-row">
              <Link to={`/live/${live.id}`} className="ds-btn">
                {t('host.openViewer')}
              </Link>
              <Button onClick={() => void reveal()} loading={busy} data-tour="live-show-settings">
                {t('host.showSettings')}
              </Button>
              <Button variant="danger" onClick={() => setConfirmEnd(true)} data-tour="live-end">
                {t('host.end')}
              </Button>
            </div>
          </Card>
          {ingest && (
            <Card
              title={t('host.settingsTitle')}
              headingLevel={2}
              style={{ marginTop: 'var(--ds-space-4)' }}
            >
              {!ingest.whipUrl && (
                <>
                  <Alert tone="warning">{t('host.keyWarning')}</Alert>
                  <p>
                    {t('host.server')} <code data-testid="ingest-url">{ingest.rtmpsUrl}</code>
                  </p>
                  <p>
                    {t('host.streamKey')} <code data-testid="ingest-key">{ingest.streamKey}</code>
                  </p>
                  <Button size="sm" onClick={() => setIngest(undefined)}>
                    {t('host.hide')}
                  </Button>
                </>
              )}
            </Card>
          )}
          {live.mode === 'whip' && whipUrl && <BrowserBroadcaster whipUrl={whipUrl} />}
          {live.mode !== 'whip' && (live.state === 'live' || live.state === 'interrupted') && (
            <div
              className="vf-feed"
              data-tour="live-preview"
              style={{ height: '50vh', overflow: 'hidden', marginTop: 'var(--ds-space-4)' }}
            >
              <Player
                live
                label={t('host.preview', { title: live.title })}
                active={live.state === 'live'}
                muted={muted}
                onToggleMute={() => setMuted((m) => !m)}
                fetchPlayback={() => api.request<PlaybackInfo>('GET', `/live/${live.id}/playback`)}
              />
            </div>
          )}
        </>
      )}
      <Modal
        open={confirmEnd}
        onClose={() => setConfirmEnd(false)}
        title={t('host.endTitle')}
        footer={
          <>
            <Button onClick={() => setConfirmEnd(false)}>{t('common.cancel')}</Button>
            <Button variant="danger" loading={busy} onClick={() => void end()}>
              {t('host.end')}
            </Button>
          </>
        }
      >
        <p>{t('host.endBody')}</p>
      </Modal>
    </>
  );
}

function BrowserBroadcaster({ whipUrl }: { whipUrl: string }) {
  const t = useT('live');
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | undefined>(undefined);
  const peer = useRef<RTCPeerConnection | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [facing, setFacing] = useState<'user' | 'environment'>('user');
  const stop = () => {
    peer.current?.close();
    peer.current = undefined;
    stream.current?.getTracks().forEach((track) => track.stop());
    stream.current = undefined;
    if (video.current) video.current.srcObject = null;
    setBusy(false);
  };
  useEffect(() => stop, []);
  const start = async () => {
    setError('');
    setBusy(true);
    try {
      const media = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: { facingMode: facing },
      });
      stream.current = media;
      if (video.current) video.current.srcObject = media;
      const pc = new RTCPeerConnection();
      peer.current = pc;
      media.getTracks().forEach((track) => pc.addTrack(track, media));
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      if (pc.iceGatheringState !== 'complete')
        await new Promise<void>((resolve) => {
          const timer = window.setTimeout(resolve, 5000);
          pc.addEventListener('icegatheringstatechange', () => {
            if (pc.iceGatheringState === 'complete') {
              clearTimeout(timer);
              resolve();
            }
          });
        });
      const response = await fetch(whipUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/sdp' },
        body: pc.localDescription?.sdp,
      });
      if (!response.ok) throw new Error(`WHIP ${response.status}`);
      await pc.setRemoteDescription({ type: 'answer', sdp: await response.text() });
    } catch (e) {
      stop();
      setError(e instanceof Error ? e.message : 'Connection failed');
    }
  };
  const switchCamera = async () => {
    const nextFacing = facing === 'user' ? 'environment' : 'user';
    try {
      const replacement = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: nextFacing } },
        audio: false,
      });
      const nextTrack = replacement.getVideoTracks()[0];
      if (!nextTrack || !stream.current) return;
      const previous = stream.current.getVideoTracks()[0];
      const sender = peer.current
        ?.getSenders()
        .find((candidate) => candidate.track?.kind === 'video');
      await sender?.replaceTrack(nextTrack);
      if (previous) {
        stream.current.removeTrack(previous);
        previous.stop();
      }
      stream.current.addTrack(nextTrack);
      replacement
        .getTracks()
        .filter((track) => track !== nextTrack)
        .forEach((track) => track.stop());
      if (video.current) video.current.srcObject = stream.current;
      setFacing(nextFacing);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Camera unavailable');
    }
  };
  return (
    <div>
      <video
        ref={video}
        autoPlay
        muted
        playsInline
        style={{ width: '100%', maxHeight: '45vh', background: '#111' }}
      />
      {error && <Alert tone="danger">{error}</Alert>}
      <div className="ds-row">
        {!busy ? (
          <Button variant="primary" onClick={() => void start()}>
            {t('host.browserStart')}
          </Button>
        ) : (
          <Button variant="danger" onClick={stop}>
            {t('host.browserStop')}
          </Button>
        )}
        {busy && <Button onClick={switchCamera}>{t('host.browserSwitchCamera')}</Button>}
        {busy && (
          <Button
            onClick={() => {
              const track = stream.current?.getVideoTracks()[0];
              if (track) track.enabled = !track.enabled;
            }}
          >
            {t('host.browserCamera')}
          </Button>
        )}
        {busy && (
          <Button
            onClick={() => {
              const track = stream.current?.getAudioTracks()[0];
              if (track) track.enabled = !track.enabled;
            }}
          >
            {t('host.browserMute')}
          </Button>
        )}
      </div>
    </div>
  );
}
