import { Tabs } from 'expo-router';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { t } from '@/lib/i18n';

export default function TabsLayout() {
  const theme = useTheme();
  return (
    <Tabs
      screenOptions={{
        tabBarActiveTintColor: theme.primary,
        tabBarInactiveTintColor: theme.textSecondary,
        tabBarStyle: { backgroundColor: theme.surface, borderTopColor: theme.border },
        headerShown: false,
      }}
    >
      <Tabs.Screen name="home" options={{ title: t('tabs.home') }} />
      <Tabs.Screen name="library" options={{ title: t('tabs.library') }} />
      <Tabs.Screen name="ai" options={{ title: t('tabs.ai') }} />
      <Tabs.Screen name="agents" options={{ title: t('tabs.agents') }} />
      <Tabs.Screen name="shopping" options={{ title: t('tabs.shopping') }} />
      <Tabs.Screen name="community" options={{ title: t('tabs.community') }} />
    </Tabs>
  );
}
