// "text scan ai" from Tabler Icons (MIT), via 21st.dev: a page being scanned,
// with the letters AI. Drawn here because the app's Phosphor set has no glyph
// that says "read this text for me".
import React from 'react';
import Svg, { Path } from 'react-native-svg';

export default function TextScanAiIcon({ size = 24, color = '#14100F' }: { size?: number | string; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M8 12h4.5M8 8h6m-6 8h2M3 7V5a2 2 0 0 1 2-2h2M3 17v2a2 2 0 0 0 2 2h2M17 3h2a2 2 0 0 1 2 2v2m-7 14v-4a2 2 0 1 1 4 0v4m-4-2h4m3-4v6"
        stroke={color}
        strokeWidth={1.8}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}
