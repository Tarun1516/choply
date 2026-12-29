// "artificial intelligence 07" from Hugeicons (free set, MIT), via 21st.dev,
// chosen by the product owner as the mark for Ask Uneats.
import React from 'react';
import Svg, { Path } from 'react-native-svg';

const PATHS = [
  'M12.998 2c-.717 0-1.586 0-1.856.189s-.383.519-.61 1.18c-.258.745-.441 1.52-1.158 1.965l-.348.194c-.883.44-1.782.066-2.662-.174a5.3 5.3 0 0 0-1.17-.174a.46.46 0 0 0-.41.229L3.14 8.14a.46.46 0 0 0-.011.466c.126.218.342.555.633.87c.695.751 1.51 1.418 1.51 2.528s-.815 1.776-1.51 2.528a5 5 0 0 0-.633.87a.46.46 0 0 0 .011.465L4.785 18.6a.46.46 0 0 0 .409.229c.27-.01.712-.048 1.17-.174c.88-.24 1.78-.614 2.662-.175l.348.195c.717.445.9 1.22 1.158 1.966c.227.66.34.99.61 1.179s1.139.18 1.856.18',
  'M12.998 15.5a3.5 3.5 0 0 1 0-7',
  'M20.248 4.75L17.998 7h-2m3.5-2.25a.75.75 0 1 0 1.5 0a.75.75 0 0 0-1.5 0m.75 14.5L17.998 17h-2m3.5 2.25a.75.75 0 1 1 1.5 0a.75.75 0 0 1-1.5 0m.75-7.25h-4.25m3.5 0a.75.75 0 1 0 1.5 0a.75.75 0 0 0-1.5 0',
];

export default function AskUneatsIcon({ size = 24, color = '#14100F' }: { size?: number | string; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      {PATHS.map((d) => (
        <Path key={d} d={d} stroke={color} strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" />
      ))}
    </Svg>
  );
}
