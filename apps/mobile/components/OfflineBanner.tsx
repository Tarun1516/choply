// Offline banner (FR-1.8): shown when a screen is rendering a cached snapshot
// because the network is unavailable. Tells the cook WHY the data may be stale
// and when it was saved, with a one-tap retry — never a silent fake state.
import React from 'react';
import { View, Pressable } from 'react-native';
import AppText from '@/components/AppText';
import Icon from '@/components/Icon';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { t } from '@/lib/i18n';

export default function OfflineBanner({ cachedAt, onRetry }: { cachedAt: number | null; onRetry?: () => void }) {
  const theme = useTheme();
  return (
    <View
      accessibilityRole="alert"
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        padding: 10,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: theme.warning,
        backgroundColor: theme.warningSoft,
      }}
    >
      <Icon name="info" size={14} color={theme.warningText} />
      <AppText variant="caption" style={{ color: theme.warningText, flex: 1 }}>
        {t('library.offlineBanner', { when: cachedAt ? new Date(cachedAt).toLocaleString() : '' })}
      </AppText>
      {onRetry ? (
        <Pressable onPress={onRetry} hitSlop={8} accessibilityRole="button" accessibilityLabel={t('common.retry')}>
          <AppText variant="captionStrong" style={{ color: theme.warningText }}>{t('common.retry')}</AppText>
        </Pressable>
      ) : null}
    </View>
  );
}
