import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  LIVE_ACCESS,
  type LiveAccess,
  type LiveDTO,
  type LiveIngest,
  type VideoLimitsDTO,
} from '@farmplus/shared-types';
import { createLiveSchema, fieldErrorsFromZod } from '@farmplus/validation';
import { api } from '../../api';
import { Alert, Button, Modal, Select, TextField } from '../../components/ui';
import { useT } from '../../i18n';
import { errorMessage } from '../../lib/format';
import { cameraProblem, handOffStream, openCamera, stopStream, type Facing } from '../live/camera';
import { localizeFieldErrors } from './localize';

type Check = 'checking' | 'notHost' | 'disabled' | 'ok' | 'failed';

/**
 * "Go live" from the community: who may host and whether live is switched on are checked first (no camera prompt for
 * nothing); then the camera and microphone, a preview with front/back, mute and camera off; "Go live" creates the
 * stream and hands the open camera to the full-screen host page. Closing stops every track.
 */
export function LiveSetupDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useT('community');
  const tl = useT('live');
  const navigate = useNavigate();
  const [check, setCheck] = useState<Check>('checking');
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [facing, setFacing] = useState<Facing>('user');
  const [micOn, setMicOn] = useState(true);
  const [cameraOn, setCameraOn] = useState(true);
  const [cameraError, setCameraError] = useState<string>();
  const [title, setTitle] = useState('');
  const [access, setAccess] = useState<LiveAccess>('public');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const video = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const handedOff = useRef(false);

  const replaceStream = (next: MediaStream | null) => {
    if (streamRef.current && streamRef.current !== next) stopStream(streamRef.current);
    streamRef.current = next;
    setStream(next);
  };

  // Opening: may this account host, and is live switched on? Then the camera.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    handedOff.current = false;
    void Promise.all([
      api.request<{ canHost: boolean }>('GET', '/live/eligibility'),
      api.request<VideoLimitsDTO>('GET', '/videos/limits'),
    ])
      .then(async ([eligibility, limits]) => {
        if (cancelled) return;
        if (!eligibility.canHost) return setCheck('notHost');
        if (limits.provider === 'none') return setCheck('disabled');
        setCheck('ok');
        try {
          const media = await openCamera('user');
          if (cancelled) return stopStream(media);
          replaceStream(media);
          setCameraError(undefined);
        } catch (e) {
          if (!cancelled) setCameraError(tl(cameraProblem(e)));
        }
      })
      .catch((e) => {
        if (cancelled) return;
        setCheck('failed');
        setError(errorMessage(e));
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per opening
  }, [open]);

  /** Closing always turns the camera off, unless the host page took it. */
  const close = () => {
    if (!handedOff.current) stopStream(streamRef.current);
    streamRef.current = null;
    setStream(null);
    setCheck('checking');
    setCameraError(undefined);
    setError(undefined);
    setMicOn(true);
    setCameraOn(true);
    setFacing('user');
    onClose();
  };
  useEffect(
    () => () => {
      if (!handedOff.current) stopStream(streamRef.current);
    },
    [],
  );

  useEffect(() => {
    if (video.current) video.current.srcObject = stream;
  }, [stream]);

  const flip = async () => {
    const next: Facing = facing === 'user' ? 'environment' : 'user';
    try {
      const media = await openCamera(next);
      media.getAudioTracks().forEach((track) => (track.enabled = micOn));
      media.getVideoTracks().forEach((track) => (track.enabled = cameraOn));
      replaceStream(media);
      setFacing(next);
    } catch (e) {
      setCameraError(tl(cameraProblem(e)));
    }
  };
  const toggle = (kind: 'audio' | 'video') => {
    const tracks = kind === 'audio' ? stream?.getAudioTracks() : stream?.getVideoTracks();
    const on = kind === 'audio' ? !micOn : !cameraOn;
    tracks?.forEach((track) => (track.enabled = on));
    if (kind === 'audio') setMicOn(on);
    else setCameraOn(on);
  };

  const start = async () => {
    const parsed = createLiveSchema.safeParse({ title, access, mode: 'whip' });
    if (!parsed.success)
      return setError(
        Object.values(localizeFieldErrors(fieldErrorsFromZod(parsed.error)))[0] ?? tl('host.title'),
      );
    if (!streamRef.current) return setError(cameraError ?? tl('host.cameraFailed'));
    setBusy(true);
    setError(undefined);
    try {
      const created = await api.request<{ live: LiveDTO; ingest: LiveIngest }>('POST', '/live', {
        body: parsed.data,
      });
      handOffStream(streamRef.current, facing);
      handedOff.current = true;
      close();
      navigate('/live/host', { state: { live: created.live, ingest: created.ingest } });
    } catch (e) {
      const code = (e as { code?: string }).code;
      setError(code === 'LIVE_HOST_REQUIRED' ? tl('host.notAllowed') : errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={close}
      title={tl('host.create')}
      className="community-live-setup-modal"
      fullscreenOnPhone
      footer={<Button onClick={close}>{t('common.cancel')}</Button>}
      primaryAction={
        check === 'ok' ? (
          <Button variant="primary" loading={busy} disabled={!stream} onClick={() => void start()}>
            {tl('host.start')}
          </Button>
        ) : undefined
      }
    >
      {check === 'checking' && <p role="status">{tl('host.preparing')}</p>}
      {check === 'notHost' && (
        <Alert tone="info">
          {tl('host.notAllowed')} <Link to="/farms/owner-request">{tl('host.applyOwner')}</Link>
          {' · '}
          <Link to="/farms/seller">{tl('host.applySeller')}</Link>
        </Alert>
      )}
      {check === 'disabled' && <Alert tone="info">{t('composer.videoNotEnabled')}</Alert>}
      {error && (
        <p role="alert" className="community-composer__error">
          {error}
        </p>
      )}
      {check === 'ok' && (
        <div className="community-live-setup">
          <div className="community-live-setup__preview">
            <video
              ref={video}
              autoPlay
              muted
              playsInline
              aria-label={tl('host.previewLabel')}
              className={facing === 'user' ? 'is-mirrored' : undefined}
            />
            {!stream && !cameraError && <p role="status">{tl('host.preparing')}</p>}
            {cameraError && (
              <p role="alert" className="community-live-setup__problem">
                {cameraError}
              </p>
            )}
          </div>
          {stream && (
            <div className="community-live-setup__controls">
              <Button onClick={() => void flip()}>{tl('host.browserSwitchCamera')}</Button>
              <Button aria-pressed={!micOn} onClick={() => toggle('audio')}>
                {micOn ? tl('host.micOff') : tl('host.micOn')}
              </Button>
              <Button aria-pressed={!cameraOn} onClick={() => toggle('video')}>
                {cameraOn ? tl('host.cameraOff') : tl('host.cameraOn')}
              </Button>
            </div>
          )}
          {cameraError && (
            <Button
              onClick={() => {
                setCameraError(undefined);
                void openCamera(facing)
                  .then(replaceStream)
                  .catch((e) => setCameraError(tl(cameraProblem(e))));
              }}
            >
              {tl('host.tryCameraAgain')}
            </Button>
          )}
          <TextField
            label={tl('host.title')}
            value={title}
            maxLength={120}
            onChange={(event) => setTitle(event.target.value)}
          />
          <Select
            label={tl('host.whoCanWatch')}
            value={access}
            onChange={(event) => setAccess(event.target.value as LiveAccess)}
          >
            {LIVE_ACCESS.map((value) => (
              <option key={value} value={value}>
                {tl(`host.access.${value}`)}
              </option>
            ))}
          </Select>
        </div>
      )}
    </Modal>
  );
}
