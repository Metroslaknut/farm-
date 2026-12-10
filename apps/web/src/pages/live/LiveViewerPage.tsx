import { useEffect, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  REALTIME_EVENTS,
  type CursorPage,
  type LiveCommentDTO,
  type LiveDTO,
  type PlaybackInfo,
} from '@farmplus/shared-types';
import { createLiveCommentSchema } from '@farmplus/validation';
import { api } from '../../api';
import { Alert, Badge, Button, TextField } from '../../components/ui';
import { useT } from '../../i18n';
import { errorMessage } from '../../lib/format';
import { pollWhileVisible } from '../../lib/poll';
import { useInbox } from '../../lib/inbox';
import { ReportDialog } from '../community/ReportDialog';
import { Player } from '../videos/Player';
import { WebRtcPlayer } from './WebRtcPlayer';
import '../videos/videos.css';
import './live-viewer.css';

const BANNER = {
  created: 'viewer.banner.created',
  scheduled: 'viewer.banner.scheduled',
  live: undefined,
  interrupted: 'viewer.banner.interrupted',
  ended: 'viewer.banner.ended',
  failed: 'viewer.banner.failed',
} as const satisfies Record<LiveDTO['state'], string | undefined>;

/** `/live/:id` — watch a live session. Polls its state so it follows the host through start, interruptions and the end. */
export default function LiveViewerPage() {
  const t = useT('live');
  const { id = '' } = useParams();
  const { client } = useInbox();
  const [live, setLive] = useState<LiveDTO>();
  const [comments, setComments] = useState<LiveCommentDTO[]>([]);
  const [commentBody, setCommentBody] = useState('');
  const [chatBusy, setChatBusy] = useState(false);
  const [chatError, setChatError] = useState<string>();
  const [error, setError] = useState<string>();
  const [muted, setMuted] = useState(false);
  const [report, setReport] = useState(false);
  const [reported, setReported] = useState(false);
  const [gone, setGone] = useState(false);

  useEffect(() => {
    let stop = false;
    const load = async () => {
      try {
        const res = await api.request<{ live: LiveDTO }>('GET', `/live/${id}`);
        if (stop) return;
        setLive(res.live);
        setError(undefined);
      } catch (e) {
        // A stream that disappears (ended + removed, or no longer visible) is reported once and polling stops.
        if (stop) return;
        // Once a stream is over it is no longer readable by viewers (404): tell them, instead of keeping a stale state.
        if ((e as { status?: number }).status === 404) setGone(true);
        else setError(errorMessage(e));
      }
    };
    void load();
    const stopPolling = pollWhileVisible(() => void load(), 5000);
    return () => {
      stop = true;
      stopPolling();
    };
  }, [id]);

  useEffect(() => {
    let active = true;
    const loadComments = async () => {
      try {
        const page = await api.request<CursorPage<LiveCommentDTO>>('GET', `/live/${id}/comments`, {
          query: { limit: 30 },
        });
        if (active) setComments(page.items);
      } catch (error) {
        if (active) setChatError(errorMessage(error));
      }
    };
    const appendComment = (comment: LiveCommentDTO) => {
      if (comment.liveId !== id) return;
      setComments((current) =>
        current.some((item) => item.id === comment.id) ? current : [...current, comment].slice(-50),
      );
    };
    const updateViewers = (payload: {
      liveId: string;
      viewerCount?: number;
      peakViewerCount?: number;
      revoked?: boolean;
    }) => {
      if (payload.liveId !== id) return;
      if (payload.revoked) {
        setGone(true);
        return;
      }
      setLive((current) =>
        current
          ? {
              ...current,
              ...(payload.viewerCount !== undefined ? { viewerCount: payload.viewerCount } : {}),
              ...(payload.peakViewerCount !== undefined
                ? { peakViewerCount: payload.peakViewerCount }
                : {}),
            }
          : current,
      );
    };
    const offComment = client?.on(REALTIME_EVENTS.liveComment, appendComment);
    const offViewers = client?.on(REALTIME_EVENTS.liveViewers, updateViewers);
    const offResync = client?.onResync(() => void loadComments());
    if (!gone) {
      if (client) void client.joinLive(id);
      void loadComments();
    }
    const stopPolling = gone
      ? () => undefined
      : pollWhileVisible(() => void loadComments(), 10_000);
    let heartbeat: ReturnType<typeof setInterval> | undefined;
    const recordHeartbeat = async () => {
      try {
        const result = await api.request<{
          liveId: string;
          viewerCount: number;
          peakViewerCount: number;
        }>('POST', `/live/${id}/viewers/heartbeat`);
        updateViewers(result);
      } catch (error) {
        if (active) setError(errorMessage(error));
      }
    };
    if (!gone && live?.state === 'live') {
      void recordHeartbeat();
      heartbeat = setInterval(() => void recordHeartbeat(), 20_000);
    }
    return () => {
      active = false;
      stopPolling();
      if (heartbeat) clearInterval(heartbeat);
      offComment?.();
      offViewers?.();
      offResync?.();
      client?.leaveLive(id);
      void api.request('DELETE', `/live/${id}/viewers/heartbeat`).catch(() => undefined);
    };
  }, [client, gone, id, live?.state]);

  const submitComment = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const parsed = createLiveCommentSchema.safeParse({ body: commentBody });
    if (!parsed.success) return setChatError(t('viewer.chatInvalid'));
    setChatBusy(true);
    setChatError(undefined);
    try {
      const result = await api.request<{ comment: LiveCommentDTO }>(
        'POST',
        `/live/${id}/comments`,
        { body: parsed.data },
      );
      setComments((current) =>
        current.some((item) => item.id === result.comment.id)
          ? current
          : [...current, result.comment].slice(-50),
      );
      setCommentBody('');
    } catch (error) {
      setChatError(errorMessage(error));
    } finally {
      setChatBusy(false);
    }
  };

  if (gone && !live) return <Alert tone="info">{t('viewer.gone')}</Alert>;
  if (error && !live) return <Alert tone="danger">{error}</Alert>;
  if (!live) return <p role="status">{t('common.loading')}</p>;
  const state = gone ? 'ended' : live.state;
  const watching = state === 'live' || state === 'interrupted';
  return (
    <div className={watching ? 'live-viewer live-viewer--watching' : 'live-viewer'}>
      {/* Phones, while watching: laid over the top of the full-screen video. */}
      <div className="live-viewer__head">
        <p>
          <Link to="/community">{t('common.backToCommunity')}</Link>
        </p>
        <div className="ds-row" style={{ justifyContent: 'space-between' }}>
          <h1>{live.title}</h1>
          <Badge tone={state === 'live' ? 'danger' : 'warning'}>
            {state === 'live' ? t('common.live') : t(`viewer.state.${state}`)}
          </Badge>
        </div>
        <p>
          {t('common.hostedBy')}{' '}
          <Link to={`/community/users/${live.host.id}`}>{live.host.displayName}</Link>
          {' · '}
          {t('viewer.viewers', { count: live.viewerCount ?? 0 })}
        </p>
      </div>
      {live.description && <p>{live.description}</p>}
      {live.moderationNotice && <Alert tone="warning">{live.moderationNotice}</Alert>}
      {BANNER[state] && <Alert tone="info">{t(BANNER[state])}</Alert>}
      {reported && <Alert tone="info">{t('common.reported')}</Alert>}
      {error && <Alert tone="warning">{error}</Alert>}
      {watching && (
        <>
          <div className="vf-feed live-viewer__stage">
            {live.mode === 'whip' ? (
              <WebRtcPlayer
                key={`${live.id}-${state === 'live'}`}
                label={live.title}
                active={state === 'live'}
                muted={muted}
                fetchPlayback={() => api.request<PlaybackInfo>('GET', `/live/${live.id}/playback`)}
              />
            ) : (
              <Player
                key={`${live.id}-${state === 'live'}`}
                live
                label={live.title}
                active={state === 'live'}
                muted={muted}
                onToggleMute={() => setMuted((m) => !m)}
                fetchPlayback={() => api.request<PlaybackInfo>('GET', `/live/${live.id}/playback`)}
              />
            )}
          </div>
          <section
            aria-label={t('viewer.chatTitle')}
            style={{
              marginTop: 'var(--ds-space-4)',
              border: '1px solid var(--ds-color-border)',
              borderRadius: 'var(--ds-radius-card)',
              padding: 'var(--ds-space-4)',
            }}
          >
            <h2>{t('viewer.chatTitle')}</h2>
            <div
              aria-live="polite"
              style={{ maxHeight: '16rem', overflowY: 'auto', display: 'grid', gap: '0.5rem' }}
            >
              {comments.map((comment) => (
                <p key={comment.id} style={{ margin: 0, overflowWrap: 'anywhere' }}>
                  <strong>{comment.author.displayName}:</strong> {comment.body}
                </p>
              ))}
              {!comments.length && <p>{t('viewer.chatEmpty')}</p>}
            </div>
            {state === 'live' && (
              <form onSubmit={(event) => void submitComment(event)} className="ds-row">
                <TextField
                  label={t('viewer.chatInput')}
                  value={commentBody}
                  maxLength={300}
                  onChange={(event) => setCommentBody(event.target.value)}
                />
                <Button type="submit" variant="primary" loading={chatBusy}>
                  {t('viewer.chatSend')}
                </Button>
              </form>
            )}
            {chatError && <p role="alert">{chatError}</p>}
          </section>
        </>
      )}
      {!live.viewer.isHost && state !== 'ended' && (
        <p>
          <button type="button" onClick={() => setReport(true)}>
            {t('viewer.report')}
          </button>
        </p>
      )}
      <ReportDialog
        target={report ? { type: 'live', id: live.id } : null}
        onClose={() => setReport(false)}
        onReported={() => setReported(true)}
      />
    </div>
  );
}
