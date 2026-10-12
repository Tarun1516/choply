// TagInput: chip-style input that allows the user to add and remove tags. New
// tags are entered as comma- or space-separated strings.
import { useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { useTheme } from '@/lib/theme/ThemeProvider';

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
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        {value.map((tag) => (
          <View
            key={tag}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 4,
              paddingHorizontal: 10,
              paddingVertical: 5,
              borderRadius: 999,
              backgroundColor: theme.primarySoft,
              borderWidth: 1,
              borderColor: theme.primary,
            }}
          >
            <Text style={{ color: theme.primaryText, fontSize: 12, fontWeight: '600' }}>{tag}</Text>
            <Pressable
              onPress={() => remove(tag)}
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel={`Remove tag ${tag}`}
            >
              <Text style={{ color: theme.primaryText, fontWeight: '700' }}>×</Text>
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
        style={{
          borderWidth: 1,
          borderColor: theme.border,
          borderRadius: 12,
          paddingHorizontal: 14,
          paddingVertical: 10,
          backgroundColor: theme.surfaceMuted,
          color: theme.text,
          fontSize: 14,
        }}
        accessibilityLabel="New tag"
      />
      {suggestions.length > 0 && draft ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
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
                  paddingHorizontal: 10,
                  paddingVertical: 5,
                  borderRadius: 999,
                  backgroundColor: theme.surfaceMuted,
                  borderWidth: 1,
                  borderColor: theme.border,
                }}
              >
                <Text style={{ color: theme.text, fontSize: 12 }}>+ {s}</Text>
              </Pressable>
            ))}
        </View>
      ) : null}
    </View>
  );
}
