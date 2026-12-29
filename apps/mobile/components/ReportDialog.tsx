// ReportDialog: bottom sheet for reporting a post, comment, or recipe. The
// caller handles the actual submission to the moderation API.
//
// FR-12.4. This component existed but was imported by nothing, and its reason
// vocabulary ('Spam' | 'Harassment' | 'Hate speech' | …) did not match the API
// contract `reportSchema` ('spam' | 'nsfw' | 'harassment' | 'ip' | 'other') — so
// even once wired it would have 400'd on every submit. The labels below are
// the human copy; `value` is the wire value the API expects.
import { useState } from 'react';
import { Modal, Pressable, TextInput, View } from 'react-native';
import { typeScale, fontFamily } from '@/lib/theme/type';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { t } from '@/lib/i18n';
import Button from './Button';
import SheetClose from './SheetClose';
import AppText from '@/components/AppText';

/** Wire values must stay in lockstep with `reportSchema` in @uneats/shared. */
const REASONS = [
  { value: 'spam', labelKey: 'community.reasonSpam' },
  { value: 'nsfw', labelKey: 'community.reasonNsfw' },
  { value: 'harassment', labelKey: 'community.reasonHarassment' },
  { value: 'ip', labelKey: 'community.reasonIp' },
  { value: 'other', labelKey: 'community.reasonOther' },
] as const;

export type ReportReason = (typeof REASONS)[number]['value'];

export interface ReportDialogProps {
  visible: boolean;
  targetLabel?: string;
  onClose: () => void;
  onSubmit: (reason: ReportReason, details: string) => void;
}

export default function ReportDialog({
  visible,
  targetLabel,
  onClose,
  onSubmit,
}: ReportDialogProps) {
  const theme = useTheme();
  const [reason, setReason] = useState<ReportReason>('spam');
  const [details, setDetails] = useState('');

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <Pressable
        style={{ flex: 1, backgroundColor: theme.overlay, justifyContent: 'flex-end' }}
        onPress={onClose}
        accessibilityLabel={t('common.close')}
      >
        <Pressable
          onPress={(e) => e.stopPropagation()}
          style={{
            backgroundColor: theme.bg,
            borderTopLeftRadius: 0,
            borderTopRightRadius: 0,
            padding: 20,
            gap: 16,
          }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <AppText style={{ color: theme.text, ...typeScale.subtitle, flex: 1 }}>
              {targetLabel ? `${t('community.report')}, ${targetLabel}` : t('community.report')}
            </AppText>
            <SheetClose onClose={onClose} />
          </View>
          <AppText style={{ color: theme.textSecondary, ...typeScale.body }}>{t('community.reportReason')}</AppText>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {REASONS.map((r) => {
              const selected = r.value === reason;
              return (
                <Pressable
                  key={r.value}
                  onPress={() => setReason(r.value)}
                  accessibilityRole="radio"
                  accessibilityState={{ selected }}
                  accessibilityLabel={t(r.labelKey)}
                  style={{
                    paddingHorizontal: 12,
                    paddingVertical: 8,
                    borderRadius: 0,
                    borderWidth: 1,
                    borderColor: selected ? theme.primary : theme.border,
                    backgroundColor: selected ? theme.primarySoft : theme.surface,
                  }}
                >
                  <AppText
                    style={{
                      color: selected ? theme.primaryText : theme.text,
                      ...typeScale.captionStrong,
                    }}
                  >
                    {t(r.labelKey)}
                  </AppText>
                </Pressable>
              );
            })}
          </View>
          <TextInput
            value={details}
            onChangeText={setDetails}
            placeholder={t('community.reportDetailsPlaceholder')}
            placeholderTextColor={theme.textSecondary}
            multiline
            style={[{ fontFamily: fontFamily.system }, {
              borderWidth: 1,
              borderColor: theme.border,
              borderRadius: 0,
              padding: 12,
              backgroundColor: theme.surfaceMuted,
              color: theme.text,
              minHeight: 80,
              textAlignVertical: 'top',
            }]}
            accessibilityLabel={t('community.report')}
          />
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Button label={t('common.cancel')} onPress={onClose} variant="quiet" style={{ flex: 1 }} />
            <Button
              label={t('community.report')}
              onPress={() => onSubmit(reason, details)}
              variant="danger"
              style={{ flex: 1 }}
            />
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}
