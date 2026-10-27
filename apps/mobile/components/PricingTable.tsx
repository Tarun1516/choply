// PricingTable: a compact tabular view of plan tiers. Used in pricing pages
// and the admin panel. Highlight one column with `highlight` (e.g. AI Pro+).
import { View } from 'react-native';
import { typeScale } from '@choply/config';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { t } from '@/lib/i18n';
import Button from './Button';
import AppText from '@/components/AppText';

export interface PricingRow {
  label: string;
  /** Per-tier values: tier -> display string ("Unlimited", "100/mo", "—"). */
  values: Record<string, string>;
}

export interface PricingTableProps {
  tiers: { id: string; label: string; priceLabel: string }[];
  rows: PricingRow[];
  highlight?: string;
  ctaLabel?: string;
  onSelect?: (tierId: string) => void;
}

export default function PricingTable({
  tiers,
  rows,
  highlight,
  ctaLabel,
  onSelect,
}: PricingTableProps) {
  const theme = useTheme();
  const cta = ctaLabel ?? t('common.confirm');
  return (
    <View
      style={{
        borderRadius: 16,
        borderWidth: 1,
        borderColor: theme.border,
        overflow: 'hidden',
        backgroundColor: theme.surface,
      }}
    >
      <View style={{ flexDirection: 'row', backgroundColor: theme.surfaceMuted }}>
        <View style={{ flex: 1.2, padding: 12 }}>
          <AppText style={{ color: theme.textSecondary, ...typeScale.overline,}}>{t('paywall.features')}</AppText>
        </View>
        {tiers.map((t) => {
          const isHi = t.id === highlight;
          return (
            <View
              key={t.id}
              style={{
                flex: 1,
                padding: 12,
                alignItems: 'center',
                backgroundColor: isHi ? theme.primarySoft : 'transparent',
              }}
            >
              <AppText
                style={{
                  color: isHi ? theme.primaryText : theme.text,
                  ...typeScale.captionStrong,
                }}
              >
                {t.label}
              </AppText>
              <AppText
                style={{
                  color: isHi ? theme.primaryText : theme.textSecondary,
                  ...typeScale.caption,}}
              >
                {t.priceLabel}
              </AppText>
            </View>
          );
        })}
      </View>
      {rows.map((row, _idx) => (
        <View
          key={row.label}
          style={{
            flexDirection: 'row',
            borderTopWidth: 1,
            borderTopColor: theme.border,
          }}
        >
          <View style={{ flex: 1.2, padding: 12 }}>
            <AppText style={{ color: theme.text, ...typeScale.caption }}>{row.label}</AppText>
          </View>
          {tiers.map((t) => {
            const isHi = t.id === highlight;
            return (
              <View
                key={t.id}
                style={{
                  flex: 1,
                  padding: 12,
                  alignItems: 'center',
                  backgroundColor: isHi ? theme.primarySoft : 'transparent',
                }}
              >
                <AppText style={{ color: theme.text, ...typeScale.captionStrong,}}>
                  {row.values[t.id] ?? '—'}
                </AppText>
              </View>
            );
          })}
        </View>
      ))}
      {onSelect ? (
        <View style={{ flexDirection: 'row', borderTopWidth: 1, borderTopColor: theme.border }}>
          <View style={{ flex: 1.2 }} />
          {tiers.map((t) => {
            const isHi = t.id === highlight;
            return (
              <View
                key={t.id}
                style={{
                  flex: 1,
                  padding: 8,
                  alignItems: 'center',
                  backgroundColor: isHi ? theme.primarySoft : 'transparent',
                }}
              >
                <Button
                  label={cta}
                  onPress={() => onSelect(t.id)}
                  size="sm"
                  variant={isHi ? 'primary' : 'secondary'}
                />
              </View>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}
