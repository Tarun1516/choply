// ContentRenderer: a minimal block-based content renderer. Accepts a list of
// blocks (heading, paragraph, bullet, image) and renders them with theme
// styles. Sufficient for blog-style posts without pulling in a markdown lib.
import { View, type ViewStyle, type StyleProp } from 'react-native';
import { typeScale } from '@/lib/theme/type';
import { useTheme } from '@/lib/theme/ThemeProvider';
import AppText from '@/components/AppText';

export type ContentBlock =
  | { type: 'heading'; level: 1 | 2 | 3; text: string }
  | { type: 'paragraph'; text: string }
  | { type: 'bullet'; items: string[] }
  | { type: 'quote'; text: string }
  | { type: 'image'; alt: string };

export interface ContentRendererProps {
  blocks: ContentBlock[];
  style?: StyleProp<ViewStyle>;
}

export default function ContentRenderer({ blocks, style }: ContentRendererProps) {
  const theme = useTheme();
  return (
    <View style={[{ gap: 12 }, style]}>
      {blocks.map((b, i) => {
        switch (b.type) {
          case 'heading': {
            const size = b.level === 1 ? 22 : b.level === 2 ? 18 : 15;
            return (
              <AppText
                key={i}
                style={{ color: theme.text, fontSize: size, fontWeight: '700' }}
                accessibilityRole="header"
              >
                {b.text}
              </AppText>
            );
          }
          case 'paragraph':
            return (
              <AppText key={i} style={{ color: theme.text, ...typeScale.bodyLarge,lineHeight: 22 }}>
                {b.text}
              </AppText>
            );
          case 'bullet':
            return (
              <View key={i} style={{ gap: 4 }}>
                {b.items.map((item, j) => (
                  <View key={j} style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
                    <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: theme.primary }} />
                    <AppText style={{ color: theme.text, ...typeScale.bodyLarge,flex: 1 }}>{item}</AppText>
                  </View>
                ))}
              </View>
            );
          case 'quote':
            return (
              <View
                key={i}
                style={{
                  paddingLeft: 12,
                  borderLeftWidth: 3,
                  borderLeftColor: theme.primary,
                }}
              >
                <AppText style={{ color: theme.textSecondary, ...typeScale.body,fontStyle: 'italic' }}>{b.text}</AppText>
              </View>
            );
          case 'image':
            return (
              <View
                key={i}
                style={{
                  height: 160,
                  borderRadius: 12,
                  backgroundColor: theme.surfaceMuted,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
                accessibilityLabel={b.alt}
                accessibilityRole="image"
              >
                <AppText style={{ color: theme.textSecondary, ...typeScale.caption }}>{b.alt}</AppText>
              </View>
            );
        }
      })}
    </View>
  );
}
