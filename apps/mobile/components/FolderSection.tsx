// The library's folders, listed in the page itself: make one, open one, delete
// one. Tapping the open folder again goes back to every recipe.
import React, { useState } from 'react';
import { Alert, Pressable, StyleSheet, View } from 'react-native';
import AppText from '@/components/AppText';
import Button from '@/components/Button';
import Icon from '@/components/Icon';
import Input from '@/components/Input';
import { Meta, SectionHeader } from '@/components/ui';
import MotionPressable from '@/lib/motion/MotionPressable';
import { haptics } from '@/lib/haptics';
import { createCollection, deleteCollection, type CollectionSummary } from '@/lib/endpoints';
import { errorMessage } from '@/lib/useEndpoint';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { t } from '@/lib/i18n';

export default function FolderSection({ folders, activeId, onSelect, onChanged }: {
  folders: CollectionSummary[];
  activeId: string | undefined;
  onSelect: (id: string | undefined) => void;
  /** A folder was made or removed: fetch the list again. */
  onChanged: () => void;
}) {
  const theme = useTheme();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);

  const close = () => { setCreating(false); setName(''); };

  const create = async () => {
    const trimmed = name.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    try {
      await createCollection(trimmed);
      haptics.success();
      close();
      onChanged();
    } catch (e) {
      Alert.alert(t('library.couldNotCreateFolder'), errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const remove = (folder: CollectionSummary) => {
    Alert.alert(t('library.deleteFolderTitle'), t('library.deleteFolderBody', { name: folder.name }), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('common.delete'),
        style: 'destructive',
        onPress: async () => {
          try {
            await deleteCollection(folder.id);
            if (activeId === folder.id) onSelect(undefined);
            onChanged();
          } catch (e) {
            Alert.alert(t('library.bulkFailed'), errorMessage(e));
          }
        },
      },
    ]);
  };

  return (
    <View style={styles.section}>
      <SectionHeader title={t('library.folders')} />
      <View style={[styles.list, { backgroundColor: theme.surface, borderColor: theme.border }]}>
        {folders.length === 0 && !creating ? <View style={styles.empty}><Meta>{t('library.noFolders')}</Meta></View> : null}
        {folders.map((folder, i) => {
          const on = folder.id === activeId;
          return (
            <View
              key={folder.id}
              style={[
                styles.row,
                i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border },
                on && { backgroundColor: theme.surfaceMuted },
              ]}
            >
              <MotionPressable
                onPress={() => { haptics.selection(); onSelect(on ? undefined : folder.id); }}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                accessibilityLabel={`${folder.name}, ${folder.recipeCount}`}
                style={styles.open}
              >
                <Icon name="folder" size={20} color={on ? theme.primary : theme.textSecondary} />
                <AppText variant="body" numberOfLines={1} style={styles.name}>{folder.name}</AppText>
                <Meta tabular>{folder.recipeCount}</Meta>
                {on ? <Icon name="check" size={14} color={theme.primary} /> : null}
              </MotionPressable>
              <Pressable
                onPress={() => remove(folder)}
                accessibilityRole="button"
                accessibilityLabel={`${t('common.delete')} ${folder.name}`}
                style={styles.delete}
              >
                <Icon name="trash" size={18} color={theme.textSecondary} />
              </Pressable>
            </View>
          );
        })}

        <View style={[styles.footer, (folders.length > 0 || !creating) && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border }]}>
          {creating ? (
            <View style={styles.form}>
              <Input
                value={name}
                onChangeText={setName}
                placeholder={t('library.newFolderPlaceholder')}
                accessibilityLabel={t('library.newFolderPlaceholder')}
                maxLength={80}
                autoFocus
                onSubmitEditing={() => void create()}
              />
              <View style={styles.actions}>
                <Button label={t('common.cancel')} variant="outline" small onPress={close} disabled={busy} />
                <Button label={t('common.save')} small loading={busy} onPress={() => void create()} disabled={busy || !name.trim()} />
              </View>
            </View>
          ) : (
            <MotionPressable
              onPress={() => { haptics.selection(); setCreating(true); }}
              accessibilityRole="button"
              accessibilityLabel={t('library.createFolder')}
              style={styles.create}
            >
              <Icon name="folder-plus" size={20} color={theme.primary} />
              <AppText variant="captionStrong" style={{ color: theme.primaryText }}>{t('library.createFolder')}</AppText>
            </MotionPressable>
          )}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: spacing[2] },
  list: { borderWidth: 1, borderRadius: radius.card, overflow: 'hidden' },
  empty: { paddingHorizontal: spacing[4], paddingVertical: spacing[3] },
  row: { flexDirection: 'row', alignItems: 'center' },
  open: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing[3], minHeight: 52, paddingLeft: spacing[4] },
  name: { flex: 1 },
  delete: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  footer: { paddingHorizontal: spacing[4] },
  form: { gap: spacing[2], paddingVertical: spacing[3] },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', gap: spacing[2] },
  create: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing[2], minHeight: 52 },
});
