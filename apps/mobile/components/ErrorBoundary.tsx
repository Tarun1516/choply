// ErrorBoundary: catches render-time errors anywhere in the tree and renders
// a fallback instead of crashing the app. Uses componentDidCatch for legacy
// class-component support; the modern React API is not yet available on RN.
import { Component, type ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import { typeScale } from '@/lib/theme/type';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { t } from '@/lib/i18n';
import { captureException } from '@/lib/sentry';
import Icon from '@/components/Icon';
import AppText from '@/components/AppText';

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
    // Crash reporting: captureException is a no-op until initSentry() has a
    // DSN, so dev builds keep the console line and production builds get the
    // stack trace with the request-id tag attached.
    captureException(err);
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
      <Icon name="alert-triangle" size={40} color={theme.error} />
      <AppText style={{ color: theme.text, ...typeScale.subtitle, textAlign: 'center' }}>
        {t('common.error')}
      </AppText>
      <AppText
        style={{ color: theme.textSecondary, ...typeScale.body,textAlign: 'center' }}
        numberOfLines={3}
      >
        {err.message}
      </AppText>
      <Pressable
        onPress={onReset}
        accessibilityRole="button"
        style={{ marginTop: 8, backgroundColor: theme.primary, paddingHorizontal: 16, paddingVertical: 12, borderRadius: 10 }}
      >
        <AppText style={{ color: theme.onPrimary, fontWeight: '600' }}>{t('errors.tryAgain')}</AppText>
      </Pressable>
    </View>
  );
}
