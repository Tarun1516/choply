// Security model (Phase 8) — what Choply can and cannot see, in the product.
//
// This is the in-product counterpart of docs/10-Security-RBAC-E2E.md §2.9: the
// honest version, including what is NOT protected. A security page that only
// lists wins teaches cooks to over-trust the product, so the limits get the
// same weight as the guarantees.
//
// Presentation: three ruled plates in order of the question a cook actually
// asks: what is protected, what is not, and what I can do about it. Every row
// is a fact with an icon, never a colour-coded claim.
import { useCallback, useEffect, useState } from 'react';
import { View, StyleSheet, Alert } from 'react-native';
import { router } from 'expo-router';
import { t } from '@/lib/i18n';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import AppText from '@/components/AppText';
import Card from '@/components/Card';
import Icon, { type IconName } from '@/components/Icon';
import { Meta, Screen, SectionHeader } from '@/components/ui';
import MotionPressable from '@/lib/motion/MotionPressable';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import Reveal from '@/lib/motion/Reveal';

interface Fact { icon: IconName; title: string; detail: string }

const PROTECTED: Fact[] = [
  { icon: 'lock', title: 'Messages and lessons', detail: 'Encrypted on your device. The server stores ciphertext it cannot open.' },
  { icon: 'lock', title: 'Channel keys', detail: 'One key per conversation, sealed to each member device. The server never holds an unsealed key.' },
  { icon: 'image', title: 'Photos, videos and files', detail: 'Encrypted before upload; the stored and downloaded bytes are ciphertext.' },
];

const NOT_PROTECTED: Fact[] = [
  { icon: 'info', title: 'Who, when and how often', detail: 'The server sees metadata: members, timestamps, message sizes.' },
  { icon: 'link', title: 'Links you preview', detail: 'A preview sends only the URL you pasted to the server, never the message.' },
  { icon: 'mic', title: 'Calls', detail: 'Live audio and video are carried by the call provider (LiveKit) while you are in a room.' },
  { icon: 'search', title: 'Search', detail: 'Runs on this device over messages it has decrypted. Your query is never sent.' },
];

const YOU_CAN: Fact[] = [
  { icon: 'shield-check', title: 'Check your devices', detail: 'Each device has its own keys. Revoking one removes its sealed keys.' },
  { icon: 'triangle-alert', title: 'A removed member keeps their old key', detail: 'Until the remaining members rotate it. Rotating mints a new key; old messages stay readable to them.' },
  { icon: 'users', title: 'A compromised device exposes its messages', detail: 'Its keys are on it. There is no recovery from a stolen unlocked phone but revocation.' },
];

function FactList({ facts }: { facts: Fact[] }) {
  const theme = useTheme();
  return (
    <Card padded={false}>
      {facts.map((f, i) => (
        <View key={f.title} style={[styles.row, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border }]}>
          <Icon name={f.icon} size={20} color={theme.textSecondary} />
          <View style={styles.copy}>
            <AppText style={[typeScale.body, { color: theme.text }]}>{f.title}</AppText>
            <Meta>{f.detail}</Meta>
          </View>
        </View>
      ))}
    </Card>
  );
}

export default function SecurityScreen() {
  const theme = useTheme();
  // The cook's own registered devices: the one place a lost phone can be
  // cut off. Revoking drops its public keys and sealed conversation keys.
  const [devices, setDevices] = useState<Array<{ deviceId: string; createdAt: string; current: boolean }>>([]);
  const loadDevices = useCallback(async () => {
    const { listMyDevices } = await import('@/lib/e2eSession');
    setDevices(await listMyDevices().catch(() => []));
  }, []);
  useEffect(() => { void loadDevices(); }, [loadDevices]);
  const revoke = useCallback((device: { deviceId: string; current: boolean }) => {
    if (device.current) {
      Alert.alert('Security', 'This device cannot revoke itself. Do it from another device or sign out.');
      return;
    }
    Alert.alert('Revoke device', `Device ${device.deviceId.slice(0, 8)} will lose access to new messages.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Revoke',
        style: 'destructive',
        onPress: async () => {
          const { revokeMyDevice } = await import('@/lib/e2eSession');
          await revokeMyDevice(device.deviceId).catch(() => undefined);
          await loadDevices();
        },
      },
    ]);
  }, [loadDevices]);
  return (
    <Screen topInset={false}>
      <ChoplyTopBar />
      <Reveal>
        <View style={styles.header}>
          <AppText variant="display">Security</AppText>
          <Meta>What Choply can see, and what it cannot</Meta>
        </View>
      </Reveal>
      <Reveal index={1}>
        <View style={styles.section}>
          <SectionHeader title="Protected" />
          <FactList facts={PROTECTED} />
        </View>
      </Reveal>
      <Reveal index={2}>
        <View style={styles.section}>
          <SectionHeader title="Not protected" />
          <FactList facts={NOT_PROTECTED} />
        </View>
      </Reveal>
      <Reveal index={3}>
        <View style={styles.section}>
          <SectionHeader title="What you should know" />
          <FactList facts={YOU_CAN} />
        </View>
      </Reveal>
      <Reveal index={4}>
        <View style={styles.section}>
          <SectionHeader title="Your devices" />
          <Card padded={false}>
            {devices.length === 0 ? (
              <View style={styles.row}><Meta>No devices registered yet.</Meta></View>
            ) : devices.map((d, i) => (
              <View key={d.deviceId} style={[styles.row, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border }]}>
                <Icon name="layout-grid" size={20} color={theme.textSecondary} />
                <View style={styles.copy}>
                  <AppText style={[typeScale.body, { color: theme.text }]} numberOfLines={1}>
                    {d.deviceId.slice(0, 12)}…{d.current ? ' · this device' : ''}
                  </AppText>
                  <Meta>{new Date(d.createdAt).toLocaleDateString()}</Meta>
                </View>
                <MotionPressable
                  onPress={() => revoke(d)}
                  accessibilityRole="button"
                  accessibilityLabel={`Revoke device ${d.deviceId.slice(0, 8)}`}
                  style={[styles.revoke, { borderColor: theme.border }]}
                >
                  <AppText style={[typeScale.captionStrong, { color: theme.text }]}>Revoke</AppText>
                </MotionPressable>
              </View>
            ))}
          </Card>
        </View>
      </Reveal>
      <Reveal index={5}>
        <MotionPressable
          onPress={() => router.push('/settings/privacy')}
          accessibilityRole="button"
          accessibilityLabel="Privacy controls"
          style={[styles.link, { borderColor: theme.border }]}
        >
          <AppText style={[typeScale.body, { color: theme.text }]}>Privacy controls</AppText>
          <Icon name="chevron-right" size={18} color={theme.textSecondary} />
        </MotionPressable>
      </Reveal>
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { gap: spacing[1] },
  section: { gap: spacing[3] },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing[3], paddingHorizontal: spacing[4], paddingVertical: spacing[3] },
  copy: { flex: 1, gap: 2 },
  revoke: { borderWidth: 1, paddingHorizontal: spacing[3], minHeight: 44, justifyContent: 'center' },
  link: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderWidth: 1, minHeight: 52, paddingHorizontal: spacing[4] },
});
