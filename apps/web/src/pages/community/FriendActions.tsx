import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { ConversationDTO, FriendRelationship } from '@farmplus/shared-types';
import { api } from '../../api';
import { Button } from '../../components/ui';
import { useT } from '../../i18n';
import { errorMessage } from '../../lib/format';
import './chat-panel.css';

/** After a follow / unfollow, from the caller's side (friends are mutual follows). */
const AFTER: Record<FriendRelationship, FriendRelationship> = {
  none: 'requested', // follow
  incoming: 'friend', // follow back = accept
  requested: 'none', // unfollow = cancel the request
  friend: 'incoming', // unfollow = unfriend (they still follow you)
};

/** Opens (or starts) the person-to-person chat and goes to it. */
export function useStartChat() {
  const navigate = useNavigate();
  return async (userId: string) => {
    const res = await api.request<{ conversation: ConversationDTO }>(
      'POST',
      '/conversations/direct',
      {
        body: { userId },
      },
    );
    navigate(`/farms/messages/${res.conversation.id}`);
  };
}

/**
 * The "friend" buttons for one person (round 2 task 7), by relationship: Add friend · Cancel request · Accept ·
 * (friends) Message + Unfriend. "Add" and "Accept" are a follow, "Cancel" and "Unfriend" an unfollow.
 */
export function FriendActions({
  userId,
  name,
  relationship,
  onChange,
  compact = false,
}: {
  userId: string;
  name: string;
  relationship: FriendRelationship;
  onChange: (next: FriendRelationship) => void;
  /** Lists: friends get "Friends" + 💬 only (no unfriend button). */
  compact?: boolean;
}) {
  const t = useT('community');
  const startChat = useStartChat();
  const [busy, setBusy] = useState<'follow' | 'chat'>();
  const [error, setError] = useState<string>();

  const toggle = async () => {
    setBusy('follow');
    setError(undefined);
    const follow = relationship === 'none' || relationship === 'incoming';
    try {
      await api.request(follow ? 'POST' : 'DELETE', `/users/${userId}/follow`);
      onChange(AFTER[relationship]);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(undefined);
    }
  };
  const message = async () => {
    setBusy('chat');
    setError(undefined);
    try {
      await startChat(userId);
    } catch (e) {
      setError(errorMessage(e));
      setBusy(undefined);
    }
  };

  return (
    <span className="friend-actions">
      {relationship === 'none' && (
        <Button
          size="sm"
          variant="primary"
          loading={busy === 'follow'}
          onClick={() => void toggle()}
        >
          ➕ {t('friends.add')}
        </Button>
      )}
      {relationship === 'requested' && (
        <Button size="sm" loading={busy === 'follow'} onClick={() => void toggle()}>
          {t('friends.cancelRequest')}
        </Button>
      )}
      {relationship === 'incoming' && (
        <Button
          size="sm"
          variant="primary"
          loading={busy === 'follow'}
          onClick={() => void toggle()}
        >
          {t('friends.accept')}
        </Button>
      )}
      {relationship === 'friend' && (
        <>
          {compact && <span className="friend-actions__state">✓ {t('friends.isFriend')}</span>}
          <Button
            size="sm"
            variant={compact ? 'ghost' : 'primary'}
            aria-label={t('friends.messageTo', { name })}
            loading={busy === 'chat'}
            onClick={() => void message()}
          >
            💬{compact ? '' : ` ${t('friends.message')}`}
          </Button>
          {!compact && (
            <Button size="sm" loading={busy === 'follow'} onClick={() => void toggle()}>
              {t('friends.unfriend')}
            </Button>
          )}
        </>
      )}
      {error && (
        <span role="alert" className="friend-actions__error">
          {error}
        </span>
      )}
    </span>
  );
}
