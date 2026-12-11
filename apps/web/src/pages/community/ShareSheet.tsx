import { useState } from 'react';
import type { ConversationDTO, PostDTO, SharePlatform } from '@farmplus/shared-types';
import { api } from '../../api';
import { Alert, Button, Modal } from '../../components/ui';
import { buttonClass } from '../../components/ui/Button';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { useT } from '../../i18n';
import { apiFileUrl } from '../../lib/fileUrl';
import { errorMessage } from '../../lib/format';
import { platformShareUrl, postShareUrl, shareText, type ExternalPlatform } from '../../lib/share';
import { BrandIcon, BRANDS } from './brandIcons';
import './share-sheet.css';

type AppPlatform = 'instagram' | 'tiktok';
type Panel = { kind: 'main' } | { kind: 'chat' } | { kind: 'app'; platform: AppPlatform };

/**
 * "Share" on a post (fix prompt round 2, task 6): a popup on desktop, a bottom sheet on phones. The FARM+ reshare,
 * send in a chat, the networks' own share links (Facebook, LINE, X, WhatsApp; Messenger on phones), Instagram and
 * TikTok through the system share sheet (they have no web share link; without one: copy the link + download the
 * media), and copy link. A signed-in user's shares are reported for `shareCount`; a guest's are not counted.
 */
