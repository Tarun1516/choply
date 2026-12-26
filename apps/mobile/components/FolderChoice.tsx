// The folders a recipe that is being written will be saved into. A new recipe
// has nowhere to move from, so this is only a choice of where it should be.
import React, { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Button from '@/components/Button';
import Card from '@/components/Card';
import Input from '@/components/Input';
import Tag from '@/components/Tag';
import { Meta, SectionHeader } from '@/components/ui';
import { createCollection, listCollections } from '@/lib/endpoints';
import { errorMessage } from '@/lib/useEndpoint';
import { spacing } from '@/lib/theme/tokens';
import { t } from '@/lib/i18n';

export default function FolderChoice({ selected, onChange }: {
  selected: string[];
  onChange: (ids: string[]) => void;
}) {
  const [folders, setFolders] = useState<Array<{ id: string; name: string }>>([]);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    listCollections().then((r) => setFolders(r.data), (e) => setError(errorMessage(e)));
  }, []);

  const create = async () => {
    if (!name.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const made = await createCollection(name.trim());
      setFolders((prev) => [made, ...prev]);
      onChange([...selected, made.id]);
      setName('');
    } catch (e) { setError(errorMessage(e)); }
    finally { setBusy(false); }
  };

  return (
    <Card>
      <SectionHeader title={t('library.saveToFolders')} />
      <View style={styles.stack}>
        {folders.length ? (
          <View style={styles.chips}>
            {folders.map((f) => {
              const on = selected.includes(f.id);
              return (
                <Tag
                  key={f.id}
                  label={f.name}
                  icon="folder"
                  selected={on}
                  onPress={() => onChange(on ? selected.filter((id) => id !== f.id) : [...selected, f.id])}
                />
              );
            })}
          </View>
        ) : null}
        <Input
          value={name}
          onChangeText={setName}
          placeholder={t('library.newFolderPlaceholder')}
          accessibilityLabel={t('library.newFolderPlaceholder')}
          maxLength={80}
          onSubmitEditing={() => void create()}
        />
        {name.trim() ? (
          <Button label={t('library.createFolder')} variant="outline" loading={busy} disabled={busy} onPress={() => void create()} />
        ) : null}
        {error ? <Meta>{error}</Meta> : null}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  stack: { gap: spacing[2] },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2] },
});
