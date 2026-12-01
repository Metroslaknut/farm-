import { formatDate } from '@farmplus/i18n';
import type { PostDTO, ReactionResult } from '@farmplus/shared-types';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Alert, Pressable, Share, StyleSheet, View } from 'react-native';
import { api } from '@/api/client';
import { Text } from '@/components/ui';
import { appConfig } from '@/config/env';
import { useLocale, useT } from '@/i18n';
import { optimisticReaction, settleReaction } from '@/lib/community';
import { confirmAction } from '@/lib/confirm';
import { relativeTime, webLink } from '@/lib/home';
import { errorText } from '@/lib/messages';
import { theme } from '@/theme';
import { MediaStrip } from './MediaViewer';
import { ReportModal } from './ReportModal';

const VISIBILITY_ICON = { public: '🌐', followers: '👥', private: '🔒', custom: '⚙' } as const;

/**
 * A feed card in the Facebook layout: avatar, name, time and who can see it, a ⋯ menu; text up to 5 lines with
 * "See more"; photos/videos across the card; counts; Like · Comment · Share. Likes are optimistic and rolled back if
 * the API refuses.
 */
export function PostCard({
  post,
  onChange,
  onRemoved,
  detail = false,
  readOnly = false,
}: {
  post: PostDTO;
  onChange: (post: PostDTO) => void;
  onRemoved: (id: string) => void;
  detail?: boolean;
  readOnly?: boolean;
}) {
  const router = useRouter();
  const t = useT('community');
  const tc = useT('common');
  const [locale] = useLocale();
  const [report, setReport] = useState(false);
  const [notice, setNotice] = useState<string>();
  const [error, setError] = useState<string>();
  const [expanded, setExpanded] = useState(detail);
  const [clamped, setClamped] = useState(false);
  // "5 min" is measured from when the card appeared (pull to refresh renews it).
  const [now] = useState(() => Date.now());

  const signIn = () => router.push({ pathname: '/sign-in', params: { redirect: '/community' } });

  const like = async () => {
    if (readOnly) return signIn();
    const was = post.viewer.reacted;
    onChange(optimisticReaction(post));
    setError(undefined);
    try {
      const res = await api.request<ReactionResult>(
        was ? 'DELETE' : 'POST',
        `/posts/${post.id}/reactions`,
        was ? {} : { body: { type: 'like' } },
      );
      onChange(settleReaction(post, res));
    } catch (e) {
      onChange(post);
      setError(errorText(e));
    }
  };

  const remove = async () => {
    if (!(await confirmAction(t('post.deleteTitle'), t('post.deleteMessage'), t('post.delete'))))
      return;
    try {
      await api.request('DELETE', `/posts/${post.id}`);
      onRemoved(post.id);
    } catch (e) {
      setError(errorText(e));
    }
  };

  const share = async () => {
    const url = webLink(appConfig.webBaseUrl, `/community/posts/${post.id}`);
    try {
      await Share.share(url ? { message: url, url } : { message: post.body.slice(0, 280) });
    } catch {
      /* dismissed */
    }
  };

  const options = () => {
    if (readOnly) return signIn();
    Alert.alert(t('post.options'), undefined, [
      post.viewer.isAuthor
        ? { text: t('post.delete'), style: 'destructive', onPress: () => void remove() }
        : { text: t('post.report'), style: 'destructive', onPress: () => setReport(true) },
      { text: tc('cancel'), style: 'cancel' },
    ]);
  };

  const open = () => !detail && router.push(`/community/${post.id}`);
  const ago = relativeTime(post.createdAt, now);
  const time = ago
    ? 'n' in ago
      ? t(ago.key, { n: ago.n })
      : t(ago.key)
    : formatDate(post.createdAt, locale);
  const visibilityLabel =
    post.visibility === 'custom' ? post.visibility : t(`visibility.${post.visibility}`);

  return (
    <View
      style={styles.card}
      accessible={false}
      accessibilityLabel={t('post.a11y', { name: post.author.displayName })}
    >
      <View style={styles.head}>
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={t('post.openProfile', { name: post.author.displayName })}
          onPress={() => router.push(`/community/user/${post.author.id}`)}
          style={styles.who}
        >
          <View style={styles.avatar}>
            <Text color={theme.colors.textOnPrimary} variant="label">
              {post.author.displayName.slice(0, 1)}
            </Text>
          </View>
          <View style={styles.whoText}>
            <Text variant="label" numberOfLines={1}>
              {post.author.displayName}
            </Text>
            <Text variant="caption" muted>
              {time}
              {post.editedAt ? t('post.edited') : ''} ·{' '}
              <Text variant="caption" accessibilityLabel={visibilityLabel}>
                {VISIBILITY_ICON[post.visibility]}
              </Text>
            </Text>
          </View>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('post.options')}
          onPress={options}
          hitSlop={8}
          style={styles.more}
        >
          <Text variant="heading">⋯</Text>
        </Pressable>
      </View>

      {post.kind === 'live' ? (
        <Pressable
          accessibilityRole="link"
          onPress={() => router.push(post.liveSessionId ? `/live/${post.liveSessionId}` : '/live')}
          style={[styles.liveBadge, post.liveState === 'live' && styles.liveOn]}
        >
          <Text
            variant="caption"
            color={post.liveState === 'live' ? theme.colors.textOnPrimary : theme.colors.textMuted}
          >
            {t(post.liveState === 'live' ? 'post.liveNow' : 'post.liveEnded')}
          </Text>
        </Pressable>
      ) : null}
      {post.moderationNotice ? (
        <Text color={theme.colors.warning.fg}>{post.moderationNotice}</Text>
      ) : null}
      {notice ? <Text color={theme.colors.success.fg}>{notice}</Text> : null}
      {error ? <Text color={theme.colors.error.fg}>{error}</Text> : null}
      {post.body ? (
        <Pressable
          onPress={open}
          accessibilityRole={detail ? 'text' : 'button'}
          accessibilityLabel={detail ? undefined : t('post.open')}
        >
          <Text
            selectable={detail}
            numberOfLines={expanded ? undefined : 5}
            onTextLayout={(e) => {
              if (!expanded && e.nativeEvent.lines.length >= 5) setClamped(true);
            }}
          >
            {post.body}
          </Text>
        </Pressable>
      ) : null}
      {!expanded && clamped ? (
        <Pressable accessibilityRole="button" onPress={() => setExpanded(true)} hitSlop={8}>
          <Text variant="label" muted>
            {t('post.seeMore')}
          </Text>
        </Pressable>
      ) : null}
      <View style={styles.media}>
        <MediaStrip media={post.media} />
      </View>

      <View style={styles.counts}>
        <Text variant="caption" muted>
          👍 {post.reactionCount}
        </Text>
        <Text variant="caption" muted>
          {t(post.commentCount === 1 ? 'post.commentOne' : 'post.commentMany', {
            count: post.commentCount,
          })}
          {post.shareCount ? ` · ${t('post.shares', { count: post.shareCount })}` : ''}
        </Text>
      </View>
      <View style={styles.actions}>
        <Action
          label={`👍 ${t(post.viewer.reacted ? 'post.liked' : 'post.like', { count: post.reactionCount })}`}
          a11y={t(post.viewer.reacted ? 'post.unlikeA11y' : 'post.likeA11y', {
            count: post.reactionCount,
          })}
          active={post.viewer.reacted}
          disabled={post.status !== 'published'}
          onPress={() => void like()}
        />
        <Action
          label={`💬 ${t('post.comment')}`}
          onPress={readOnly ? signIn : detail ? undefined : open}
          disabled={detail}
        />
        <Action label={`↗ ${t('post.share')}`} onPress={() => void share()} />
      </View>
      <ReportModal
        target={report ? { type: 'post', id: post.id } : null}
        onClose={() => setReport(false)}
        onReported={() => setNotice(t('post.reported'))}
      />
    </View>
  );
}

