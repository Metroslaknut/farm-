import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import type { GroupDTO, GroupMemberDTO, PostDTO } from '@farmplus/shared-types';
import { api } from '../../api';
import { useAuth } from '../../auth/AuthContext';
import { Alert, Button, Modal, Select, Textarea, TextField } from '../../components/ui';
import { useAsync } from '../../lib/useAsync';
import { errorMessage } from '../../lib/format';
import { useT } from '../../i18n';
import { CommunityComposer } from './CommunityComposer';
import { PostCard } from './PostCard';
import { usePagedList } from './usePagedList';
import './groups.css';

export function GroupsPage() {
  const t = useT('community');
  const { status } = useAuth();
  const signedIn = status === 'authenticated';
  const [scope, setScope] = useState<'discover' | 'mine'>('discover');
  const [search, setSearch] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const groups = usePagedList<GroupDTO>('/groups', {
    scope: signedIn ? scope : 'discover',
    q: search.trim() || undefined,
    limit: 20,
  });

  return (
    <main className="groups-page">
      <header className="groups-page__header">
        <div>
          <h1>{t('groups.title')}</h1>
          <p>{t('groups.intro')}</p>
        </div>
        {signedIn && (
          <Button variant="primary" onClick={() => setCreateOpen(true)}>
            {t('groups.create')}
          </Button>
        )}
      </header>
      <div className="groups-page__filters">
        <TextField
          label={t('groups.search')}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        {signedIn && (
          <div className="ds-row">
            <Button
              variant={scope === 'discover' ? 'primary' : 'secondary'}
              onClick={() => setScope('discover')}
            >
              {t('groups.discover')}
            </Button>
            <Button
              variant={scope === 'mine' ? 'primary' : 'secondary'}
              onClick={() => setScope('mine')}
            >
              {t('groups.mine')}
            </Button>
          </div>
        )}
      </div>
      {groups.error && (
        <Alert tone="danger">
          {groups.error}{' '}
          <Button size="sm" onClick={() => void groups.reload()}>
            {t('common.tryAgain')}
          </Button>
        </Alert>
      )}
      {groups.loading && groups.items.length === 0 && <p role="status">{t('common.loading')}</p>}
      {!groups.loading && groups.items.length === 0 && (
        <p className="groups-page__empty">{t('groups.empty')}</p>
      )}
      <div className="groups-page__grid">
        {groups.items.map((group) => (
          <article className="groups-card" key={group.id}>
            <div className="groups-card__title">
              <h2>
                <Link to={`/community/groups/${group.id}`}>{group.name}</Link>
              </h2>
              <span>{t(`groups.visibility.${group.visibility}`)}</span>
            </div>
            <p>{group.description || t('groups.noDescription')}</p>
            <small>
              {t('groups.memberCount', { count: group.memberCount })} ·{' '}
              {t('groups.owner', { name: group.owner.displayName })}
            </small>
            {group.viewer.state === 'pending' && <p>{t('groups.requestPending')}</p>}
          </article>
        ))}
      </div>
      {groups.hasMore && (
        <Button disabled={groups.loading} onClick={() => void groups.loadMore()}>
          {t('common.loadMore')}
        </Button>
      )}
      <CreateGroupDialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={(group) => {
          setCreateOpen(false);
          setScope('mine');
          groups.prepend(group);
        }}
      />
    </main>
  );
}

function CreateGroupDialog({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (group: GroupDTO) => void;
}) {
  const t = useT('community');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [visibility, setVisibility] = useState<'public' | 'private'>('public');
  const [requireApproval, setRequireApproval] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async () => {
    setBusy(true);
    setError('');
    try {
      const result = await api.request<{ group: GroupDTO }>('POST', '/groups', {
        body: {
          name,
          description,
          visibility,
          requirePostApproval: requireApproval,
        },
      });
      setName('');
      setDescription('');
      onCreated(result.group);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('groups.create')}
      className="groups-dialog"
      footer={
        <>
          <Button disabled={busy} onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            variant="primary"
            loading={busy}
            disabled={name.trim().length < 3}
            onClick={() => void submit()}
          >
            {t('groups.create')}
          </Button>
        </>
      }
    >
      {error && <Alert tone="danger">{error}</Alert>}
      <TextField
        label={t('groups.name')}
        maxLength={80}
        value={name}
        onChange={(event) => setName(event.target.value)}
      />
      <Textarea
        label={t('groups.description')}
        maxLength={500}
        value={description}
        onChange={(event) => setDescription(event.target.value)}
      />
      <Select
        label={t('groups.privacy')}
        value={visibility}
        onChange={(event) => setVisibility(event.target.value as typeof visibility)}
      >
        <option value="public">{t('groups.visibility.public')}</option>
        <option value="private">{t('groups.visibility.private')}</option>
      </Select>
      <label className="groups-checkbox">
        <input
          type="checkbox"
          checked={requireApproval}
          onChange={(event) => setRequireApproval(event.target.checked)}
        />
        {t('groups.requirePostApproval')}
      </label>
    </Modal>
  );
}