export function ShareSheet({
  post,
  open,
  onClose,
  signedIn,
  onInternal,
  onLoginRequired,
  onShareCount,
}: {
  post: PostDTO;
  open: boolean;
  onClose: () => void;
  signedIn: boolean;
  /** The existing FARM+ reshare (caption + audience). */
  onInternal: () => void;
  onLoginRequired?: () => void;
  onShareCount: (count: number) => void;
}) {
  const t = useT('community');
  const [panel, setPanel] = useState<Panel>({ kind: 'main' });
  const [status, setStatus] = useState<string>();
  const [error, setError] = useState<string>();
  const [convs, setConvs] = useState<ConversationDTO[]>();
  const [sending, setSending] = useState<string>();
  const phone = useMediaQuery('(pointer: coarse)');
  const canNativeShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  const text = shareText(post.body);
  const media = post.media.filter((m) => m.processingState !== 'processing');

  const close = () => {
    setPanel({ kind: 'main' });
    setStatus(undefined);
    setError(undefined);
    onClose();
  };
  const needSignIn = () => {
    close();
    onLoginRequired?.();
  };
  // Where it went, for `shareCount` (signed in only; a failure here never bothers the user).
  const track = (platform: SharePlatform) => {
    if (!signedIn) return;
    api
      .request<{ shareCount: number }>('POST', `/posts/${post.id}/shares`, { body: { platform } })
      .then((res) => onShareCount(res.shareCount))
      .catch(() => undefined);
  };

  const copy = async (platform: SharePlatform = 'copy') => {
    setError(undefined);
    try {
      await navigator.clipboard.writeText(postShareUrl(post.id, platform));
      setStatus(t('post.linkCopied'));
      track(platform);
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  /** The first photo (or video) as a file, for apps that take files (Instagram, TikTok). None when it cannot be read. */
  const mediaFiles = async (): Promise<File[]> => {
    const first = media[0];
    if (!first) return [];
    try {
      const res = await fetch(apiFileUrl(first.url));
      if (!res.ok) return [];
      const blob = await res.blob();
      const ext = (blob.type.split('/')[1] ?? 'bin').split(';')[0];
      return [new File([blob], `farmplus-${post.id}.${ext}`, { type: blob.type })];
    } catch {
      return [];
    }
  };

  const nativeShare = async (platform: SharePlatform, withFiles: boolean): Promise<boolean> => {
    if (!canNativeShare) return false;
    const url = postShareUrl(post.id, platform);
    try {
      const files = withFiles ? await mediaFiles() : [];
      const data: ShareData =
        files.length && navigator.canShare?.({ files }) ? { files, text, url } : { text, url };
      await navigator.share(data);
      track(platform);
      return true;
    } catch (e) {
      // Closed by the user: nothing to do. Any other failure: the fallback below.
      return e instanceof Error && e.name === 'AbortError';
    }
  };

  const toApp = async (platform: AppPlatform) => {
    setError(undefined);
    if (await nativeShare(platform, true)) return;
    setPanel({ kind: 'app', platform });
  };

  const openChat = async () => {
    if (!signedIn) return needSignIn();
    setError(undefined);
    setPanel({ kind: 'chat' });
    try {
      const res = await api.request<{ items: ConversationDTO[] }>('GET', '/conversations', {
        query: { limit: 30 },
      });
      setConvs(res.items.filter((c) => !c.blocked));
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const sendTo = async (conv: ConversationDTO) => {
    setSending(conv.id);
    setError(undefined);
    try {
      const url = postShareUrl(post.id, 'chat');
      await api.request('POST', `/conversations/${conv.id}/messages`, {
        body: { body: text ? `${text}\n${url}` : url },
      });
      setStatus(t('share.chatSent', { name: conv.counterpartName }));
      track('chat');
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSending(undefined);
    }
  };

  const external: ExternalPlatform[] = [
    'facebook',
    'line',
    'x',
    ...(phone ? ['messenger' as const] : []),
    'whatsapp',
  ];

  return (
    <Modal open={open} onClose={close} title={t('share.sheetTitle')} className="share-sheet">
      {status && (
        <Alert tone="success" role="status">
          {status}
        </Alert>
      )}
      {error && <Alert tone="danger">{error}</Alert>}

      {panel.kind === 'main' && (
        <ul className="share-sheet__grid">
          <li>
            <button
              type="button"
              className="share-sheet__item"
              onClick={() => {
                if (!signedIn) return needSignIn();
                close();
                onInternal();
              }}
            >
              <span className="share-sheet__icon" aria-hidden="true">
                🔁
              </span>
              {t('share.internal')}
            </button>
          </li>
          <li>
            <button type="button" className="share-sheet__item" onClick={() => void openChat()}>
              <span className="share-sheet__icon" aria-hidden="true">
                💬
              </span>
              {t('share.chat')}
            </button>
          </li>
          {external.map((platform) => (
            <li key={platform}>
              <a
                className="share-sheet__item"
                href={platformShareUrl(platform, postShareUrl(post.id, platform), text)}
                // An app link (fb-messenger://) opens in place; the web share pages in a new window.
                {...(platform === 'messenger'
                  ? {}
                  : { target: '_blank', rel: 'noopener noreferrer' })}
                onClick={() => track(platform)}
              >
                <span className="share-sheet__icon">
                  <BrandIcon brand={platform} />
                </span>
                {BRANDS[platform].name}
                {platform !== 'messenger' && (
                  <span className="ds-sr-only"> {t('share.newWindow')}</span>
                )}
              </a>
            </li>
          ))}
          {(['instagram', 'tiktok'] as const).map((platform) => (
            <li key={platform}>
              <button
                type="button"
                className="share-sheet__item"
                onClick={() => void toApp(platform)}
              >
                <span className="share-sheet__icon">
                  <BrandIcon brand={platform} />
                </span>
                {BRANDS[platform].name}
              </button>
            </li>
          ))}
          {canNativeShare && (
            <li>
              <button
                type="button"
                className="share-sheet__item"
                onClick={() => void nativeShare('native', false)}
              >
                <span className="share-sheet__icon" aria-hidden="true">
                  ⋯
                </span>
                {t('share.more')}
              </button>
            </li>
          )}
          <li>
            <button type="button" className="share-sheet__item" onClick={() => void copy()}>
              <span className="share-sheet__icon" aria-hidden="true">
                🔗
              </span>
              {t('post.copyLink')}
            </button>
          </li>
        </ul>
      )}

      {panel.kind === 'chat' && (
        <div className="share-sheet__panel">
          <Button variant="ghost" size="sm" onClick={() => setPanel({ kind: 'main' })}>
            ← {t('share.back')}
          </Button>
          <p className="share-sheet__hint">{t('share.chatPick')}</p>
          {convs === undefined ? (
            !error && <p role="status">{t('common.loading')}</p>
          ) : convs.length === 0 ? (
            <p className="share-sheet__hint">{t('share.chatEmpty')}</p>
          ) : (
            <ul className="share-sheet__convs">
              {convs.map((c) => (
                <li key={c.id}>
                  <span>{c.counterpartName}</span>
                  <Button size="sm" loading={sending === c.id} onClick={() => void sendTo(c)}>
                    {t('share.chat')}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {panel.kind === 'app' && (
        <div className="share-sheet__panel">
          <Button variant="ghost" size="sm" onClick={() => setPanel({ kind: 'main' })}>
            ← {t('share.back')}
          </Button>
          <p className="share-sheet__hint">
            {t('share.appHint', { app: BRANDS[panel.platform].name })}
          </p>
          <div className="ds-row">
            <Button variant="primary" onClick={() => void copy(panel.platform)}>
              {t('post.copyLink')}
            </Button>
            {media.slice(0, 4).map((m, i) => (
              <a
                key={m.id}
                className={buttonClass()}
                href={apiFileUrl(m.url)}
                download
                target="_blank"
                rel="noopener noreferrer"
              >
                {t('share.download')}
                {media.length > 1 ? ` ${i + 1}` : ''}
              </a>
            ))}
          </div>
        </div>
      )}
    </Modal>
  );
}
