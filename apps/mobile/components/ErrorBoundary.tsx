// ErrorBoundary: catches render-time errors anywhere in the tree and renders
// a fallback instead of crashing the app. Uses componentDidCatch for legacy
// class-component support; the modern React API is not yet available on RN.
import { Component, type ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { t } from '@/lib/i18n';

interface Props {
  children: ReactNode;
  /** Optional override rendered when an error is caught. Receives the error and a reset. */
  fallback?: (err: Error, reset: () => void) => ReactNode;
}

interface State {
  err: Error | null;
}

export default class ErrorBoundary extends Component<Props, State> {
  state: State = { err: null };

  static getDerivedStateFromError(err: Error): State {
    return { err };
  }

  componentDidCatch(err: Error) {
    // Hook for telemetry; intentionally a no-op here — wire to your crash
    // reporter in production.
    if (__DEV__) console.warn('[ErrorBoundary]', err);
  }

  reset = () => this.setState({ err: null });

  render() {
    const { err } = this.state;
    if (err) {
      if (this.props.fallback) return this.props.fallback(err, this.reset);
      return <DefaultFallback err={err} onReset={this.reset} />;
    }
    return this.props.children;
  }
}

function DefaultFallback({ err, onReset }: { err: Error; onReset: () => void }) {
  const theme = useTheme();
  return (
    <View
      style={{
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        padding: 32,
        gap: 12,
        backgroundColor: theme.bg,
      }}
      accessibilityRole="alert"
    >
      <Text style={{ fontSize: 40 }}>💥</Text>
      <Text style={{ color: theme.text, fontSize: 18, fontWeight: '700', textAlign: 'center' }}>
        {t('common.error')}
      </Text>
      <Text
        style={{ color: theme.textSecondary, fontSize: 13, textAlign: 'center' }}
        numberOfLines={3}
      >
        {err.message}
      </Text>
      <Pressable
        onPress={onReset}
        accessibilityRole="button"
        style={{ marginTop: 8, backgroundColor: theme.primary, paddingHorizontal: 18, paddingVertical: 12, borderRadius: 12 }}
      >
        <Text style={{ color: theme.onPrimary, fontWeight: '700' }}>{t('errors.tryAgain')}</Text>
      </Pressable>
    </View>
  );
}
