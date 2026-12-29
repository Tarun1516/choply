// Unit picker: a field that opens a searchable sheet of the units the pantry
// actually stores (weight, volume, count). The pantry used to take the unit as
// free text, so "g", "gram" and "grams" were three different units and the
// stock maths could never match them. Choosing from one vocabulary keeps an
// item's unit consistent with what recipes and the AI parsers emit.
//
// Presentation follows the Input field it replaces: same box, same caption,
// same focus language. The sheet is a paper plate with ink rows and the chosen
// unit carries a tick, not a hue.
import { useMemo, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { typeScale, fontFamily } from '@/lib/theme/type';
import { translateLiteral } from '@/lib/i18n';
import { haptics } from '@/lib/haptics';
import Icon from './Icon';
import AppText from './AppText';
import SheetClose from './SheetClose';
import UnitIcon from './UnitIcon';

/** The shared unit vocabulary. `short` is what is stored on the item; the
 *  label is what the cook reads. Ordered by how often a kitchen uses them. */
export const COMMON_UNITS: Array<{ short: string; label: string; group: 'weight' | 'volume' | 'count' }> = [
  { short: 'g', label: 'gram', group: 'weight' },
  { short: 'kg', label: 'kilogram', group: 'weight' },
  { short: 'ml', label: 'millilitre', group: 'volume' },
  { short: 'l', label: 'litre', group: 'volume' },
  { short: 'tsp', label: 'teaspoon', group: 'volume' },
  { short: 'tbsp', label: 'tablespoon', group: 'volume' },
  { short: 'cup', label: 'cup', group: 'volume' },
  { short: 'pcs', label: 'piece', group: 'count' },
  { short: 'dozen', label: 'dozen', group: 'count' },
  { short: 'pinch', label: 'pinch', group: 'count' },
  { short: 'bunch', label: 'bunch', group: 'count' },
  { short: 'packet', label: 'packet', group: 'count' },
  { short: 'can', label: 'can', group: 'count' },
  { short: 'slice', label: 'slice', group: 'count' },
  { short: 'mg', label: 'milligram', group: 'weight' },
  { short: 'oz', label: 'ounce', group: 'weight' },
  { short: 'lb', label: 'pound', group: 'weight' },
  { short: 'fl oz', label: 'fluid ounce', group: 'volume' },
];

const GROUPS: Array<{ key: 'weight' | 'volume' | 'count'; label: string }> = [
  { key: 'weight', label: 'Weight' },
  { key: 'volume', label: 'Volume' },
  { key: 'count', label: 'Count' },
];

interface UnitPickerProps {
  value: string;
  onChange: (unit: string) => void;
  label?: string;
  accessibilityLabel?: string;
  placeholder?: string;
}

export default function UnitPicker({ value, onChange, label, accessibilityLabel, placeholder }: UnitPickerProps) {
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return COMMON_UNITS;
    return COMMON_UNITS.filter((u) => u.short.toLowerCase().includes(q) || u.label.toLowerCase().includes(q));
  }, [query]);

  const pick = (unit: string) => {
    haptics.selection();
    onChange(unit);
    setOpen(false);
    setQuery('');
  };

  const custom = query.trim();
  const customIsNew = custom.length > 0 && !COMMON_UNITS.some((u) => u.short.toLowerCase() === custom.toLowerCase());

  return (
    <View style={styles.field}>
      {label ? <AppText style={[typeScale.captionStrong, { color: theme.textSecondary }]}>{translateLiteral(label)}</AppText> : null}
      <Pressable
        onPress={() => { haptics.selection(); setOpen(true); }}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel ?? label ?? 'Unit'}
        accessibilityValue={{ text: value }}
        accessibilityState={{ expanded: open }}
        style={[styles.box, { backgroundColor: theme.surfaceMuted, borderColor: theme.border }]}
      >
        <UnitIcon unit={value} color={theme.text} />
        <AppText style={[typeScale.body, { color: value ? theme.text : theme.textSecondary, flex: 1 }]} numberOfLines={1}>
          {value || translateLiteral(placeholder ?? 'Unit')}
        </AppText>
        <Icon name="chevron-down" size={18} color={theme.textSecondary} />
      </Pressable>

      <Modal visible={open} transparent animationType="slide" onRequestClose={() => setOpen(false)}>
        <Pressable style={[styles.backdrop, { backgroundColor: theme.overlay }]} onPress={() => setOpen(false)} accessibilityLabel="Close unit picker">
          <Pressable
            style={[styles.sheet, { backgroundColor: theme.surface, borderColor: theme.border }]}
            onPress={(e) => e.stopPropagation()}
          >
            <View style={[styles.handle, { backgroundColor: theme.border }]} />
            <View style={styles.sheetHead}>
              <AppText variant="title" style={styles.sheetTitle}>{translateLiteral('Choose a unit')}</AppText>
              <SheetClose onClose={() => setOpen(false)} label={translateLiteral('Close unit picker')} />
            </View>
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder={translateLiteral('Search or type a unit')}
              placeholderTextColor={theme.textSecondary}
              autoCapitalize="none"
              autoCorrect={false}
              accessibilityLabel={translateLiteral('Search or type a unit')}
              style={[{ fontFamily: fontFamily.system }, [styles.search, { borderColor: theme.border, backgroundColor: theme.surfaceMuted, color: theme.text }]]}
            />
            <ScrollView style={styles.list} keyboardShouldPersistTaps="handled">
              {customIsNew ? (
                <Pressable
                  onPress={() => pick(custom)}
                  accessibilityRole="button"
                  accessibilityLabel={`Use ${custom} as the unit`}
                  style={[styles.row, { borderColor: theme.border }]}
                >
                  <AppText style={{ color: theme.text, flex: 1 }}>{`Use “${custom}”`}</AppText>
                  <Icon name="plus" size={18} color={theme.textSecondary} />
                </Pressable>
              ) : null}
              {GROUPS.map((group) => {
                const units = filtered.filter((u) => u.group === group.key);
                if (!units.length) return null;
                return (
                  <View key={group.key} style={styles.group}>
                    <AppText style={[typeScale.captionStrong, { color: theme.textSecondary }]}>{translateLiteral(group.label)}</AppText>
                    {units.map((u) => {
                      const on = value.toLowerCase() === u.short.toLowerCase();
                      return (
                        <Pressable
                          key={u.short}
                          onPress={() => pick(u.short)}
                          accessibilityRole="button"
                          accessibilityLabel={`${u.short} — ${u.label}`}
                          accessibilityState={{ selected: on }}
                          style={[
                            styles.row,
                            { borderColor: theme.border, backgroundColor: on ? theme.inkSoft : 'transparent' },
                          ]}
                        >
                          <View style={[styles.unitBadge, { borderColor: theme.border }]}>
                            <UnitIcon unit={u.short} size={20} color={theme.text} />
                            <AppText style={[typeScale.captionStrong, { color: theme.text }]}>{u.short}</AppText>
                          </View>
                          <AppText style={{ color: theme.text, flex: 1 }}>{translateLiteral(u.label)}</AppText>
                          {on ? <Icon name="check" size={18} color={theme.text} /> : null}
                        </Pressable>
                      );
                    })}
                  </View>
                );
              })}
              {!filtered.length && !customIsNew ? (
                <AppText style={{ color: theme.textSecondary, paddingVertical: spacing[3] }}>
                  {translateLiteral('No matching unit. Type your own above.')}
                </AppText>
              ) : null}
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  field: { gap: spacing[1] },
  box: {
    minHeight: 48, borderRadius: radius.control, borderWidth: 1,
    flexDirection: 'row', alignItems: 'center', gap: spacing[2],
    paddingHorizontal: spacing[3],
  },
  backdrop: { flex: 1, justifyContent: 'flex-end' },
  sheet: {
    borderTopLeftRadius: radius.sheet, borderTopRightRadius: radius.sheet,
    borderWidth: 1, borderBottomWidth: 0,
    padding: spacing[4], paddingBottom: spacing[6], gap: spacing[3],
    maxHeight: '78%',
  },
  handle: { alignSelf: 'center', width: 36, height: 4, borderRadius: radius.pill },
  sheetHead: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  sheetTitle: { flex: 1 },
  search: {
    borderWidth: 1, borderRadius: radius.control,
    paddingHorizontal: spacing[3], minHeight: 44, ...typeScale.body,
  },
  list: { maxHeight: 420 },
  group: { gap: spacing[1], marginBottom: spacing[2] },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[3],
    minHeight: 48, paddingHorizontal: spacing[2],
    borderBottomWidth: StyleSheet.hairlineWidth, borderRadius: radius.control,
  },
  unitBadge: {
    minWidth: 76, height: 34, paddingHorizontal: spacing[2], gap: spacing[1],
    borderRadius: radius.control, borderWidth: 1,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
  },
});