function Action({
  label,
  a11y,
  active = false,
  disabled = false,
  onPress,
}: {
  label: string;
  a11y?: string;
  active?: boolean;
  disabled?: boolean;
  onPress: (() => void) | undefined;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={a11y ?? label}
      accessibilityState={{ disabled: disabled || !onPress, selected: active }}
      disabled={disabled || !onPress}
      onPress={onPress}
      style={({ pressed }) => [styles.action, pressed && styles.actionPressed]}
    >
      <Text
        variant="label"
        numberOfLines={1}
        color={active ? theme.colors.primary : theme.colors.textMuted}
      >
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: theme.spacing.sm,
    paddingTop: theme.spacing.md,
    paddingHorizontal: theme.spacing.lg,
    backgroundColor: theme.colors.background,
  },
  head: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing.sm },
  who: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    minHeight: 44,
  },
  whoText: { flex: 1 },
  avatar: {
    width: 40,
    height: 40,
    borderRadius: theme.radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.colors.primary,
  },
  more: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  liveBadge: {
    alignSelf: 'flex-start',
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: 2,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.surfaceAlt,
  },
  liveOn: { backgroundColor: theme.colors.primary },
  // Photos and videos run across the whole card.
  media: { marginHorizontal: -theme.spacing.lg },
  counts: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: theme.spacing.xs,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: theme.colors.border,
  },
  actions: { flexDirection: 'row' },
  action: {
    flex: 1,
    minHeight: theme.minTouch,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: theme.radius.sm,
  },
  actionPressed: { backgroundColor: theme.colors.surfaceAlt },
});
