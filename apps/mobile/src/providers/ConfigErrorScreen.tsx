import { Card, Screen, StatusBadge, Text } from '@/components/ui';
import { useT } from '@/i18n';

/**
 * Shown instead of the app when the API URL is missing/invalid (e.g. a production build without EXPO_PUBLIC_API_BASE_URL).
 * The technical reason (variable names, URLs) is for developers only: end users get the generic message.
 */
export function ConfigErrorScreen({ reason }: { reason: string }) {
  const t = useT('common');
  return (
    <Screen>
      <Text variant="title">FARM+</Text>
      <Card>
        <StatusBadge tone="error" label={t('config.badge')} />
        {__DEV__ ? <Text>{reason}</Text> : null}
        <Text muted>{t('config.body')}</Text>
      </Card>
    </Screen>
  );
}
