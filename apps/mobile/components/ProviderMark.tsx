// ProviderMark: the tile that stands in for a grocery app's icon.
//
// The real mark is fetched from logo.dev when a publishable key is configured
// (lib/providerLogo.ts) — the catalog supplies each provider's public domain, so
// no artwork ships in the bundle and no brand is hand-drawn here.
//
// The monogram remains the fallback, not a second-class path: a third-party
// logo service can be offline, rate-limited, or missing a domain from its
// index, and at 44pt a real wordmark is illegible anyway. The tile keeps its
// brand colour underneath, so the swap from logo to monogram never changes the
// layout or moves a row.
//
// The monogram's ink is chosen by the tile's own luminance, so Blinkit's yellow
// never gets white text on it (1.6:1) and Swiggy's orange always does.
import { useEffect, useState } from 'react';
import { Image, View, StyleSheet } from 'react-native';
import { providerLogoUrl } from '@/lib/providerLogo';
import { radius, spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import AppText from '@/components/AppText';
import { inkOn } from '@/lib/theme/brandInk';

export interface ProviderMarkProps {
  /** Brand colour, `#rrggbb`. Comes from the server catalog. */
  brandColor: string;
  monogram: string;
  /** Rendered size in pt. Keep on the 40/44/52/64 grid. */
  size?: number;
  /** Dimmed for a provider that is already connected. */
  muted?: boolean;
  /** Public domain from the server catalog, used to fetch the real logo. */
  domain?: string | null;
}

export default function ProviderMark({ brandColor, monogram, size = 52, muted = false, domain }: ProviderMarkProps) {
  // Yellow needs ink on it; every other brand in the catalog is dark enough
  // for white. 0.45 is the crossover for the catalog's five marks.
  const onBrand = inkOn(brandColor);
  const logo = providerLogoUrl(domain ?? null, size);
  const [logoFailed, setLogoFailed] = useState(false);
  useEffect(() => setLogoFailed(false), [logo]);

  return (
    <View
      style={[
        styles.tile,
        {
          width: size,
          height: size,
          borderRadius: radius.control,
          backgroundColor: brandColor,
          opacity: muted ? 0.55 : 1,
        },
      ]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {logo && !logoFailed ? (
        <Image
          source={{ uri: logo }}
          onError={() => setLogoFailed(true)}
          // Inset a little so the logo does not touch the tile's rounded edge.
          style={{ width: size * 0.72, height: size * 0.72, borderRadius: size * 0.18 }}
          resizeMode="contain"
        />
      ) : (
        <AppText style={[typeScale.titleMedium, { color: onBrand, lineHeight: size * 0.42, fontSize: size * 0.4 }]}>
          {monogram.slice(0, 1).toUpperCase()}
        </AppText>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  tile: {
    alignItems: 'center',
    justifyContent: 'center',
    // A hairline holds the tile's edge on the paper wash, where Blinkit's
    // yellow would otherwise bleed into the page.
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(20,10,8,0.12)',
    marginBottom: spacing[1],
  },
});
