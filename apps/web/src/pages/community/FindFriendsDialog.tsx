import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { FriendRelationship, UserSearchResult } from '@farmplus/shared-types';
import { api } from '../../api';
import { Alert, Modal, TextField } from '../../components/ui';
import { useDebouncedValue } from '../../hooks/useDebouncedValue';
import { useT } from '../../i18n';
import { errorMessage } from '../../lib/format';
import { FriendActions } from './FriendActions';
import { Highlight } from './Highlight';
import './chat-panel.css';

/** "Add friend": find people by name or farm name (`GET /users/search`), with the right button for each. */
export function FindFriendsDialog({
  open,
  onClose,
  onChanged,
}: {
  open: boolean;
  onClose: () => void;
  /** A relationship changed (the friends list and requests may need a reload). */
  onChanged?: () => void;
}) {
  const t = useT('community');
  const [text, setText] = useState('');
  const q = useDebouncedValue(text.trim(), 300);
  const [results, setResults] = useState<{ q: string; items: UserSearchResult[] }>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (!open || Array.from(q).length < 2) return;
    let live = true;
    api
      .request<{ items: UserSearchResult[] }>('GET', '/users/search', { query: { q } })
      .then((res) => {
        if (!live) return;
        setResults({ q, items: res.items });
        setError(undefined);
      })
      .catch((e: unknown) => {
        if (live) setError(errorMessage(e));
      });
    return () => {
      live = false;
    };
  }, [open, q]);

  const setRelationship = (id: string, relationship: FriendRelationship) => {
    setResults((r) =>
      r ? { ...r, items: r.items.map((i) => (i.id === id ? { ...i, relationship } : i)) } : r,
    );
    onChanged?.();
  };
  const shown = results && results.q === q && Array.from(q).length >= 2 ? results : undefined;

  return (
    <Modal open={open} onClose={onClose} title={t('friends.findTitle')} className="find-friends">
      <TextField
        label={t('friends.findLabel')}
        hint={t('friends.findHint')}
        type="search"
        value={text}
        autoComplete="off"
        enterKeyHint="search"
        onChange={(event) => setText(event.target.value)}
      />
      {error && <Alert tone="danger">{error}</Alert>}
      {shown &&
        (shown.items.length === 0 ? (
          <p className="chat-panel__muted">{t('friends.noMatch', { q: shown.q })}</p>
        ) : (
          <ul className="find-friends__list" aria-label={t('friends.findTitle')}>
            {shown.items.map((person) => (
              <li key={person.id}>
                <span className="chat-panel__avatar" aria-hidden="true">
                  {person.displayName.slice(0, 1)}
                </span>
                <span className="find-friends__who">
                  <Link to={`/community/users/${person.id}`} onClick={onClose}>
                    <Highlight text={person.displayName} query={shown.q} />
                  </Link>
                  {(person.farmName || person.province) && (
                    <span className="chat-panel__muted">
                      <Highlight
                        text={[person.farmName, person.province].filter(Boolean).join(' · ')}
                        query={shown.q}
                      />
                    </span>
                  )}
                </span>
                <FriendActions
                  compact
                  userId={person.id}
                  name={person.displayName}
                  relationship={person.relationship}
                  onChange={(next) => setRelationship(person.id, next)}
                />
              </li>
            ))}
          </ul>
        ))}
    </Modal>
  );
}
