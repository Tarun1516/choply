// TagInput: chip-style input that allows the user to add and remove tags. New
// tags are entered as comma- or space-separated strings.
import { useState } from 'react';
import { Pressable, TextInput, View } from 'react-native';
import { typeScale, fontFamily } from '@/lib/theme/type';
import { useTheme } from '@/lib/theme/ThemeProvider';
import AppText from '@/components/AppText';

export interface TagInputProps {
  value: string[];
  onChange: (next: string[]) => void;
  placeholder?: string;
  /** Suggested completions surfaced as the user types. */
  suggestions?: string[];
  maxTags?: number;
  /** Lowercases and trims before adding. */
  normalize?: boolean;
}

export default function TagInput({
  value,
  onChange,
  placeholder = 'Add a tag…',
  suggestions = [],
  maxTags = 20,
  normalize = true,
}: TagInputProps) {
  const theme = useTheme();
  const [draft, setDraft] = useState('');

  const commit = (raw: string) => {
    const parts = raw
      .split(/[,\s]+/)
      .map((p) => (normalize ? p.trim().toLowerCase() : p.trim()))
      .filter(Boolean);
    if (parts.length === 0) return;
    const merged = Array.from(new Set([...value, ...parts])).slice(0, maxTags);
    onChange(merged);
    setDraft('');
  };

  const remove = (tag: string) => onChange(value.filter((t) => t !== tag));

  return (
    <View style={{ gap: 8 }} accessibilityLabel="Tags">
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {value.map((tag) => (
          <View
            key={tag}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 4,
              paddingHorizontal: 12,
              paddingVertical: 4,
              borderRadius: 0,
              backgroundColor: theme.primarySoft,
              borderWidth: 1,
              borderColor: theme.primary,
            }}
          >
            <AppText style={{ color: theme.primaryText, ...typeScale.captionStrong,}}>{tag}</AppText>
            <Pressable
              onPress={() => remove(tag)}
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel={`Remove tag ${tag}`}
            >
              <AppText style={{ color: theme.primaryText, fontWeight: '600' }}>×</AppText>
            </Pressable>
          </View>
        ))}
      </View>
      <TextInput
        value={draft}
        onChangeText={setDraft}
        onSubmitEditing={() => commit(draft)}
        onBlur={() => commit(draft)}
        placeholder={placeholder}
        placeholderTextColor={theme.textSecondary}
        autoCapitalize="none"
        style={[{ fontFamily: fontFamily.system }, {
          borderWidth: 1,
          borderColor: theme.border,
          borderRadius: 0,
          paddingHorizontal: 16,
          paddingVertical: 12,
          backgroundColor: theme.surfaceMuted,
          color: theme.text,
          ...typeScale.body,}]}
        accessibilityLabel="New tag"
      />
      {suggestions.length > 0 && draft ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {suggestions
            .filter((s) => !value.includes(normalize ? s.toLowerCase() : s))
            .filter((s) => s.toLowerCase().includes(draft.toLowerCase()))
            .slice(0, 5)
            .map((s) => (
              <Pressable
                key={s}
                onPress={() => commit(s)}
                accessibilityRole="button"
                accessibilityLabel={`Add suggested tag ${s}`}
                style={{
                  paddingHorizontal: 12,
                  paddingVertical: 4,
                  borderRadius: 0,
                  backgroundColor: theme.surfaceMuted,
                  borderWidth: 1,
                  borderColor: theme.border,
                }}
              >
                <AppText style={{ color: theme.text, ...typeScale.caption }}>+ {s}</AppText>
              </Pressable>
            ))}
        </View>
      ) : null}
    </View>
  );
}
