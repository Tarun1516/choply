// IngredientPicker: autocomplete-style picker. The caller supplies the list of
// available ingredients; as the user types, matching items are surfaced and
// selecting one calls `onSelect` and clears the input. Keeps the implementation
// fully self-contained (no virtualization) — suited to lists of a few hundred.
import { useMemo, useState } from 'react';
import { Pressable, TextInput, View } from 'react-native';
import { typeScale, fontFamily } from '@/lib/theme/type';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { t } from '@/lib/i18n';
import AppText from '@/components/AppText';

export interface Ingredient {
  id: string;
  name: string;
  category?: string;
}

export interface IngredientPickerProps {
  ingredients: Ingredient[];
  onSelect: (ingredient: Ingredient) => void;
  placeholder?: string;
  /** Optional: pre-selected ingredient ids to filter out. */
  excludeIds?: string[];
}

export default function IngredientPicker({
  ingredients,
  onSelect,
  placeholder = t('library.searchPlaceholder'),
  excludeIds = [],
}: IngredientPickerProps) {
  const theme = useTheme();
  const [query, setQuery] = useState('');

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return ingredients.filter((i) => !excludeIds.includes(i.id)).slice(0, 8);
    return ingredients
      .filter((i) => !excludeIds.includes(i.id) && i.name.toLowerCase().includes(q))
      .slice(0, 10);
  }, [ingredients, query, excludeIds]);

  return (
    <View style={{ gap: 8 }} accessibilityRole="combobox">
      <TextInput
        value={query}
        onChangeText={setQuery}
        placeholder={placeholder}
        placeholderTextColor={theme.textSecondary}
        style={[{ fontFamily: fontFamily.system }, {
          borderWidth: 1,
          borderColor: theme.border,
          borderRadius: 0,
          paddingHorizontal: 16,
          paddingVertical: 12,
          backgroundColor: theme.surfaceMuted,
          color: theme.text,
          ...typeScale.bodyLarge,}]}
        accessibilityLabel={t('common.search')}
        autoCapitalize="none"
        autoCorrect={false}
      />
      {results.length > 0 ? (
        <View
          style={{
            borderWidth: 1,
            borderColor: theme.border,
            borderRadius: 0,
            backgroundColor: theme.surface,
            overflow: 'hidden',
          }}
        >
          {results.map((item, idx) => (
            <Pressable
              key={item.id}
              onPress={() => {
                onSelect(item);
                setQuery('');
              }}
              accessibilityRole="button"
              accessibilityLabel={`${t('community.add')} ${item.name}`}
              style={{
                paddingHorizontal: 16,
                paddingVertical: 12,
                borderTopWidth: idx === 0 ? 0 : 1,
                borderTopColor: theme.border,
              }}
            >
              <AppText style={{ color: theme.text, ...typeScale.body,}}>{item.name}</AppText>
              {item.category ? (
                <AppText style={{ color: theme.textSecondary, ...typeScale.caption }}>{item.category}</AppText>
              ) : null}
            </Pressable>
          ))}
        </View>
      ) : null}
    </View>
  );
}
