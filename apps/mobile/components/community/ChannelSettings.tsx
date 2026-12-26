// The owner's and admins' switches for one channel. Each saves as it is flipped.
import { useCallback, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import AppText from '@/components/AppText';
import Icon from '@/components/Icon';
import ToggleRow, { useAutoSave } from '@/components/community/ToggleRow';
import { updateChannelSettings, type ChannelDetail } from '@/lib/endpoints';
import { errorMessage } from '@/lib/useEndpoint';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import { t } from '@/lib/i18n';

export default function ChannelSettings({ detail, onSaved }: { detail: ChannelDetail; onSaved: () => void }) {
  const theme = useTheme();
  const [error, setError] = useState<string | null>(null);

  const save = useCallback(async (patch: Partial<{ membersCanAdd: boolean; membersCanRemove: boolean; canPost: boolean; joinApproval: boolean }>) => {
    setError(null);
    const { canPost, ...rest } = patch;
    await updateChannelSettings(detail.id, {
      ...rest,
      // "Anyone can message" is stored as its positive form and its legacy twin.
      ...(canPost === undefined ? {} : { membersCanPost: canPost, readOnlyMembers: !canPost }),
    });
    onSaved();
  }, [detail.id, onSaved]);
  const fail = useCallback((e: unknown) => setError(errorMessage(e)), []);

  const [values, change] = useAutoSave(
    {
      membersCanAdd: detail.membersCanAdd,
      membersCanRemove: detail.membersCanRemove,
      canPost: detail.membersCanPost && !detail.readOnlyMembers,
      joinApproval: Boolean(detail.joinApproval),
    },
    save,
    fail,
  );
  if (!values) return null;

  return (
    <View style={styles.body}>
      <AppText variant="titleMedium">{t('community.settingsTitle')}</AppText>
      {error ? (
        <View style={styles.error}>
          <Icon name="alert-triangle" size={14} color={theme.error} />
          <AppText style={[typeScale.caption, styles.flex, { color: theme.error }]}>{error}</AppText>
        </View>
      ) : null}
      <ToggleRow label={t('community.settingsMembersAdd')} value={values.membersCanAdd} onValueChange={(v) => change({ membersCanAdd: v })} />
      <ToggleRow label={t('community.settingsMembersRemove')} value={values.membersCanRemove} onValueChange={(v) => change({ membersCanRemove: v })} />
      <ToggleRow
        label={t('community.settingsAnyoneCanMessage')}
        description={t('community.settingsAnyoneCanMessageDesc')}
        value={values.canPost}
        onValueChange={(v) => change({ canPost: v })}
      />
      {/* A private channel already lets nobody in unasked. */}
      {detail.visibility === 'public' ? (
        <ToggleRow
          label={t('community.settingsApproveMembers')}
          description={t('community.settingsApproveMembersDesc')}
          value={values.joinApproval}
          onValueChange={(v) => change({ joinApproval: v })}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  body: { gap: spacing[2] },
  flex: { flex: 1 },
  error: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
});