export function GroupDetailPage() {
  const t = useT('community');
  const { status } = useAuth();
  const signedIn = status === 'authenticated';
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const [actionError, setActionError] = useState('');
  const [memberItems, setMemberItems] = useState<GroupMemberDTO[]>([]);
  const groupState = useAsync(
    async (signal) => {
      const result = await api.request<{ group: GroupDTO }>('GET', `/groups/${id}`, { signal });
      return result.group;
    },
    [id],
  );
  const group = groupState.data;
  const feed = usePagedList<PostDTO>(`/groups/${id}/posts`, { limit: 10 }, Boolean(group));
  const pending = usePagedList<PostDTO>(
    `/groups/${id}/pending-posts`,
    { limit: 10 },
    Boolean(group?.viewer.canModerate),
  );

  const loadMembers = async (includePending: boolean) => {
    try {
      const active = await api.request<{ items: GroupMemberDTO[] }>(
        'GET',
        `/groups/${id}/members`,
        { query: { state: 'active', limit: 20 } },
      );
      const pendingMembers = includePending
        ? await api.request<{ items: GroupMemberDTO[] }>('GET', `/groups/${id}/members`, {
            query: { state: 'pending', limit: 20 },
          })
        : { items: [] };
      setMemberItems([...active.items, ...pendingMembers.items]);
    } catch (error) {
      setActionError(errorMessage(error));
    }
  };

  const act = async (method: 'POST' | 'DELETE' | 'PATCH', path: string, body?: object) => {
    setActionError('');
    try {
      await api.request(method, path, body ? { body } : undefined);
      groupState.reload();
      if (group?.viewer.canModerate) await loadMembers(true);
    } catch (error) {
      setActionError(errorMessage(error));
    }
  };

  if (groupState.loading && !group) return <p role="status">{t('common.loading')}</p>;
  if (groupState.error || !group)
    return (
      <main className="groups-page">
        <Alert tone="danger">{groupState.error ?? t('groups.notFound')}</Alert>
        <Link to="/community/groups">{t('groups.back')}</Link>
      </main>
    );

  const canPost = signedIn && group.viewer.member;
  return (
    <main className="groups-page">
      <Link to="/community/groups">{t('groups.back')}</Link>
      <header className="group-detail__header">
        <div>
          <p className="group-detail__eyebrow">{t(`groups.visibility.${group.visibility}`)}</p>
          <h1>{group.name}</h1>
          <p>{group.description || t('groups.noDescription')}</p>
          <small>
            {t('groups.memberCount', { count: group.memberCount })} ·{' '}
            {t('groups.owner', { name: group.owner.displayName })}
          </small>
        </div>
        <GroupMembershipAction
          group={group}
          signedIn={signedIn}
          onAction={(method, path) => void act(method, path)}
        />
      </header>
      {!!group.rules.length && (
        <section className="group-detail__rules">
          <h2>{t('groups.rules')}</h2>
          <ol>
            {group.rules.map((rule, index) => (
              <li key={`${index}:${rule}`}>{rule}</li>
            ))}
          </ol>
        </section>
      )}
      {actionError && <Alert tone="danger">{actionError}</Alert>}
      {group.viewer.member && (
        <section className="group-detail__members" aria-label={t('groups.members')}>
          <div className="group-detail__section-heading">
            <h2>{t('groups.members')}</h2>
            <Button size="sm" onClick={() => void loadMembers(group.viewer.canModerate)}>
              {t('groups.loadMembers')}
            </Button>
          </div>
          {memberItems.map((member) => (
            <div className="ds-row group-detail__member-row" key={member.user.id}>
              <span>
                {member.user.displayName} · {t(`groups.role.${member.role}`)}
                {member.state === 'pending' ? ` · ${t('groups.requestPending')}` : ''}
              </span>
              {member.state === 'pending' && group.viewer.canModerate && (
                <>
                  <Button
                    size="sm"
                    onClick={() =>
                      void act('POST', `/groups/${id}/members/${member.user.id}/approve`)
                    }
                  >
                    {t('groups.approve')}
                  </Button>
                  <Button
                    size="sm"
                    onClick={() =>
                      void act('POST', `/groups/${id}/members/${member.user.id}/reject`)
                    }
                  >
                    {t('groups.reject')}
                  </Button>
                </>
              )}
              {member.state === 'active' &&
                member.role !== 'owner' &&
                (group.viewer.role === 'owner' || member.role === 'member') && (
                  <>
                    {group.viewer.role === 'owner' && (
                      <Button
                        size="sm"
                        onClick={() =>
                          void act('PATCH', `/groups/${id}/members/${member.user.id}/role`, {
                            role: member.role === 'moderator' ? 'member' : 'moderator',
                          })
                        }
                      >
                        {member.role === 'moderator' ? t('groups.demote') : t('groups.promote')}
                      </Button>
                    )}
                    <Button
                      size="sm"
                      onClick={() => void act('DELETE', `/groups/${id}/members/${member.user.id}`)}
                    >
                      {t('groups.removeMember')}
                    </Button>
                  </>
                )}
            </div>
          ))}
        </section>
      )}
      {canPost && (
        <section className="group-detail__composer">
          <h2>{t('groups.feed')}</h2>
          <CommunityComposer
            onSubmit={async (value) => {
              await api.request('POST', `/groups/${id}/posts`, {
                body: { ...value, visibility: 'public' },
              });
              feed.reload();
              if (group.requirePostApproval) pending.reload();
            }}
          />
        </section>
      )}
      {group.viewer.canModerate && (
        <section className="group-detail__pending">
          <h2>{t('groups.pendingPosts')}</h2>
          {pending.error && <Alert tone="danger">{pending.error}</Alert>}
          {pending.items.map((post) => (
            <article key={post.id} className="group-pending-post">
              <PostCard
                post={post}
                onChange={feed.replaceItem}
                onRemoved={feed.removeItem}
                readOnly
              />
              <div className="ds-row">
                <Button
                  variant="primary"
                  onClick={() =>
                    void act('POST', `/groups/${id}/posts/${post.id}/approve`).then(() =>
                      Promise.all([pending.reload(), feed.reload()]),
                    )
                  }
                >
                  {t('groups.approve')}
                </Button>
                <Button
                  onClick={() =>
                    void act('POST', `/groups/${id}/posts/${post.id}/reject`).then(() =>
                      pending.reload(),
                    )
                  }
                >
                  {t('groups.reject')}
                </Button>
              </div>
            </article>
          ))}
        </section>
      )}
      {!group.viewer.member && (
        <p className="group-detail__join-hint">
          {group.viewer.state === 'pending' ? t('groups.requestPending') : t('groups.joinToPost')}
        </p>
      )}
      {feed.error && <Alert tone="danger">{feed.error}</Alert>}
      {feed.items.map((post) => (
        <div key={post.id} className="group-feed-post">
          {(post.groupPostState === 'pending' || post.groupPostState === 'rejected') && (
            <p className="group-feed-post__status">
              {t(`groups.postState.${post.groupPostState}`)}
            </p>
          )}
          <PostCard
            post={post}
            onChange={feed.replaceItem}
            onRemoved={feed.removeItem}
            readOnly={!group.viewer.member || post.groupPostState !== 'approved'}
          />
        </div>
      ))}
      {feed.hasMore && (
        <Button disabled={feed.loading} onClick={() => void feed.loadMore()}>
          {t('common.loadMore')}
        </Button>
      )}
      {group.viewer.role === 'owner' && (
        <Button
          onClick={() =>
            void act('POST', `/groups/${id}/archive`).then(() => navigate('/community/groups'))
          }
        >
          {t('groups.archive')}
        </Button>
      )}
    </main>
  );
}

function GroupMembershipAction({
  group,
  signedIn,
  onAction,
}: {
  group: GroupDTO;
  signedIn: boolean;
  onAction: (method: 'POST' | 'DELETE', path: string) => void;
}) {
  const t = useT('community');
  if (!signedIn) return null;
  if (group.viewer.role === 'owner') return null;
  if (group.viewer.member)
    return (
      <Button onClick={() => onAction('DELETE', `/groups/${group.id}/membership`)}>
        {t('groups.leave')}
      </Button>
    );
  if (group.viewer.state === 'pending')
    return <Button disabled>{t('groups.requestPending')}</Button>;
  return (
    <Button variant="primary" onClick={() => onAction('POST', `/groups/${group.id}/join`)}>
      {group.visibility === 'private' ? t('groups.requestJoin') : t('groups.join')}
    </Button>
  );
}
