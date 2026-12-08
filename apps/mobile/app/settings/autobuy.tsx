// Auto-buy settings (FR-4.2). Server: GET/PATCH /me/autobuy.
// v1 always requires confirmation; the screen explains that instead of
// offering a toggle that the server would ignore.
//
// Presentation: the safety rule gets its own plate (icon + sentence, no alarm
// colour — there is no alarm colour any more), the switch and the cap sit on a
// second plate as two labelled rows, and the cap's Save is the screen's single
// filled plate.
import { useEffect, useState } from 'react';
import { View, StyleSheet, Alert } from 'react-native';
import { translateLiteral } from '@/lib/i18n';
import { Screen, Meta } from '@/components/ui';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import AppText from '@/components/AppText';
import Card from '@/components/Card';
import Icon from '@/components/Icon';
import Input from '@/components/Input';
import Button from '@/components/Button';
import { LoadError, LoadingLine } from '@/components/LoadError';
import Toggle from '@/components/Toggle';
import { getAutobuySettings, updateAutobuySettings, type AutobuySettings } from '@/lib/endpoints';
import { errorMessage } from '@/lib/useEndpoint';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import Reveal from '@/lib/motion/Reveal';

export default function AutobuySettingsScreen() {
  const theme = useTheme();
  const [settings, setSettings] = useState<AutobuySettings | null>(null);
  const [cap, setCap] = useState('2000');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const s = await getAutobuySettings();
        if (cancelled) return;
        setSettings(s);
        setCap(String(s.perTransactionCapInr));
      } catch (e) {
        if (!cancelled) setError(errorMessage(e));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const save = async (next: Partial<AutobuySettings>) => {
    setSaving(true);
    setError(null);
    try {
      await updateAutobuySettings({
        enabled: next.enabled ?? settings?.enabled ?? false,
        perTransactionCapInr: Number(cap),
      });
      setSettings((prev) => (prev ? { ...prev, ...next } : prev));
      Alert.alert(translateLiteral('Auto-buy updated'), translateLiteral('Your caps apply to every confirmed order.'));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <Screen topInset={false}><ChoplyTopBar /><LoadingLine /></Screen>;

  return (
    <Screen topInset={false}>
      <ChoplyTopBar />

      <Reveal>
        <AppText variant="display">Auto-buy</AppText>
      </Reveal>

      <Reveal index={1}>
        <Card level={1}>
          <View style={styles.notice}>
            <Icon name="lock" size={20} color={theme.text} />
            <Meta>Choply can prepare and place grocery orders, but every order is confirmed by you before payment. This is a v1 safety rule, not a setting.</Meta>
          </View>
        </Card>
      </Reveal>

      {error ? <LoadError message={error} onRetry={() => setError(null)} /> : null}

      <Reveal index={2}>
        <Card padded={false}>
          <View style={styles.row}>
            <View style={styles.rowCopy}>
              <AppText style={[typeScale.body, { color: theme.text }]}>Enable auto-buy</AppText>
              <Meta>Requires AI Pro+ or Team. Orders still need confirmation.</Meta>
            </View>
            <Toggle
              value={settings?.enabled ?? false}
              onValueChange={(enabled) => void save({ enabled })}
              disabled={saving}
              accessibilityLabel="Enable auto-buy"
            />
          </View>
        </Card>
      </Reveal>

      <Reveal index={3}>
        <Card level={1} style={styles.form}>
          <Input
            placeholder="Per-transaction cap (₹)"
            value={cap}
            onChangeText={setCap}
            keyboardType="numeric"
            accessibilityLabel="Per-transaction cap in rupees"
          />
          <Meta>Hard limit ₹15,000 per transaction (UPI Autopay). Default ₹2,000.</Meta>
          <Button label={saving ? 'Saving…' : 'Save cap'} loading={saving} onPress={() => void save({})} style={styles.action} />
          <Meta>Linked payment methods: {settings?.defaultPaymentMethodId ? 'linked' : 'none on this account'}{settings?.upiMandateId ? ' · UPI mandate active' : ''}.</Meta>
        </Card>
      </Reveal>
    </Screen>
  );
}

const styles = StyleSheet.create({
  notice: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing[3] },
  row: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    gap: spacing[3], padding: spacing[4], minHeight: 64,
  },
  rowCopy: { flex: 1, gap: 2 },
  form: { gap: spacing[3] },
  action: { alignSelf: 'stretch', borderRadius: radius.control },
});
