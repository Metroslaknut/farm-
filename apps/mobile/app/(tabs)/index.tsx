import { Ionicons } from '@expo/vector-icons';
import type { CursorPage, ListingDTO, PostDTO } from '@farmplus/shared-types';
import { formatBaht } from '@farmplus/shared-utils';
import { useRouter, type Href } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { api } from '@/api/client';
import { publicApi } from '@/api/public';
import { useAuth } from '@/auth/AuthProvider';
import { Button, Card, StateView, Text } from '@/components/ui';
import { appConfig } from '@/config/env';
import { useAsync } from '@/hooks/useAsync';
import { useT } from '@/i18n';
import { HOME_AREAS, HOME_FEATURES, webLink, type HomeArea } from '@/lib/home';
import { theme } from '@/theme';

/**
 * Home: the same page as the web home (areas, offers, latest animals, the community card, why FARM+). The community
 * feed itself has its own tab. Pages the app does not have yet (shop, selling) open on the FARM+ website.
 */
export default function HomeScreen() {
  const router = useRouter();
  const t = useT('home');
  const { status } = useAuth();
  const signedIn = status === 'authenticated';
  const openWeb = (path: string) => {
    const url = webLink(appConfig.webBaseUrl, path);
    if (url) void WebBrowser.openBrowserAsync(url);
  };
  const posts = useAsync(
    (signal) =>
      (signedIn ? api : publicApi).request<CursorPage<PostDTO>>(
        'GET',
        signedIn ? '/posts' : '/posts/public',
        { query: { sort: 'recent', limit: 2 }, signal },
      ),
    [signedIn],
  );
  const listings = useAsync(
    (signal) =>
      signedIn
        ? api.request<CursorPage<ListingDTO>>('GET', '/marketplace/listings', {
            query: { sort: 'newest', limit: 6 },
            signal,
          })
        : Promise.resolve(null),
    [signedIn],
  );
  // Entries that need the website are hidden when this build has no website address.
  const areas = HOME_AREAS.filter((a) => 'app' in a.to || webLink(appConfig.webBaseUrl, a.to.web));
  const go = (area: HomeArea) =>
    'app' in area.to ? router.push(area.to.app as Href) : openWeb(area.to.web);
  const hasWeb = Boolean(webLink(appConfig.webBaseUrl, '/'));

  return (
    <ScrollView
      style={styles.page}
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl
          refreshing={false}
          onRefresh={() => {
            posts.reload();
            listings.reload();
          }}
        />
      }
    >
      <View>
        <Text variant="title">FARM+</Text>
        <Text muted>{t('tagline')}</Text>
      </View>

      <View style={styles.section}>
        <Text variant="heading">{t('areas.title')}</Text>
        <View style={styles.grid}>
          {areas.map((area) => {
            const name = t(`areas.${area.key}`);
            return (
              <Pressable
                key={area.key}
                accessibilityRole="button"
                accessibilityLabel={'web' in area.to ? t('areas.openWeb', { name }) : name}
                onPress={() => go(area)}
                style={({ pressed }) => [styles.area, pressed && styles.pressed]}
              >
                <Ionicons
                  name={area.icon as React.ComponentProps<typeof Ionicons>['name']}
                  size={28}
                  color={theme.colors.primary}
                />
                <Text variant="label">{name}</Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      {hasWeb ? (
        <View style={styles.promos}>
          <Promo
            eyebrow={t('promo.sell.eyebrow')}
            title={t('promo.sell.title')}
            link={t('promo.sell.link')}
            onPress={() => openWeb('/market/sell')}
          />
          <Promo
            eyebrow={t('promo.sale.eyebrow')}
            title={t('promo.sale.title')}
            link={t('promo.sale.link')}
            onPress={() => openWeb('/shop?onSale=true')}
            strong
          />
        </View>
      ) : null}

      <Card style={styles.teaser}>
        <View style={styles.teaserHead}>
          <View style={styles.teaserIcon}>
            <Ionicons name="people" size={22} color={theme.colors.textOnPrimary} />
          </View>
          <View style={styles.flex}>
            <Text variant="heading">{t('teaser.title')}</Text>
            <Text muted>{t('teaser.text')}</Text>
          </View>
        </View>
        {posts.error && !posts.data ? (
          <StateView kind="error" error={posts.error} onRetry={posts.reload} />
        ) : !posts.data ? (
          <StateView kind="loading" />
        ) : posts.data.items.length === 0 ? (
          <Text muted>{t('teaser.empty')}</Text>
        ) : (
          posts.data.items.slice(0, 2).map((post) => (
            <Pressable
              key={post.id}
              accessibilityRole="link"
              onPress={() => router.push(signedIn ? `/community/${post.id}` : '/community')}
              style={({ pressed }) => [styles.teaserPost, pressed && styles.pressed]}
            >
              <Text variant="label">{post.author.displayName}</Text>
              <Text numberOfLines={2}>{post.body}</Text>
            </Pressable>
          ))
        )}
        <Button title={t('teaser.go')} onPress={() => router.push('/community')} />
      </Card>

      {signedIn ? (
        <View style={styles.section}>
          <View style={styles.sectionHead}>
            <Text variant="heading">{t('listings.title')}</Text>
            <Pressable accessibilityRole="link" onPress={() => router.push('/market')} hitSlop={8}>
              <Text color={theme.colors.primary} variant="label">
                {t('listings.all')}
              </Text>
            </Pressable>
          </View>
          {listings.error && !listings.data ? (
            <StateView kind="error" error={listings.error} onRetry={listings.reload} />
          ) : !listings.data ? (
            <StateView kind="loading" />
          ) : listings.data.items.length === 0 ? (
            <Text muted>{t('listings.empty')}</Text>
          ) : (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.row}
            >
              {listings.data.items.map((l) => (
                <Pressable
                  key={l.id}
                  accessibilityRole="link"
                  onPress={() => router.push(`/marketplace/${l.id}`)}
                  style={({ pressed }) => [styles.listing, pressed && styles.pressed]}
                >
                  <Text variant="label" numberOfLines={2}>
                    {l.title}
                  </Text>
                  <Text color={theme.colors.primary} variant="label">
                    {formatBaht(l.askingPriceMinor)}
                  </Text>
                  <Text variant="caption" muted numberOfLines={1}>
                    {l.farmName}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
          )}
        </View>
      ) : (
        <Card style={styles.cta}>
          <Text variant="heading" color={theme.colors.textOnPrimary}>
            {t('signInCta.title')}
          </Text>
          <Text color={theme.colors.textOnPrimary}>{t('signInCta.text')}</Text>
          <Button
            title={t('signInCta.button')}
            variant="secondary"
            onPress={() => router.push('/sign-in')}
          />
        </Card>
      )}

      <View style={styles.section} accessibilityLabel={t('features.label')}>
        <Text variant="heading">{t('features.label')}</Text>
        {HOME_FEATURES.map((key) => (
          <View key={key} style={styles.feature}>
            <Text variant="label">{t(`features.${key}.title`)}</Text>
            <Text muted>{t(`features.${key}.text`)}</Text>
          </View>
        ))}
      </View>
    </ScrollView>
  );
}

function Promo({
  eyebrow,
  title,
  link,
  onPress,
  strong = false,
}: {
  eyebrow: string;
  title: string;
  link: string;
  onPress: () => void;
  strong?: boolean;
}) {
  const fg = strong ? theme.colors.textOnPrimary : theme.colors.text;
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`${title}. ${link}`}
      onPress={onPress}
      style={({ pressed }) => [
        styles.promo,
        strong && styles.promoStrong,
        pressed && styles.pressedPromo,
      ]}
    >
      <Text variant="caption" color={fg}>
        {eyebrow}
      </Text>
      <Text variant="heading" color={fg}>
        {title}
      </Text>
      <Text variant="label" color={strong ? theme.colors.textOnPrimary : theme.colors.primary}>
        {link} →
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: theme.colors.background },
  content: { padding: theme.spacing.lg, gap: theme.spacing.xl },
  flex: { flex: 1 },
  section: { gap: theme.spacing.md },
  sectionHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: theme.spacing.md },
  area: {
    width: '30%',
    flexGrow: 1,
    minHeight: 88,
    alignItems: 'center',
    justifyContent: 'center',
    gap: theme.spacing.xs,
    padding: theme.spacing.sm,
    borderRadius: theme.radius.md,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface,
  },
  pressed: { backgroundColor: theme.colors.surfaceAlt },
  promos: { gap: theme.spacing.md },
  promo: {
    gap: theme.spacing.xs,
    padding: theme.spacing.lg,
    borderRadius: theme.radius.md,
    backgroundColor: theme.colors.primarySoft,
  },
  promoStrong: { backgroundColor: theme.colors.primary },
  pressedPromo: { opacity: 0.85 },
  teaser: { gap: theme.spacing.md },
  teaserHead: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing.md },
  teaserIcon: {
    width: 44,
    height: 44,
    borderRadius: theme.radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.colors.primary,
  },
  teaserPost: {
    gap: theme.spacing.xs,
    minHeight: theme.minTouch,
    padding: theme.spacing.md,
    borderRadius: theme.radius.sm,
    borderWidth: 1,
    borderColor: theme.colors.border,
  },
  row: { gap: theme.spacing.md, paddingRight: theme.spacing.lg },
  listing: {
    width: 160,
    minHeight: 110,
    gap: theme.spacing.xs,
    padding: theme.spacing.md,
    borderRadius: theme.radius.md,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface,
  },
  cta: { gap: theme.spacing.md, backgroundColor: theme.colors.primary },
  feature: {
    gap: theme.spacing.xs,
    padding: theme.spacing.md,
    borderRadius: theme.radius.md,
    backgroundColor: theme.colors.surface,
  },
});
