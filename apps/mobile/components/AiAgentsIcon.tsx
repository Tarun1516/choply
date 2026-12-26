// "ai agents" from Tabler Icons (MIT), via 21st.dev, chosen by the product
// owner as the mark for the agents.
import React from 'react';
import Svg, { Path } from 'react-native-svg';

export default function AiAgentsIcon({ size = 24, color = '#14100F' }: { size?: number | string; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M17 19a2 2 0 1 0 4 0a2 2 0 1 0-4 0M3 19a2 2 0 1 0 4 0a2 2 0 1 0-4 0m7-14a2 2 0 1 0 4 0a2 2 0 1 0-4 0M6 5a1 1 0 1 0-2 0a1 1 0 0 0 2 0m12 0a1 1 0 1 0 2 0a1 1 0 0 0-2 0M4 12a1 1 0 1 0 2 0a1 1 0 0 0-2 0m7 0a1 1 0 1 0 2 0a1 1 0 0 0-2 0m7 0a1 1 0 1 0 2 0a1 1 0 0 0-2 0m-7 7a1 1 0 1 0 2 0a1 1 0 0 0-2 0"
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}
