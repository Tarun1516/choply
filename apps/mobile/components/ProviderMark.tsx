// ProviderMark: the square tile that stands in for a grocery app's icon.
//
// These are NOT the providers' trademarks. We draw a rounded square in each
// brand's own colour with the brand's initial, because (a) shipping the real
// marks requires licensed artwork per brand, and (b) the tiles must survive
// being rendered at 44pt, where a full wordmark is illegible anyway. The shape,
// colour and letter together do the recognisable work; swapping in real SVG
// assets later means replacing this component's body and nothing else.
//
// The monogram's ink is chosen by the tile's own luminance, so Blinkit's yellow
// never gets white text on it (1.6:1) and Swiggy's orange always does.
import { View, StyleSheet } from 'react-native';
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
}

export default function ProviderMark({ brandColor, monogram, size = 52, muted = false }: ProviderMarkProps) {
  // Yellow needs ink on it; every other brand in the catalog is dark enough
  // for white. 0.45 is the crossover for the catalog's five marks.
  const onBrand = inkOn(brandColor);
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
      <AppText style={[typeScale.titleMedium, { color: onBrand, lineHeight: size * 0.42, fontSize: size * 0.4 }]}>
        {monogram.slice(0, 1).toUpperCase()}
      </AppText>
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
