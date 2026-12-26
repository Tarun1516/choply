// Reveal — a plain wrapper. Sections and rows are simply there when the screen
// is: fading every one of them in delayed the content and was the most obvious
// template tell in the app. Kept as a component so the call sites (and their
// `style`) stay as they were; `index`, `delay` and `distance` are ignored.
import React from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';

export interface RevealProps {
  children: React.ReactNode;
  index?: number;
  delay?: number;
  distance?: number;
  style?: StyleProp<ViewStyle>;
}

export default function Reveal({ children, style }: RevealProps) {
  return <View style={style}>{children}</View>;
}
