import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  POST_VISIBILITIES,
  type PostDTO,
  type PostVisibility,
  type ReactionResult,
} from '@farmplus/shared-types';
import { api } from '../../api';
import { Alert, Button, Card, DropdownMenu, Modal, Select } from '../../components/ui';
import { useT } from '../../i18n';
import { errorMessage } from '../../lib/format';
import { useDateFormat } from './localize';
import { MediaGrid } from './MediaViewer';
import { PostComposer } from './PostComposer';
import { ReportDialog } from './ReportDialog';
import { rememberPendingSave } from './pendingSave';
import { ShareSheet } from './ShareSheet';
import { CommentPreview, CommentThread } from './CommentThread';

const VISIBILITY_LABEL = {
  public: 'visibility.public',
  followers: 'visibility.followers',
  private: 'visibility.private',
  custom: 'visibility.custom',
} as const;
const VISIBILITY_ICON = {
  public: '🌐',
  followers: '👥',
  private: '🔒',
  custom: '⚙',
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
  onUnsaved,
}: {
  post: PostDTO;
  onChange: (post: PostDTO) => void;
  onRemoved: (id: string) => void;
  detail?: boolean;
  readOnly?: boolean;
  onLoginRequired?: () => void;
  /** The saved list: the post leaves the list once "Unsave" went through. */
  onUnsaved?: (id: string) => void;
}) {
  const t = useT('community');
  const { dateTime, relative } = useDateFormat();
  const plural = (n: number) =>
    t(n === 1 ? 'post.commentCount.one' : 'post.commentCount.other', { count: n });
  const [editing, setEditing] = useState(false);
  // Feed cards: the comments open under the card (the post page has its own thread below).
  const [commentsOpen, setCommentsOpen] = useState(false);
  const toggleComments = () => setCommentsOpen((v) => !v);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [report, setReport] = useState(false);
  const [reported, setReported] = useState(false);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [shared, setShared] = useState(false);
  const [saveNotice, setSaveNotice] = useState<'saved' | 'unsaved'>();
  useEffect(() => {
    if (!saveNotice) return;
    const timer = window.setTimeout(() => setSaveNotice(undefined), 5000);
    return () => window.clearTimeout(timer);
  }, [saveNotice]);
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

  // "Share" opens the share sheet (networks, chat, copy link); its "FARM+ community" item opens the reshare popup.
  const [sheetOpen, setSheetOpen] = useState(false);
  const share = () => setSheetOpen(true);
  const openReshare = () => {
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

  // Optimistic: the menu and the notice change at once; a failure puts the card back and says why.
  const toggleSave = async () => {
    if (readOnly) {
      rememberPendingSave(post.id); // saved after the sign-in (FeedPage)
      return onLoginRequired?.();
    }
    setError(undefined);
    const saved = !post.viewer.saved;
    onChange({ ...post, viewer: { ...post.viewer, saved } });
    setSaveNotice(saved ? 'saved' : 'unsaved');
    try {
      await api.request(saved ? 'POST' : 'DELETE', `/posts/${post.id}/saved`);
      if (!saved) onUnsaved?.(post.id);
    } catch (e) {
      onChange({ ...post, viewer: { ...post.viewer, saved: !saved } });
      setSaveNotice(undefined);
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

  // "Add friend" = follow the author (friends are mutual follows); shown until you follow them.
  const addFriend = async () => {
    if (readOnly) return onLoginRequired?.();
    setError(undefined);
    try {
      await api.request('POST', `/users/${post.author.id}/follow`);
      onChange({ ...post, viewer: { ...post.viewer, followsAuthor: true } });
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  const saveItem = {
    id: 'save',
    label: `🔖 ${t(post.viewer.saved ? 'post.unsave' : 'post.save')}`,
    onSelect: () => void toggleSave(),
  };
  const menu = post.viewer.isAuthor
    ? [
        saveItem,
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
        saveItem,
        ...(post.viewer.followsAuthor
          ? []
          : [
              {
                id: 'friend',
                label: `👤 ${t('friends.add')}`,
                onSelect: () => void addFriend(),
              },
            ]),
        {
          id: 'hide',
          label: t('post.hide'),
          onSelect: () => void hide(),
        },
      ];

  return (
    <Card className="community-post">
      <article aria-label={t('post.aria', { name: post.author.displayName })}>
        <header className="community-post__head">
          <Link
            to={`/community/users/${post.author.id}`}
            className="community-post__avatar"
            aria-hidden="true"
            tabIndex={-1}
          >
            {post.author.displayName.slice(0, 1)}
          </Link>
          <span className="community-post__who">
            <Link to={`/community/users/${post.author.id}`}>
              <strong>{post.author.displayName}</strong>
            </Link>
            <span className="community-post__meta">
              <Link to={`/community/posts/${post.id}`} title={dateTime(post.createdAt)}>
                <time dateTime={post.createdAt}>{relative(post.createdAt)}</time>
              </Link>
              {post.editedAt && <span> · {t('common.edited')}</span>}
              <span aria-hidden="true"> · </span>
              <span
                role="img"
                aria-label={t(VISIBILITY_LABEL[post.visibility])}
                title={t(VISIBILITY_LABEL[post.visibility])}
              >
                {VISIBILITY_ICON[post.visibility]}
              </span>
            </span>
          </span>
          <DropdownMenu label={t('post.actions')} icon="⋯" items={menu} align="end" />
        </header>

        {post.moderationNotice && <Alert tone="warning">{post.moderationNotice}</Alert>}
        {post.kind === 'live' && (
          <p>
            <Link
              to={post.liveSessionId ? `/live/${post.liveSessionId}` : '/community'}
              className={
                post.liveState === 'live'
                  ? 'community-post__live community-post__live--on'
                  : 'community-post__live'
              }
            >
              {t(post.liveState === 'live' ? 'post.liveNow' : 'post.liveEnded')}
            </Link>
          </p>
        )}
        {reported && <Alert tone="info">{t('common.reported')}</Alert>}
        {saveNotice && (
          <Alert tone="success" role="status">
            {t(saveNotice === 'saved' ? 'post.savedNotice' : 'post.unsavedNotice')}
            {saveNotice === 'saved' && (
              <>
                {' · '}
                <Link to="/community?scope=saved">{t('post.viewSaved')}</Link>
              </>
            )}
          </Alert>
        )}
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
              <ExpandableText expanded={detail}>{renderHashtags(post.body)}</ExpandableText>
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

        <div className="community-post__counts">
          <span>
            <span aria-hidden="true">👍 </span>
            {post.reactionCount}
          </span>
          <span className="community-post__counts-rest">
            {detail || post.commentCount === 0 ? (
              <span>{plural(post.commentCount)}</span>
            ) : (
              <button
                type="button"
                className="community-post__count-button"
                aria-expanded={commentsOpen}
                onClick={toggleComments}
              >
                {plural(post.commentCount)}
              </button>
            )}
            {post.shareCount ? (
              <span>
                {t(post.shareCount === 1 ? 'post.shareCount.one' : 'post.shareCount.other', {
                  count: post.shareCount,
                })}
              </span>
            ) : null}
          </span>
        </div>
        <footer className="community-post__actions">
          <button
            type="button"
            aria-pressed={post.viewer.reacted}
            aria-label={`${post.viewer.reacted ? t('common.liked') : t('common.like')} · ${post.reactionCount}`}
            disabled={post.status !== 'published'}
            onClick={() => void toggleLike()}
          >
            <span aria-hidden="true">👍</span>{' '}
            {post.viewer.reacted ? t('common.liked') : t('common.like')}
          </button>
          {detail ? (
            <a href="#comments">
              <span aria-hidden="true">💬</span> {t('post.comment')}
            </a>
          ) : (
            <button type="button" aria-expanded={commentsOpen} onClick={toggleComments}>
              <span aria-hidden="true">💬</span> {t('post.comment')}
            </button>
          )}
          <button type="button" onClick={share}>
            <span aria-hidden="true">↗</span> {shared ? t('post.shared') : t('post.share')}
          </button>
        </footer>
        {!detail &&
          (commentsOpen ? (
            <div className="community-post__comments">
              <CommentThread
                postId={post.id}
                open={post.status === 'published'}
                headingLevel={3}
                onLoginRequired={readOnly ? onLoginRequired : undefined}
                onCountChange={(delta) =>
                  onChange({ ...post, commentCount: Math.max(0, post.commentCount + delta) })
                }
              />
            </div>
          ) : (
            <CommentPreview
              key={post.commentCount}
              postId={post.id}
              count={post.commentCount}
              onOpen={() => setCommentsOpen(true)}
            />
          ))}
      </article>

      <Modal
        open={shareOpen}
        onClose={() => setShareOpen(false)}
        title={t('post.shareTitle')}
        fullscreenOnPhone
        footer={
          <>
            <Button onClick={() => void copyLink()}>{t('post.copyLink')}</Button>
            <Button onClick={() => setShareOpen(false)}>{t('common.cancel')}</Button>
          </>
        }
        primaryAction={
          <Button variant="primary" loading={shareBusy} onClick={() => void publishShare()}>
            {t('post.share')}
          </Button>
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
      <ShareSheet
        post={post}
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        signedIn={!readOnly}
        onInternal={openReshare}
        onLoginRequired={onLoginRequired}
        onShareCount={(shareCount) => onChange({ ...post, shareCount })}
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

/** Post text: up to 5 lines with "See more" when there is more (the detail page shows it all). */
function ExpandableText({
  children,
  expanded = false,
}: {
  children: ReactNode;
  expanded?: boolean;
}) {
  const t = useT('community');
  const ref = useRef<HTMLParagraphElement>(null);
  const [open, setOpen] = useState(expanded);
  const [overflows, setOverflows] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || open) return;
    const check = () => setOverflows(el.scrollHeight > el.clientHeight + 1);
    check();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(check);
    observer.observe(el);
    return () => observer.disconnect();
  }, [open, children]);
  return (
    <>
      <p
        ref={ref}
        className={
          open ? 'community-post__text' : 'community-post__text community-post__text--clamped'
        }
      >
        {children}
      </p>
      {!open && overflows && (
        <button type="button" className="community-post__more" onClick={() => setOpen(true)}>
          {t('post.seeMore')}
        </button>
      )}
    </>
  );
}
