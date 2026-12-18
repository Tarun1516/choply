// ProviderGlyph: the small mark that sits beside "Signed in with Google".
//
// The sign-in provider is a brand, so its real logo is fetched from logo.dev
// (the same licensed source the Linked apps tiles use) rather than hand-drawn.
// When the key is absent, the service is offline, or the provider is not a
// brand we know a domain for, the glyph degrades to a lettered tile that keeps
// the row's height and alignment. Nothing here ever renders a broken image.
import { useEffect, useState } from 'react';
import { Image, View, StyleSheet } from 'react-native';
import { providerLogoUrl } from '@/lib/providerLogo';
import { radius } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { inkOn } from '@/lib/theme/brandInk';
import AppText from '@/components/AppText';

/** The public domain for each sign-in provider Clerk can report. */
const PROVIDER_DOMAIN: Record<string, string> = {
  google: 'google.com',
  apple: 'apple.com',
  microsoft: 'microsoft.com',
  github: 'github.com',
};

/** Brand plate behind the mark, so a transparent logo still reads. */
const PROVIDER_BRAND: Record<string, string> = {
  google: '#FFFFFF',
  apple: '#111111',
  microsoft: '#FFFFFF',
  github: '#24292F',
};

export default function ProviderGlyph({ provider, size = 18 }: { provider: string; size?: number }) {
  const theme = useTheme();
  const key = provider.trim().toLowerCase();
  const domain = PROVIDER_DOMAIN[key] ?? null;
  const brand = PROVIDER_BRAND[key] ?? theme.surfaceMuted;
  const logo = providerLogoUrl(domain, size);
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [logo]);

  return (
    <View
      style={[
        styles.tile,
        {
          width: size,
          height: size,
          borderRadius: radius.control,
          backgroundColor: domain ? brand : theme.surfaceMuted,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: theme.border,
        },
      ]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {logo && !failed ? (
        <Image
          source={{ uri: logo }}
          onError={() => setFailed(true)}
          style={{ width: size * 0.7, height: size * 0.7 }}
          resizeMode="contain"
          accessibilityIgnoresInvertColors
        />
      ) : (
        <AppText
          style={[typeScale.caption, { color: inkOn(domain ? brand : theme.surfaceMuted), fontSize: Math.round(size * 0.5), lineHeight: size }]}
          allowFontScaling={false}
        >
          {provider.slice(0, 1).toUpperCase()}
        </AppText>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  tile: { alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
});
