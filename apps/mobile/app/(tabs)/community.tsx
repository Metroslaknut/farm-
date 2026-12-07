import { Ionicons } from '@expo/vector-icons';
import type { CursorPage, FeedScope, FeedSort, LiveDTO, PostDTO } from '@farmplus/shared-types';
import { useRouter } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useMemo, useState } from 'react';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  Alert,
  FlatList,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { api } from '@/api/client';
import { publicApi } from '@/api/public';
import { useAuth } from '@/auth/AuthProvider';
import { PostCard } from '@/components/community/PostCard';
import { Button, OptionPicker, StateView, Text } from '@/components/ui';
import { appConfig } from '@/config/env';
import { useAsync } from '@/hooks/useAsync';
import { useCursorList } from '@/hooks/useCursorList';
import { useT } from '@/i18n';
import { COMMUNITY_SECTIONS, webLink } from '@/lib/home';
import { theme } from '@/theme';

/**
 * Community tab, laid out like Facebook (as on the web): bar (title · search · messages), sections (feed, videos,
 * live), "What's happening on your farm?" with Photo · Video · Go live, who is live now, and the feed edge to edge.
 * Guests read the public feed; anything else asks them to sign in.
 */
export default function CommunityTab() {
  const router = useRouter();
  const t = useT('community');
  const { status, user } = useAuth();
  const insets = useSafeAreaInsets();
  const signedIn = status === 'authenticated';
  const [scope, setScope] = useState<FeedScope>('all');
  const [sort, setSort] = useState<FeedSort>('recent');
  const [searching, setSearching] = useState(false);
  const [draft, setDraft] = useState('');
  const [query, setQuery] = useState('');

  const fetchPage = useMemo(
    () => (cursor: string | undefined, signal: AbortSignal) =>
      (signedIn ? api : publicApi).request<CursorPage<PostDTO>>(
        'GET',
        signedIn ? '/posts' : '/posts/public',
        {
          query: {
            scope,
            sort,
            limit: 10,
            ...(query ? { q: query } : {}),
            ...(cursor ? { cursor } : {}),
          },
          signal,
        },
      ),
    [signedIn, scope, sort, query],
  );
  const list = useCursorList<PostDTO>(fetchPage, [signedIn, scope, sort, query]);
  const live = useAsync(
    (signal) => publicApi.request<CursorPage<LiveDTO>>('GET', '/live/public', { signal }),
    [],
  );

  const needAccount = (then: () => void) => () =>
    signedIn ? then() : router.push({ pathname: '/sign-in', params: { redirect: '/community' } });
  const goLive = () => {
    // Native WebRTC needs a development build: until then, going live happens on the website.
    const url = webLink(appConfig.webBaseUrl, '/live/host');
    if (!url) return Alert.alert(t('composer.liveWebOnly'), t('composer.liveWebOnlyBody'));
    void WebBrowser.openBrowserAsync(url);
  };

  const header = (
    <View>
      <View style={[styles.bar, { paddingTop: insets.top + theme.spacing.sm }]}>
        <Text variant="title" style={styles.barTitle}>
          {t('tab.title')}
        </Text>
        <IconButton
          icon="search"
          label={t('tab.search')}
          active={searching}
          onPress={() => setSearching((open) => !open)}
        />
        <IconButton
          icon="chatbubble-ellipses-outline"
          label={t('tab.messages')}
          onPress={needAccount(() => router.push('/chat'))}
        />
      </View>
      {searching ? (
        <View style={styles.searchRow}>
          <TextInput
            value={draft}
            onChangeText={setDraft}
            placeholder={t('tab.searchPlaceholder')}
            placeholderTextColor={theme.colors.textMuted}
            accessibilityLabel={t('tab.search')}
            returnKeyType="search"
            autoFocus
            onSubmitEditing={() => setQuery(draft.trim())}
            style={styles.searchInput}
          />
        </View>
      ) : null}
      <View
        style={styles.sections}
        accessibilityRole="tablist"
        accessibilityLabel={t('tab.sections')}
      >
        {COMMUNITY_SECTIONS.map((section) => {
          const current = section.key === 'feed';
          return (
            <Pressable
              key={section.key}
              accessibilityRole="tab"
              accessibilityState={{ selected: current }}
              onPress={() => (current ? undefined : router.push(section.to))}
              style={[styles.section, current && styles.sectionOn]}
            >
              <Text variant="label" color={current ? theme.colors.primary : theme.colors.textMuted}>
                {t(`section.${section.key}`)}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <View style={styles.block}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('feed.newPost')}
          onPress={needAccount(() => router.push('/community/new'))}
          style={styles.prompt}
        >
          <View style={styles.avatar}>
            <Text color={theme.colors.textOnPrimary} variant="label">
              {(user?.displayName ?? 'F').slice(0, 1)}
            </Text>
          </View>
          <View style={styles.promptBox}>
            <Text muted>{t('composer.prompt')}</Text>
          </View>
        </Pressable>
        <View style={styles.quick}>
          <QuickButton
            label={`🖼 ${t('composer.photo')}`}
            onPress={needAccount(() => router.push('/community/new'))}
          />
          <QuickButton
            label={`🎬 ${t('composer.video')}`}
            onPress={needAccount(() => router.push('/videos/upload'))}
          />
          <QuickButton label={`🔴 ${t('composer.live')}`} onPress={needAccount(goLive)} />
        </View>
      </View>

      {live.data?.items.length ? (
        <View style={styles.block}>
          <Text variant="heading">{t('live.title')}</Text>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.liveRow}
          >
            {live.data.items.map((item) => (
              <Pressable
                key={item.id}
                accessibilityRole="button"
                accessibilityLabel={t('live.open', { name: item.host.displayName })}
                onPress={needAccount(() => router.push(`/live/${item.id}`))}
                style={styles.liveItem}
              >
                <View style={styles.liveRing}>
                  <View style={styles.liveInner}>
                    <Text variant="heading">{item.host.displayName.slice(0, 1)}</Text>
                  </View>
                </View>
                <Text variant="caption" numberOfLines={1}>
                  {item.host.displayName}
                </Text>
                <View style={styles.liveBadge}>
                  <Text variant="caption" color={theme.colors.textOnPrimary}>
                    {t('live.badge')}
                  </Text>
                </View>
              </Pressable>
            ))}
          </ScrollView>
        </View>
      ) : null}

      {signedIn ? (
        <View style={[styles.block, styles.filters]}>
          <View style={styles.filter}>
            <OptionPicker
              label={t('feed.show')}
              value={scope}
              onChange={(v) => setScope(v as FeedScope)}
              options={[
                { value: 'all', label: t('feed.scope.all') },
                { value: 'following', label: t('feed.scope.following') },
              ]}
            />
          </View>
          <View style={styles.filter}>
            <OptionPicker
              label={t('feed.order')}
              value={sort}
              onChange={(v) => setSort(v as FeedSort)}
              options={[
                { value: 'recent', label: t('feed.sort.recent') },
                { value: 'trending', label: t('feed.sort.trending') },
              ]}
            />
          </View>
        </View>
      ) : null}
    </View>
  );

  if (list.error && list.items.length === 0)
    return (
      <View style={styles.page}>
        {header}
        <StateView kind="error" error={list.error} onRetry={list.reload} />
      </View>
    );
  return (
    <FlatList
      style={styles.page}
      data={list.items}
      keyExtractor={(post) => post.id}
      ListHeaderComponent={header}
      ItemSeparatorComponent={Separator}
      ListEmptyComponent={
        list.loading ? (
          <View accessibilityLabel={t('feed.loadingPosts')} accessibilityRole="progressbar">
            {[0, 1, 2].map((i) => (
              <View key={i} style={[styles.block, styles.skeleton]}>
                <View style={[styles.bone, { width: '40%' }]} />
                <View style={styles.bone} />
                <View style={[styles.bone, styles.boneMedia]} />
              </View>
            ))}
          </View>
        ) : (
          <View style={[styles.block, styles.empty]}>
            <StateView
              kind="empty"
              title={t('feed.emptyTitle')}
              message={scope === 'following' ? t('feed.emptyFollowing') : t('feed.emptyAll')}
            />
            <Button
              title={t('feed.writeFirst')}
              onPress={needAccount(() => router.push('/community/new'))}
            />
          </View>
        )
      }
      ListFooterComponent={list.loadingMore ? <StateView kind="loading" /> : null}
      refreshControl={
        <RefreshControl
          refreshing={false}
          onRefresh={() => {
            list.reload();
            live.reload();
          }}
        />
      }
      onEndReached={list.loadMore}
      onEndReachedThreshold={0.4}
      renderItem={({ item }) => (
        <PostCard
          post={item}
          readOnly={!signedIn}
          onChange={list.replaceItem}
          onRemoved={list.removeItem}
        />
      )}
    />
  );
}

/** Cards are separated by an 8px grey band. */
function Separator() {
  return <View style={styles.separator} />;
}

function IconButton({
  icon,
  label,
  active = false,
  onPress,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  label: string;
  active?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ expanded: active }}
      onPress={onPress}
      style={styles.iconButton}
    >
      <Ionicons name={icon} size={22} color={theme.colors.text} />
    </Pressable>
  );
}

