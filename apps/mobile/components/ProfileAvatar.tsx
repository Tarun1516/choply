import React, { useEffect, useState } from 'react';
import { Image, View, StyleSheet } from 'react-native';
import Icon from './Icon';
import AppText from './AppText';
import { useTheme } from '@/lib/theme/ThemeProvider';

/**
 * The cook's own face.
 *
 * `uri` is the provider photo — for a Google sign-in that is the Google account
 * picture, carried through Clerk's `user.imageUrl` and preferred over the stored
 * Choply avatar until the cook uploads their own (see lib/session.tsx).
 *
 * When there is no photo the fallback is the cook's initials, not a generic
 * person outline: a monogram is what iOS draws for a contact, it survives a
 * failed image load, and it never looks like a broken image.
 */
export default function ProfileAvatar({ uri, size = 36, name }: { uri?: string | null; size?: number; name?: string | null }) {
  const theme = useTheme();
  const [failed, setFailed] = useState(false);

  useEffect(() => setFailed(false), [uri]);

  if (uri && !failed) {
    return (
      <Image
        source={{ uri }}
        style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: theme.surfaceMuted }}
        resizeMode="cover"
        accessibilityIgnoresInvertColors
        onError={() => setFailed(true)}
      />
    );
  }

  const initials = (name ?? '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]!.toUpperCase())
    .join('');

  if (initials) {
    return (
      <View style={[styles.fallback, { width: size, height: size, borderRadius: size / 2, backgroundColor: theme.primarySoft }]}>
        <AppText
          style={{ color: theme.primaryText, fontSize: Math.round(size * 0.38), fontWeight: '700' }}
          allowFontScaling={false}
        >
          {initials}
        </AppText>
      </View>
    );
  }

  return (
    <View style={[styles.fallback, { width: size, height: size, borderRadius: size / 2, backgroundColor: theme.surfaceMuted }]}>
      <Icon name="circle" size={size * 0.62} color={theme.textSecondary} />
    </View>
  );
}

const styles = StyleSheet.create({
  fallback: { alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
});
