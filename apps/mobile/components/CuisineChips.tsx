// CuisineChips: vertical-ish wrapping row of cuisine chips with an "All"
// option. The caller owns the selection state.
import { ScrollView } from 'react-native';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { t } from '@/lib/i18n';
import Chip from './Chip';

export const CUISINES = [
  'All', 'Indian', 'Italian', 'Chinese', 'Mexican', 'Thai',
  'Japanese', 'Mediterranean', 'American', 'French', 'Korean',
  'Middle Eastern', 'North Indian', 'South Indian', 'Continental',
] as const;
export type Cuisine = (typeof CUISINES)[number];

export interface CuisineChipsProps {
  selected: Cuisine;
  onSelect: (cuisine: Cuisine) => void;
}

export default function CuisineChips({ selected, onSelect }: CuisineChipsProps) {
  const theme = useTheme();
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={{ paddingHorizontal: 16, gap: 8, backgroundColor: theme.bg, paddingVertical: 8 }}
      accessibilityRole="tablist"
      accessibilityLabel={t('recipe.cuisine')}
    >
      {CUISINES.map((c) => (
        <Chip
          key={c}
          label={c === 'All' ? t('library.all') : c}
          selected={c === selected}
          onPress={() => onSelect(c)}
          accessibilityLabel={`Filter by ${c} cuisine`}
        />
      ))}
    </ScrollView>
  );
}
