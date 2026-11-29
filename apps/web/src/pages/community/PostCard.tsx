import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  POST_VISIBILITIES,
  type PostDTO,
  type PostVisibility,
  type ReactionResult,
} from '@farmplus/shared-types';
import { api } from '../../api';
import { Alert, Badge, Button, Card, DropdownMenu, Modal, Select } from '../../components/ui';
import { useT } from '../../i18n';
import { errorMessage } from '../../lib/format';
import { useDateFormat } from './localize';
import { MediaGrid } from './MediaViewer';
import { PostComposer } from './PostComposer';
import { ReportDialog } from './ReportDialog';

const VISIBILITY_LABEL = {
  public: 'visibility.public',
  followers: 'visibility.followers',
  private: 'visibility.private',
  custom: 'visibility.custom',
} as const;
const POST_VISIBILITY_LABEL = {
  public: 'visibility.public',
  followers: 'visibility.followers',
  private: 'visibility.private',
} as const satisfies Record<PostVisibility, string>;

/** One feed card: author, text, media, like, comment link and the actions the viewer may take. */
export function PostCard({
  post,
  onChange,
  onRemoved,
  detail = false,
  readOnly = false,
  onLoginRequired,
}: {
  post: PostDTO;
  onChange: (post: PostDTO) => void;
  onRemoved: (id: string) => void;
  detail?: boolean;
  readOnly?: boolean;
  onLoginRequired?: () => void;
}) {
  const t = useT('community');
  const { dateTime } = useDateFormat();
  const plural = (n: number) =>
    t(n === 1 ? 'post.commentCount.one' : 'post.commentCount.other', { count: n });
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [report, setReport] = useState(false);
  const [reported, setReported] = useState(false);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [shared, setShared] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [shareCaption, setShareCaption] = useState('');
  const [shareVisibility, setShareVisibility] = useState<PostVisibility>('public');
  const [shareBusy, setShareBusy] = useState(false);

  const shareLink = async () => {
    const url = new URL(`/community/posts/${post.id}`, window.location.origin).toString();
    try {
      if (navigator.share) await navigator.share({ url });
      else {
        await navigator.clipboard.writeText(url);
        setShared(true);
      }
    } catch (e) {
      if (e instanceof Error && e.name === 'AbortError') return;
      setError(errorMessage(e));
    }
  };

  const copyLink = async () => {
    const url = new URL(`/community/posts/${post.id}`, window.location.origin).toString();
    try {
      if (!navigator.clipboard?.writeText) return shareLink();
      await navigator.clipboard.writeText(url);
      setShared(true);
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const share = async () => {
    if (readOnly) return shareLink();
    setShareCaption('');
    setShareVisibility('public');
    setShareOpen(true);
  };

  const publishShare = async () => {
    setShareBusy(true);
    setError(undefined);
    try {
      await api.request<{ post: PostDTO }>('POST', `/posts/${post.id}/share`, {
        body: { body: shareCaption, visibility: shareVisibility },
      });
      onChange({ ...post, shareCount: (post.shareCount ?? 0) + 1 });
      setShared(true);
      setShareOpen(false);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setShareBusy(false);
    }
  };

  const toggleSave = async () => {
    if (readOnly) return onLoginRequired?.();
    setError(undefined);
    try {
      const saved = !post.viewer.saved;
      await api.request(saved ? 'POST' : 'DELETE', `/posts/${post.id}/saved`);
      onChange({ ...post, viewer: { ...post.viewer, saved } });
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const hide = async () => {
    if (readOnly) return onLoginRequired?.();
    setError(undefined);
    try {
      await api.request('POST', `/posts/${post.id}/hide`);
      onRemoved(post.id);
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const toggleLike = async () => {
    if (readOnly) return onLoginRequired?.();
    const was = post.viewer.reacted;
    // optimistic update, rolled back if the API refuses
    onChange({
      ...post,
      reactionCount: post.reactionCount + (was ? -1 : 1),
      viewer: { ...post.viewer, reacted: !was },
    });
    setError(undefined);
    try {
      const res = await api.request<ReactionResult>(
        was ? 'DELETE' : 'POST',
        `/posts/${post.id}/reactions`,
        was ? {} : { body: { type: 'like' } },
      );
      onChange({
        ...post,
        reactionCount: res.reactionCount,
        viewer: { ...post.viewer, reacted: res.reacted },
      });
    } catch (e) {
      onChange(post);
      setError(errorMessage(e));
    }
  };

  const remove = async () => {
    setBusy(true);
    try {
      await api.request('DELETE', `/posts/${post.id}`);
      setConfirmDelete(false);
      onRemoved(post.id);
    } catch (e) {
      setError(errorMessage(e));
      setConfirmDelete(false);
    } finally {
      setBusy(false);
    }
  };

  const menu = post.viewer.isAuthor
    ? [
        {
          id: 'edit',
          label: t('common.edit'),
          onSelect: () => setEditing(true),
          disabled: post.status !== 'published',
        },
        {
          id: 'delete',
          label: t('common.delete'),
          tone: 'danger' as const,
          onSelect: () => setConfirmDelete(true),
        },
      ]
    : [
        {
          id: 'report',
          label: t('common.report'),
          tone: 'danger' as const,
          onSelect: () => setReport(true),
        },
        {
          id: 'save',
          label: t(post.viewer.saved ? 'post.unsave' : 'post.save'),
          onSelect: () => void toggleSave(),
        },
        {
          id: 'hide',
          label: t('post.hide'),
          onSelect: () => void hide(),
        },
      ];

  return (
    <Card style={{ marginBottom: 'var(--ds-space-4)' }}>
      <article aria-label={t('post.aria', { name: post.author.displayName })}>
        <header className="ds-row" style={{ justifyContent: 'space-between' }}>
          <span>
            <Link to={`/community/users/${post.author.id}`}>
              <strong>{post.author.displayName}</strong>
            </Link>{' '}
            <Link to={`/community/posts/${post.id}`} className="ds-field__hint">
              {dateTime(post.createdAt)}
            </Link>
            {post.editedAt && <span className="ds-field__hint"> · {t('common.edited')}</span>}{' '}
            {post.visibility !== 'public' && <Badge>{t(VISIBILITY_LABEL[post.visibility])}</Badge>}
          </span>
          <DropdownMenu label={t('post.actions')} items={menu} align="end" />
        </header>

        {post.moderationNotice && <Alert tone="warning">{post.moderationNotice}</Alert>}
        {post.kind === 'live' && (
          <p>
            <Link to={post.liveSessionId ? `/live/${post.liveSessionId}` : '/live'}>
              <Badge tone={post.liveState === 'live' ? 'danger' : 'warning'}>
                {t(post.liveState === 'live' ? 'post.liveNow' : 'post.liveEnded')}
              </Badge>
            </Link>
          </p>
        )}
        {reported && <Alert tone="info">{t('common.reported')}</Alert>}
        {error && <Alert tone="danger">{error}</Alert>}

        {editing ? (
          <PostComposer
            initial={{ body: post.body, media: post.media, visibility: post.visibility }}
            submitLabel={t('post.saveChanges')}
            onCancel={() => setEditing(false)}
            onSubmit={async (value) => {
              const res = await api.request<{ post: PostDTO }>('PATCH', `/posts/${post.id}`, {
                body: {
                  ...value,
                  media: value.media.map((media, index) => {
                    const existing = post.media[index];
                    return existing?.mediaId && media.kind === 'video' && !media.url
                      ? { ...media, mediaId: existing.mediaId }
                      : media;
                  }),
                },
              });
              onChange(res.post);
              setEditing(false);
            }}
          />
        ) : (
          <>
            {post.body && (
              <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                {renderHashtags(post.body)}
              </p>
            )}
            {post.location && (
              <p className="ds-field__hint">{t('post.location', { name: post.location.name })}</p>
            )}
            {!!post.taggedUsers?.length && (
              <p className="ds-field__hint">
                {t('post.taggedUsers', {
                  names: post.taggedUsers.map((user) => user.displayName).join(', '),
                })}
              </p>
            )}
            <MediaGrid media={post.media} publicOnly={readOnly} />
            {post.sharedPostId && (
              <p>
                <Link to={`/community/posts/${post.sharedPostId}`}>{t('post.viewOriginal')}</Link>
              </p>
            )}
            {post.poll && (
              <PollDisplay
                post={post}
                onChange={onChange}
                onLoginRequired={onLoginRequired}
                readOnly={readOnly}
                onError={setError}
              />
            )}
          </>
        )}

        <footer className="ds-row">
          <Button
            size="sm"
            aria-pressed={post.viewer.reacted}
            disabled={post.status !== 'published'}
            onClick={() => void toggleLike()}
            variant={post.viewer.reacted ? 'primary' : 'secondary'}
          >
            {post.viewer.reacted ? t('common.liked') : t('common.like')} · {post.reactionCount}
          </Button>
          {detail ? (
            <span>{plural(post.commentCount)}</span>
          ) : readOnly ? (
            <Button size="sm" variant="ghost" onClick={onLoginRequired}>
              {plural(post.commentCount)}
            </Button>
          ) : (
            <Link to={`/community/posts/${post.id}`}>{plural(post.commentCount)}</Link>
          )}
          <Button size="sm" variant="ghost" onClick={() => void share()}>
            {shared
              ? t('post.shared')
              : `${t('post.share')}${post.shareCount ? ` · ${post.shareCount}` : ''}`}
          </Button>
        </footer>
      </article>

      <Modal
        open={shareOpen}
        onClose={() => setShareOpen(false)}
        title={t('post.shareTitle')}
        footer={
          <>
            <Button onClick={() => void copyLink()}>{t('post.copyLink')}</Button>
            <Button onClick={() => setShareOpen(false)}>{t('common.cancel')}</Button>
            <Button variant="primary" loading={shareBusy} onClick={() => void publishShare()}>
              {t('post.share')}
            </Button>
          </>
        }
      >
        <textarea
          aria-label={t('post.shareCaption')}
          value={shareCaption}
          maxLength={2000}
          onChange={(event) => setShareCaption(event.target.value)}
        />
        <Select
          label={t('composer.visibility')}
          value={shareVisibility}
          onChange={(event) => setShareVisibility(event.target.value as PostVisibility)}
        >
          {POST_VISIBILITIES.map((visibility) => (
            <option key={visibility} value={visibility}>
              {t(POST_VISIBILITY_LABEL[visibility])}
            </option>
          ))}
        </Select>
      </Modal>
      <Modal
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title={t('post.deleteTitle')}
        footer={
          <>
            <Button onClick={() => setConfirmDelete(false)}>{t('common.cancel')}</Button>
            <Button variant="danger" loading={busy} onClick={() => void remove()}>
              {t('common.delete')}
            </Button>
          </>
        }
      >
        <p>{t('post.deleteBody')}</p>
      </Modal>
      <ReportDialog
        target={report ? { type: 'post', id: post.id } : null}
        onClose={() => setReport(false)}
        onReported={() => setReported(true)}
      />
    </Card>
  );
}

function renderHashtags(body: string) {
  return body.split(/(#[\p{L}\p{N}_]{1,60})/gu).map((part, index) =>
    part.startsWith('#') ? (
      <Link
        key={`${part}:${index}`}
        to={`/community?hashtag=${encodeURIComponent(part.slice(1).toLocaleLowerCase())}`}
      >
        {part}
      </Link>
    ) : (
      part
    ),
  );
}

function PollDisplay({
  post,
  onChange,
  onLoginRequired,
  readOnly,
  onError,
}: {
  post: PostDTO;
  onChange: (post: PostDTO) => void;
  onLoginRequired?: () => void;
  readOnly: boolean;
  onError: (message?: string) => void;
}) {
  const t = useT('community');
  const poll = post.poll!;
  const [selected, setSelected] = useState(poll.viewerVotedOptionIds);
  const [busy, setBusy] = useState(false);
  const [expired, setExpired] = useState(false);
  useEffect(() => {
    if (!poll.expiresAt) return;
    const checkExpiry = () => setExpired(Date.parse(poll.expiresAt!) <= Date.now());
    checkExpiry();
    const timer = window.setInterval(checkExpiry, 60_000);
    return () => window.clearInterval(timer);
  }, [poll.expiresAt]);
  const voted = poll.viewerVotedOptionIds.length > 0;
  const showResults = voted || expired;

  const submit = async () => {
    if (readOnly) return onLoginRequired?.();
    if (!selected.length) return;
    setBusy(true);
    onError(undefined);
    try {
      const result = await api.request<{ post: PostDTO }>('POST', `/posts/${post.id}/poll-votes`, {
        body: { optionIds: selected },
      });
      onChange(result.post);
    } catch (error) {
      onError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="community-poll" aria-label={t('poll.title')}>
      <h3>{poll.question}</h3>
      {poll.options.map((option) => {
        const selectedOption = selected.includes(option.id);
        const percentage =
          poll.totalVotes === 0 ? 0 : Math.round((option.voteCount / poll.totalVotes) * 100);
        return (
          <label className="community-poll__option" key={option.id}>
            <input
              type={poll.allowMultiple ? 'checkbox' : 'radio'}
              name={`poll-${post.id}`}
              checked={selectedOption}
              disabled={showResults || busy}
              onChange={(event) =>
                setSelected((current) =>
                  poll.allowMultiple
                    ? event.target.checked
                      ? [...current, option.id]
                      : current.filter((id) => id !== option.id)
                    : [option.id],
                )
              }
            />
            <span>{option.text}</span>
            {showResults && (
              <span className="community-poll__result">
                <span style={{ width: `${percentage}%` }} />
                <b>
                  {percentage}% · {option.voteCount}
                </b>
              </span>
            )}
          </label>
        );
      })}
      <div className="ds-row">
        {!showResults && (
          <Button size="sm" variant="primary" loading={busy} onClick={() => void submit()}>
            {t('poll.vote')}
          </Button>
        )}
        <span className="ds-field__hint">
          {t('poll.votes', { count: poll.totalVotes })}
          {expired && ` · ${t('poll.ended')}`}
        </span>
      </div>
    </section>
  );
}
