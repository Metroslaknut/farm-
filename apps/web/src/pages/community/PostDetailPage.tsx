import { useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { ApiClientError } from '@farmplus/api-client';
import type { PostDTO } from '@farmplus/shared-types';
import { api } from '../../api';
import { useAuth } from '../../auth/AuthContext';
import { SignInPrompt } from '../../components/auth/SignInPrompt';
import { Alert } from '../../components/ui';
import { buttonClass } from '../../components/ui/Button';
import { useT } from '../../i18n';
import { useAsync } from '../../lib/useAsync';
import { CommentThread } from './CommentThread';
import { PostCard } from './PostCard';

/**
 * `/community/posts/:id` — a post with its comment thread; the page a shared link opens. Signed in: the normal read (a
 * post the viewer may not see is a plain "not found"). Guests: the public read; a post that is not public asks them to
 * sign in (it may exist for members; nothing about it is shown).
 */
export default function PostDetailPage() {
  const t = useT('community');
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { status } = useAuth();
  const signedIn = status === 'authenticated';
  const [loginPrompt, setLoginPrompt] = useState(false);
  const { data, error, loading } = useAsync(
    async (signal) => {
      if (signedIn) return api.request<{ post: PostDTO }>('GET', `/posts/${id}`, { signal });
      try {
        return await api.request<{ post: PostDTO }>('GET', `/posts/${id}/public`, { signal });
      } catch (e) {
        if (e instanceof ApiClientError && e.status === 404) return { post: null };
        throw e;
      }
    },
    [id, signedIn],
  );
  const [override, setOverride] = useState<PostDTO>();
  const post = override?.id === id ? override : data?.post;

  if (error) return <Alert tone="danger">{error}</Alert>;
  if (loading && !post) return <p role="status">{t('common.loading')}</p>;
  if (!signedIn && data && !data.post)
    return (
      <section className="community-feed__empty">
        <h1>{t('postPage.signInTitle')}</h1>
        <p>{t('postPage.signInBody')}</p>
        <div className="ds-row">
          <Link
            className={buttonClass({ variant: 'primary' })}
            to="/farms/sign-in"
            state={{ from: location.pathname }}
          >
            {t('chat.signIn')}
          </Link>
          <Link className={buttonClass()} to="/community">
            {t('common.backToCommunity')}
          </Link>
        </div>
      </section>
    );
  if (!post) return null;
  return (
    <>
      <p>
        <Link to="/community">{t('common.backToCommunity')}</Link>
      </p>
      <PostCard
        post={post}
        detail
        onChange={setOverride}
        onRemoved={() => navigate('/community')}
        readOnly={!signedIn}
        onLoginRequired={() => setLoginPrompt(true)}
      />
      <div id="comments">
        <CommentThread
          postId={post.id}
          open={post.status === 'published'}
          onLoginRequired={signedIn ? undefined : () => setLoginPrompt(true)}
          onCountChange={(d) =>
            setOverride({ ...post, commentCount: Math.max(0, post.commentCount + d) })
          }
        />
      </div>
      <SignInPrompt
        open={loginPrompt}
        onClose={() => setLoginPrompt(false)}
        title={t('guest.loginTitle')}
        body={t('guest.loginPrompt')}
      />
    </>
  );
}
