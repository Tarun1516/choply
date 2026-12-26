// File recipes into folders: copy them (they stay where they are too) or move
// them (they leave where they were). Works for one recipe or a selection, and a
// new folder can be made on the spot.
import React, { useEffect, useState } from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import AppText from '@/components/AppText';
import Button from '@/components/Button';
import BottomSheet from '@/components/community/BottomSheet';
import Icon from '@/components/Icon';
import Input from '@/components/Input';
import SegmentedControl from '@/components/SegmentedControl';
import { Meta } from '@/components/ui';
import MotionPressable from '@/lib/motion/MotionPressable';
import { bulkRecipes, createCollection, listCollections, type CollectionSummary } from '@/lib/endpoints';
import { errorMessage } from '@/lib/useEndpoint';
import { haptics } from '@/lib/haptics';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { spacing } from '@/lib/theme/tokens';
import { t } from '@/lib/i18n';

export type FolderMode = 'copy' | 'move';

export default function FolderSheet({ visible, recipeIds, initialMode = 'copy', from, onClose, onDone }: {
  visible: boolean;
  recipeIds: string[];
  initialMode?: FolderMode;
  /** The folder being browsed: a move takes the recipes out of this one only. */
  from?: { id: string; name: string };
  onClose: () => void;
  /** The recipes were filed; `message` says where, for the screen to show. */
  onDone: (message: string) => void;
}) {
  const theme = useTheme();
  const [mode, setMode] = useState<FolderMode>(initialMode);
  const [folders, setFolders] = useState<CollectionSummary[] | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // With one recipe, the list can say which folders already hold it.
  const single = recipeIds.length === 1 ? recipeIds[0] : undefined;

  useEffect(() => {
    if (!visible) return;
    setMode(initialMode);
    setName('');
    setError(null);
    setFolders(null);
    let live = true;
    listCollections(single).then(
      (r) => { if (live) setFolders(r.data); },
      (e) => { if (live) { setFolders([]); setError(errorMessage(e)); } },
    );
    return () => { live = false; };
  }, [visible, initialMode, single]);

  const file = async (folder: { id: string; name: string }) => {
    const res = await bulkRecipes(
      recipeIds,
      mode === 'move' ? 'moveToCollection' : 'addToCollection',
      folder.id,
      undefined,
      mode === 'move' ? from?.id : undefined,
    );
    // Someone else's shared recipe is skipped by the server, not filed.
    if (res.applied === 0) { setError(t('library.onlyOwnRecipes')); return; }
    haptics.success();
    onDone(t(mode === 'move' ? 'library.movedTo' : 'library.copiedTo', { name: folder.name }));
    onClose();
  };

  const run = async (work: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try { await work(); } catch (e) { setError(errorMessage(e)); }
    finally { setBusy(false); }
  };

  const createAndFile = () => run(async () => {
    const made = await createCollection(name.trim());
    setName('');
    setFolders((prev) => [{ ...made, coverUrl: null, recipeCount: 0, createdAt: new Date().toISOString() }, ...(prev ?? [])]);
    await file(made);
  });

  return (
    <BottomSheet visible={visible} onClose={onClose} title={t(mode === 'move' ? 'library.moveTo' : 'library.copyTo')}>
      <SegmentedControl
        options={[{ value: 'copy', label: t('library.copy') }, { value: 'move', label: t('library.move') }]}
        value={mode}
        onChange={setMode}
        accessibilityLabel={t('library.addToFolder')}
      />
      <Meta>
        {mode === 'copy'
          ? t('library.copyHint')
          : from ? t('library.moveHintFrom', { name: from.name }) : t('library.moveHintAll')}
      </Meta>
      {error ? (
        <AppText variant="caption" style={{ color: theme.error }} accessibilityRole="alert">{error}</AppText>
      ) : null}
      <ScrollView style={styles.list} keyboardShouldPersistTaps="handled">
        {folders === null ? <Meta>{t('common.loading')}</Meta> : null}
        {folders?.map((folder) => {
          // Copying where it already is, or moving to where you are, does nothing.
          const here = mode === 'copy' ? Boolean(folder.contains) : folder.id === from?.id;
          return (
            <MotionPressable
              key={folder.id}
              onPress={() => { if (!here) void run(() => file(folder)); }}
              disabled={busy || here}
              accessibilityRole="button"
              accessibilityState={{ disabled: busy || here }}
              accessibilityLabel={folder.name}
              style={styles.row}
            >
              <Icon name="folder" size={20} color={theme.textSecondary} />
              <AppText variant="body" numberOfLines={1} style={styles.name}>{folder.name}</AppText>
              {folder.contains ? <Icon name="check" size={18} color={theme.primary} /> : <Meta tabular>{folder.recipeCount}</Meta>}
            </MotionPressable>
          );
        })}
        {folders?.length === 0 ? <Meta>{t('library.noFolders')}</Meta> : null}
      </ScrollView>
      <Input
        value={name}
        onChangeText={setName}
        placeholder={t('library.newFolderPlaceholder')}
        accessibilityLabel={t('library.newFolderPlaceholder')}
        maxLength={80}
        onSubmitEditing={() => { if (name.trim()) void createAndFile(); }}
      />
      {name.trim() ? (
        <Button label={t('library.createFolder')} variant="action" loading={busy} disabled={busy} onPress={() => void createAndFile()} />
      ) : null}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  list: { maxHeight: 264, flexGrow: 0 },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing[3], minHeight: 52 },
  name: { flex: 1 },
});
