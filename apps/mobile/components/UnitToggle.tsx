// UnitToggle: simple two-option segmented control for metric/imperial. Wired
// through SegmentedControl for visual parity with other toggles.
import { t } from '@/lib/i18n';
import SegmentedControl from './SegmentedControl';

export type UnitSystem = 'metric' | 'imperial';

export interface UnitToggleProps {
  value: UnitSystem;
  onChange: (next: UnitSystem) => void;
}

export default function UnitToggle({ value, onChange }: UnitToggleProps) {
  const options = [
    { value: 'metric' as const, label: t('onboarding.metric') },
    { value: 'imperial' as const, label: `${t('settings.imperial')} (oz, cup)` },
  ];
  return (
    <SegmentedControl
      options={options}
      value={value}
      onChange={onChange}
      accessibilityLabel={t('onboarding.unitsLabel')}
    />
  );
}
