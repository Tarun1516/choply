export type AppEntryRoute = '/language' | '/(auth)/welcome' | '/(tabs)/home';

/**
 * Single source of truth for the app entry order:
 * language selection → authentication → main app.
 */
export function getStartupDestination({
  isSignedIn,
  hasChosenLanguage,
}: {
  isSignedIn: boolean;
  hasChosenLanguage: boolean;
}): AppEntryRoute {
  if (!hasChosenLanguage) return '/language';
  if (!isSignedIn) return '/(auth)/welcome';
  return '/(tabs)/home';
}
