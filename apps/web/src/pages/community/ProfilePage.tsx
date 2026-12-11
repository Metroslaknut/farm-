import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { FriendRelationship, PostDTO, UserProfileDTO } from '@farmplus/shared-types';
import { api } from '../../api';
import { Alert, Button, Card } from '../../components/ui';
import { useT } from '../../i18n';
import { useAsync } from '../../lib/useAsync';
import { useDateFormat } from './localize';
import { FriendActions } from './FriendActions';
import { PostCard } from './PostCard';
import { usePagedList } from './usePagedList';

/** `/community/users/:id` — public profile, follow button and the member's posts. */
export default function ProfilePage() {
  const t = useT('community');
  const { date } = useDateFormat();
  const { id = '' } = useParams();
  const profile = useAsync(
    (signal) => api.request<UserProfileDTO>('GET', `/users/${id}/profile`, { signal }),
    [id],
  );
  const feed = usePagedList<PostDTO>('/posts', { authorId: id, limit: 10 });
  const [relationship, setRelationship] = useState<{ id: string; value: FriendRelationship }>();

  if (profile.error) return <Alert tone="danger">{profile.error}</Alert>;
  const p = profile.data;
  if (!p) return <p role="status">{t('common.loading')}</p>;
  // Friends are mutual follows: the buttons follow / unfollow, and the follower count moves with them.
  const initial: FriendRelationship =
    p.isFollowing && p.followsYou
      ? 'friend'
      : p.isFollowing
        ? 'requested'
        : p.followsYou
          ? 'incoming'
          : 'none';
  const current = relationship?.id === p.id ? relationship.value : initial;
  const following = current === 'friend' || current === 'requested';
  const followers = p.followerCount + (following ? 1 : 0) - (p.isFollowing ? 1 : 0);

  return (
    <>
      <p>
        <Link to="/community">{t('common.backToCommunity')}</Link>
      </p>
      <Card>
        <div className="ds-row" style={{ justifyContent: 'space-between' }}>
          <div>
            <h1 style={{ margin: 0 }}>{p.displayName}</h1>
            <p className="ds-field__hint">{t('profile.memberSince', { date: date(p.joinedAt) })}</p>
            <p>
              <strong>{p.postCount}</strong> {t('profile.publicPosts')} ·{' '}
              <strong>{followers}</strong> {t('profile.followers')} ·{' '}
              <strong>{p.followingCount}</strong> {t('profile.followingCount')}
            </p>
          </div>
          {!p.isSelf && (
            <FriendActions
              userId={p.id}
              name={p.displayName}
              relationship={current}
              onChange={(value) => setRelationship({ id: p.id, value })}
            />
          )}
        </div>
      </Card>
      <h2>{t('profile.posts')}</h2>
      {feed.items.map((post) => (
        <PostCard
          key={post.id}
          post={post}
          onChange={feed.replaceItem}
          onRemoved={feed.removeItem}
        />
      ))}
      {feed.loading && <p role="status">{t('common.loading')}</p>}
      {feed.error && <Alert tone="danger">{feed.error}</Alert>}
      {!feed.loading && feed.items.length === 0 && <p>{t('profile.empty')}</p>}
      {feed.hasMore && !feed.loading && (
        <Button onClick={() => void feed.loadMore()}>{t('common.loadMore')}</Button>
      )}
    </>
  );
}
