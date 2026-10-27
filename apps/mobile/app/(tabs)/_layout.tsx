import { useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, Modal, Pressable, StyleSheet, View } from 'react-native';
import { Tabs, router, usePathname } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { BookOpen, CalendarDays, ChefHat, House, Users } from 'lucide-react-native';
import { elevationFor, gradients, radius, spacing, typeScale } from '@choply/config';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { listRecipes, type RecipeSummary } from '@/lib/endpoints';
import { t } from '@/lib/i18n';
import { haptics } from '@/lib/haptics';
import { useReducedMotion } from '@/lib/theme/useAccessibilityPrefs';
import AppText from '@/components/AppText';

type TabRoute = '/home' | '/library' | '/calendar' | '/community';
type TabLabelKey = 'tabs.home' | 'tabs.library' | 'tabs.calendar' | 'tabs.community';
type TabConfig = { route: TabRoute; labelKey: TabLabelKey; icon: typeof House };

const HOME_TAB: TabConfig = { route: '/home', labelKey: 'tabs.home', icon: House };
const LIBRARY_TAB: TabConfig = { route: '/library', labelKey: 'tabs.library', icon: BookOpen };
const CALENDAR_TAB: TabConfig = { route: '/calendar', labelKey: 'tabs.calendar', icon: CalendarDays };
const COMMUNITY_TAB: TabConfig = { route: '/community', labelKey: 'tabs.community', icon: Users };

function TabItem({ route, label, icon: Icon }: { route: TabRoute; label: string; icon: typeof House }) {
  const theme = useTheme();
  const pathname = usePathname();
  const active = pathname === route || pathname.startsWith(`${route}/`);
  const color = active ? theme.primary : theme.textSecondary;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: active }}
      onPress={() => router.navigate(route)}
      style={{ flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center', gap: 4 }}
    >
      {/* tab-bars.md › Platform considerations: prefer filled symbols for the
          selected tab — the lucide glyphs accept fill, so the active tab reads
          like a filled SF Symbol. */}
      <Icon size={22} color={color} fill={active ? color : 'none'} strokeWidth={active ? 2 : 2} />
      <AppText numberOfLines={1} style={{ ...typeScale.overline, color }}>
        {label}
      </AppText>
    </Pressable>
  );
}

function ChoplyTabBar({ onCook }: { onCook: () => void }) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const reduceMotion = useReducedMotion();

  return (
    <View style={{ backgroundColor: theme.surface }}>
      <View
        style={{
          height: 64 + insets.bottom,
          paddingBottom: insets.bottom,
          flexDirection: 'row',
          alignItems: 'center',
          backgroundColor: theme.surface,
          borderTopWidth: 1,
          borderTopColor: theme.border,
          paddingHorizontal: spacing[2],
          shadowColor: theme.text,
          shadowOpacity: 0.1,
          shadowRadius: 16,
          shadowOffset: { width: 0, height: -4 },
          elevation: 8,
        }}
      >
        <TabItem {...HOME_TAB} label={t(HOME_TAB.labelKey)} />
        <TabItem {...LIBRARY_TAB} label={t(LIBRARY_TAB.labelKey)} />
        <View style={{ width: 72 }} />
        <TabItem {...CALENDAR_TAB} label={t(CALENDAR_TAB.labelKey)} />
        <TabItem {...COMMUNITY_TAB} label={t(COMMUNITY_TAB.labelKey)} />
      </View>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('tabs.cook')}
        onPress={() => {
          haptics.medium();
          onCook();
        }}
        onLongPress={() => router.push('/recipe/voice')}
        delayLongPress={400}
        style={({ pressed }) => ({
          position: 'absolute',
          top: -16,
          left: '50%',
          marginLeft: -28,
          width: 56,
          height: 56,
          borderRadius: radius.chip,
          ...elevationFor(theme.mode).fab,
          ...(pressed && !reduceMotion ? { transform: [{ scale: 0.92 }] } : null),
        })}
      >
        <LinearGradient
          colors={gradients.primary}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={{ flex: 1, borderRadius: radius.chip, alignItems: 'center', justifyContent: 'center' }}
        >
          <ChefHat size={26} color={theme.textInverse} strokeWidth={2} />
        </LinearGradient>
      </Pressable>
    </View>
  );
}

function RecipePickerSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const [recipes, setRecipes] = useState<RecipeSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    void listRecipes()
      .then((result) => {
        if (!cancelled) setRecipes(result.data);
      })
      .catch((cause: unknown) => {
        if (!cancelled) setError(cause instanceof Error ? cause.message : t('errors.unknown'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [visible, attempt]);

  const pick = (recipe: RecipeSummary) => {
    setLoading(false);
    setError(null);
    onClose();
    router.push({ pathname: '/partner/setup', params: { recipeId: recipe.id } });
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <View style={{ flex: 1, justifyContent: 'flex-end' }}>
        <Pressable
          accessibilityLabel={t('common.close')}
          onPress={onClose}
          style={[StyleSheet.absoluteFill, { backgroundColor: theme.overlay }]}
        />
        <View
          style={{
            backgroundColor: theme.surface,
            borderTopLeftRadius: radius.sheet,
            borderTopRightRadius: radius.sheet,
            paddingBottom: insets.bottom + spacing[4],
            maxHeight: '70%',
          }}
        >
          <View style={{ alignItems: 'center', paddingTop: spacing[2] }}>
            <View style={{ width: 36, height: 4, borderRadius: 2, backgroundColor: theme.border }} />
          </View>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              paddingHorizontal: spacing[4],
              paddingTop: spacing[3],
              paddingBottom: spacing[2],
            }}
          >
            <AppText style={{ ...typeScale.titleL, color: theme.text }}>{t('home.cookTonight')}</AppText>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('common.close')}
              onPress={onClose}
              hitSlop={8}
              style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: spacing[2] }}
            >
              <AppText style={{ ...typeScale.bodyStrong, color: theme.textSecondary }}>{t('common.close')}</AppText>
            </Pressable>
          </View>

          {loading ? (
            <ActivityIndicator color={theme.primary} style={{ paddingVertical: spacing[6] }} />
          ) : error ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => setAttempt((value) => value + 1)}
              style={{ padding: spacing[4], gap: spacing[1] }}
            >
              <AppText style={{ ...typeScale.body, color: theme.error }}>{error}</AppText>
              <AppText style={{ ...typeScale.caption, color: theme.textSecondary }}>{t('common.retry')}</AppText>
            </Pressable>
          ) : (
            <FlatList
              data={recipes}
              keyExtractor={(recipe) => recipe.id}
              style={{ flexShrink: 1 }}
              contentContainerStyle={{ paddingHorizontal: spacing[4], paddingBottom: spacing[2] }}
              ListEmptyComponent={
                <AppText
                  style={{
                    ...typeScale.body,
                    color: theme.textSecondary,
                    textAlign: 'center',
                    paddingVertical: spacing[6],
                  }}
                >
                  {t('library.empty')}
                </AppText>
              }
              renderItem={({ item }) => {
                const meta = [
                  item.totalMinutes != null ? t('recipe.cookTime', { min: item.totalMinutes }) : null,
                  item.servings != null ? t('recipe.servings', { count: item.servings }) : null,
                ]
                  .filter((part): part is string => part != null)
                  .join(' · ');
                return (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => pick(item)}
                    style={{
                      minHeight: 44,
                      justifyContent: 'center',
                      paddingVertical: spacing[3],
                      borderBottomWidth: 1,
                      borderBottomColor: theme.border,
                    }}
                  >
                    <AppText numberOfLines={1} style={{ ...typeScale.titleM, color: theme.text }}>
                      {item.title}
                    </AppText>
                    {meta ? <AppText style={{ ...typeScale.caption, color: theme.textSecondary }}>{meta}</AppText> : null}
                  </Pressable>
                );
              }}
            />
          )}
        </View>
      </View>
    </Modal>
  );
}

export default function TabsLayout() {
  const [pickerOpen, setPickerOpen] = useState(false);

  return (
    <>
      <Tabs screenOptions={{ headerShown: false }} tabBar={() => <ChoplyTabBar onCook={() => setPickerOpen(true)} />}>
        <Tabs.Screen name="home" options={{ title: t('tabs.home') }} />
        <Tabs.Screen name="library" options={{ title: t('tabs.library') }} />
        <Tabs.Screen name="calendar" options={{ title: t('tabs.calendar') }} />
        <Tabs.Screen name="community" options={{ title: t('tabs.community') }} />
      </Tabs>
      <RecipePickerSheet visible={pickerOpen} onClose={() => setPickerOpen(false)} />
    </>
  );
}