function QuickButton({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.quickButton, pressed && styles.pressed]}
    >
      <Text variant="label" numberOfLines={1} color={theme.colors.textMuted}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: theme.colors.surfaceAlt },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    paddingHorizontal: theme.spacing.lg,
    paddingTop: theme.spacing.sm,
    backgroundColor: theme.colors.background,
  },
  barTitle: { flex: 1 },
  iconButton: {
    width: theme.minTouch,
    height: theme.minTouch,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.surface,
  },
  searchRow: {
    paddingHorizontal: theme.spacing.lg,
    paddingTop: theme.spacing.sm,
    backgroundColor: theme.colors.background,
  },
  searchInput: {
    minHeight: theme.minTouch,
    paddingHorizontal: theme.spacing.md,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.surface,
    color: theme.colors.text,
  },
  sections: {
    flexDirection: 'row',
    backgroundColor: theme.colors.background,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: theme.colors.border,
    marginBottom: 8,
  },
  section: {
    flex: 1,
    minHeight: theme.minTouch,
    alignItems: 'center',
    justifyContent: 'center',
    borderBottomWidth: 3,
    borderBottomColor: 'transparent',
  },
  sectionOn: { borderBottomColor: theme.colors.primary },
  block: {
    gap: theme.spacing.sm,
    padding: theme.spacing.lg,
    marginBottom: 8,
    backgroundColor: theme.colors.background,
  },
  prompt: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing.sm },
  avatar: {
    width: 40,
    height: 40,
    borderRadius: theme.radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.colors.primary,
  },
  promptBox: {
    flex: 1,
    minHeight: theme.minTouch,
    justifyContent: 'center',
    paddingHorizontal: theme.spacing.md,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.surface,
  },
  quick: {
    flexDirection: 'row',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: theme.colors.border,
    paddingTop: theme.spacing.xs,
  },
  quickButton: {
    flex: 1,
    minHeight: theme.minTouch,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: theme.radius.sm,
  },
  pressed: { backgroundColor: theme.colors.surfaceAlt },
  liveRow: { gap: theme.spacing.md, paddingRight: theme.spacing.lg },
  liveItem: { width: 72, alignItems: 'center', gap: theme.spacing.xs },
  liveRing: {
    width: 60,
    height: 60,
    borderRadius: theme.radius.pill,
    borderWidth: 3,
    borderColor: theme.colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  liveInner: {
    width: 50,
    height: 50,
    borderRadius: theme.radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.colors.surfaceAlt,
  },
  liveBadge: {
    paddingHorizontal: 6,
    borderRadius: theme.radius.sm,
    backgroundColor: theme.colors.primary,
  },
  filters: { flexDirection: 'row', gap: theme.spacing.md },
  filter: { flex: 1 },
  separator: { height: 8, backgroundColor: theme.colors.surfaceAlt },
  skeleton: { gap: theme.spacing.md },
  bone: { height: 14, borderRadius: theme.radius.sm, backgroundColor: theme.colors.surfaceAlt },
  boneMedia: { height: 160 },
  empty: { gap: theme.spacing.md },
});
