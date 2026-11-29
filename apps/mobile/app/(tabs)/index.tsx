import type { CursorPage, LiveDTO, PostDTO } from '@farmplus/shared-types';
import { useRouter } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useMemo } from 'react';
import {
  Alert,
  FlatList,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { api } from '@/api/client';
import { appConfig } from '@/config/env';
import { useAuth } from '@/auth/AuthProvider';
import { PostCard } from '@/components/community/PostCard';
import { Button, Card, PressableCard, StateView, StatusBadge, Text } from '@/components/ui';
import { publicApi } from '@/api/public';
import { useCursorList } from '@/hooks/useCursorList';
import { useAsync } from '@/hooks/useAsync';
import { useT } from '@/i18n';
import { theme } from '@/theme';

function HomeActions() {
  const router = useRouter();
  const t = useT('home');
  const startLive = () => {
    if (!appConfig.webBaseUrl) {
      Alert.alert(t('home.live.webMissingTitle'), t('home.live.webMissingBody'));
      return;
    }
    void WebBrowser.openBrowserAsync(`${appConfig.webBaseUrl}/live/host`);
  };
  return (
    <Card style={styles.composer}>
      <Text variant="heading">{t('home.community.title')}</Text>
      <PressableCard
        accessibilityLabel={t('home.post.open')}
        onPress={() => router.push('/community/new')}
      >
        <Text muted>{t('home.post.prompt')}</Text>
      </PressableCard>
      <View style={styles.actions}>
        <Button
          title={t('home.action.photo')}
          variant="secondary"
          onPress={() => router.push('/community/new')}
        />
        <Button
          title={t('home.action.video')}
          variant="secondary"
          onPress={() => router.push('/videos/upload')}
        />
        <Button title={t('home.action.live')} variant="ghost" onPress={startLive} />
      </View>
    </Card>
  );
}

function LiveStrip() {
  const router = useRouter();
  const t = useT('home');
  const { status } = useAuth();
  const live = useAsync(
    (signal) => publicApi.request<CursorPage<LiveDTO>>('GET', '/live/public', { signal }),
    [],
  );
  if (live.loading && !live.data)
    return <StateView kind="loading" label={t('home.live.loading')} />;
  if (live.error && !live.data)
    return <StateView kind="error" error={live.error} onRetry={live.reload} />;
  if (!live.data?.items.length) return null;
  return (
    <View style={styles.liveSection}>
      <Text variant="heading">{t('home.live.title')}</Text>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.liveRow}
      >
        {live.data.items.map((item) => (
          <Pressable
            key={item.id}
            accessibilityRole="button"
            accessibilityLabel={t('home.live.open', { title: item.title })}
            onPress={() =>
              router.push(
                status === 'authenticated'
                  ? `/live/${item.id}`
                  : { pathname: '/sign-in', params: { redirect: `/live/${item.id}` } },
              )
            }
            style={({ pressed }) => [styles.liveCard, pressed && styles.pressed]}
          >
            <StatusBadge tone="error" label={t('home.live.badge')} />
            <Text variant="label" numberOfLines={2}>
              {item.host.displayName}
            </Text>
            <Text variant="caption" muted numberOfLines={2}>
              {item.title}
            </Text>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}

export default function HomeScreen() {
  const router = useRouter();
  const t = useT('home');
  const { status } = useAuth();
  const fetchPage = useMemo(
    () => (cursor: string | undefined, signal: AbortSignal) => {
      const client = status === 'authenticated' ? api : publicApi;
      return client.request<CursorPage<PostDTO>>(
        'GET',
        status === 'authenticated' ? '/posts' : '/posts/public',
        {
          query: { sort: 'recent', limit: 10, ...(cursor ? { cursor } : {}) },
          signal,
        },
      );
    },
    [status],
  );
  const list = useCursorList<PostDTO>(fetchPage, [status]);
  const header = (
    <View style={styles.header}>
      <View>
        <Text variant="title">FARM+</Text>
        <Text muted>{t('tagline')}</Text>
      </View>
      <HomeActions />
      <LiveStrip />
      <Text variant="heading">{t('home.feed.title')}</Text>
    </View>
  );
  if (list.error && list.items.length === 0)
    return (
      <View style={styles.fill}>
        {header}
        <StateView kind="error" error={list.error} onRetry={list.reload} />
      </View>
    );
  return (
    <FlatList
      style={styles.fill}
      contentContainerStyle={styles.content}
      data={list.items}
      keyExtractor={(post) => post.id}
      ListHeaderComponent={header}
      ListEmptyComponent={
        list.loading ? (
          <StateView kind="loading" label={t('home.feed.loading')} />
        ) : (
          <View style={styles.empty}>
            <StateView
              kind="empty"
              title={t('home.feed.emptyTitle')}
              message={t('home.feed.emptyMessage')}
            />
            {status !== 'authenticated' ? (
              <Button title={t('home.signIn')} onPress={() => router.push('/sign-in')} />
            ) : null}
          </View>
        )
      }
      ListFooterComponent={list.loadingMore ? <StateView kind="loading" /> : null}
      refreshControl={<RefreshControl refreshing={list.loading} onRefresh={list.reload} />}
      onEndReached={list.loadMore}
      onEndReachedThreshold={0.4}
      renderItem={({ item }) => (
        <PostCard
          post={item}
          readOnly={status !== 'authenticated'}
          onChange={list.replaceItem}
          onRemoved={list.removeItem}
        />
      )}
    />
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: theme.colors.background },
  content: { padding: theme.spacing.lg, gap: theme.spacing.lg },
  header: { gap: theme.spacing.lg },
  composer: { gap: theme.spacing.md },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: theme.spacing.sm },
  liveSection: { gap: theme.spacing.md },
  liveRow: { gap: theme.spacing.md, paddingRight: theme.spacing.lg },
  liveCard: {
    width: 150,
    minHeight: 120,
    padding: theme.spacing.md,
    justifyContent: 'space-between',
    borderRadius: theme.radius.md,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface,
  },
  pressed: { backgroundColor: theme.colors.surfaceAlt },
  empty: { gap: theme.spacing.md },
});
