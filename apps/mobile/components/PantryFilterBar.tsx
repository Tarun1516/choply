// PantryFilterBar: horizontal scrolling row of filter chips for the pantry
// list (categories, expiry, "low stock"). Controlled.
import { ScrollView } from 'react-native';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { t } from '@/lib/i18n';
import Chip from './Chip';

export interface PantryFilter {
  id: string;
  label: string;
}

export interface PantryFilterBarProps {
  filters: PantryFilter[];
  selected: string[];
  onToggle: (id: string) => void;
}

export default function PantryFilterBar({ filters, selected, onToggle }: PantryFilterBarProps) {
  const theme = useTheme();
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={{ paddingHorizontal: 16, gap: 8, backgroundColor: theme.bg, paddingVertical: 8 }}
      accessibilityRole="tablist"
      accessibilityLabel={t('common.filter')}
    >
      {filters.map((f) => (
        <Chip
          key={f.id}
          label={f.label}
          selected={selected.includes(f.id)}
          onPress={() => onToggle(f.id)}
          accessibilityLabel={`Filter by ${f.label}`}
        />
      ))}
    </ScrollView>
  );
}
