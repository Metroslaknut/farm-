import { useEffect, useState } from 'react';
import { Animated, Pressable, StyleSheet, View } from 'react-native';
import { DEVICE_UNLOCK } from '@farmplus/shared-types';
import { Text } from '@/components/ui';
import { useT } from '@/i18n';
import { theme } from '@/theme';

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'del'] as const;
/** Big keys: at least 64dp, well above the 48dp minimum, for one-thumb use outdoors. */
const KEY_SIZE = 72;

/**
 * 6 dots and a number pad. The digits are never shown or announced: a screen reader hears "3 of 6 digits entered".
 * `shake` changes (a counter) to shake the dots after a wrong PIN.
 */
export function PinPad({
  value,
  onChange,
  disabled,
  shake = 0,
}: {
  value: string;
  onChange: (next: string) => void;
  disabled?: boolean;
  shake?: number;
}) {
  const t = useT('auth');
  const total = DEVICE_UNLOCK.pinLength;
  const [offset] = useState(() => new Animated.Value(0));

  useEffect(() => {
    if (!shake) return;
    const step = (to: number) =>
      Animated.timing(offset, { toValue: to, duration: 50, useNativeDriver: true });
    Animated.sequence([step(10), step(-10), step(8), step(-8), step(0)]).start();
  }, [shake, offset]);

  const press = (key: (typeof KEYS)[number]) => {
    if (disabled) return;
    if (key === 'del') onChange(value.slice(0, -1));
    else if (key && value.length < total) onChange(value + key);
  };

  return (
    <View style={styles.wrap}>
      <Animated.View
        style={[styles.dots, { transform: [{ translateX: offset }] }]}
        accessible
        accessibilityRole="text"
        accessibilityLabel={t('pin.progress', { count: value.length, total })}
        accessibilityLiveRegion="polite"
      >
        {Array.from({ length: total }, (_, i) => (
          <View key={i} style={[styles.dot, i < value.length && styles.dotFilled]} />
        ))}
      </Animated.View>
      <View style={styles.pad}>
        {KEYS.map((key, i) =>
          key === '' ? (
            <View key={i} style={styles.key} />
          ) : (
            <Pressable
              key={i}
              accessibilityRole="button"
              accessibilityLabel={key === 'del' ? t('pin.delete') : key}
              accessibilityState={{ disabled: Boolean(disabled) }}
              disabled={disabled}
              onPress={() => press(key)}
              style={({ pressed }) => [styles.key, styles.keyButton, pressed && styles.keyPressed]}
            >
              <Text variant="title" color={key === 'del' ? theme.colors.textMuted : undefined}>
                {key === 'del' ? '⌫' : key}
              </Text>
            </Pressable>
          ),
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { alignItems: 'center', gap: theme.spacing.xl },
  dots: { flexDirection: 'row', gap: theme.spacing.lg },
  dot: {
    width: 16,
    height: 16,
    borderRadius: theme.radius.pill,
    borderWidth: 2,
    borderColor: theme.colors.borderStrong,
  },
  dotFilled: { backgroundColor: theme.colors.text, borderColor: theme.colors.text },
  pad: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    width: KEY_SIZE * 3 + theme.spacing.lg * 2,
    gap: theme.spacing.lg,
    justifyContent: 'center',
  },
  key: { width: KEY_SIZE, height: KEY_SIZE, alignItems: 'center', justifyContent: 'center' },
  keyButton: { borderRadius: theme.radius.pill, backgroundColor: theme.colors.surface },
  keyPressed: { backgroundColor: theme.colors.surfaceAlt },
});
