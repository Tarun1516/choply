// Brand assets: the app icon and the hand-drawn illustration family.
//
// Source art lives in /assets (repo root) — the display icon master is
// assets/logo/Choply_logo.png and the illustration masters are
// assets/illustrations/new/1.png … 20.png. The files under
// apps/mobile/assets are bundle-optimized copies (max 720px, PNG with
// transparency) generated from those masters; regenerate them when the
// masters change.
//
// Usage: `import { Illustrations, AppIcon } from '@/lib/illustrations';`
//   <EmptyState image={Illustrations.libraryEmpty} title={…} />
//
// The map is semantic on purpose: pick by meaning, not by filename, so the art
// behind a key can be swapped without touching a screen.
import type { ImageSourcePropType } from 'react-native';

// Display icon (Play Store high-res icon + launcher): Choply_logo.png master.
export const AppIcon = {
  // 1024px launcher (expo `icon`)
  icon: require('../assets/icon.png') as ImageSourcePropType,
  // In-app wordmark-adjacent logo mark (the stamp alone, no word in it):
  logo: require('../assets/logo-mark.png') as ImageSourcePropType,
};

export const Illustrations = {
  // 1 · Sign-in / welcome hero
  welcome: require('../assets/illustrations/01.png') as ImageSourcePropType,
  // 2 · Save from any app (share-in / imports)
  socialImport: require('../assets/illustrations/02.png') as ImageSourcePropType,
  // 3 · Saved recipes empty state
  libraryEmpty: require('../assets/illustrations/03.png') as ImageSourcePropType,
  // 4 · Voice note → recipe
  voiceRecipe: require('../assets/illustrations/04.png') as ImageSourcePropType,
  // 5 · AI discovery chat empty
  aiChatEmpty: require('../assets/illustrations/05.png') as ImageSourcePropType,
  // 6 · Cooking Partner start
  partnerStart: require('../assets/illustrations/06.png') as ImageSourcePropType,
  // 7 · Live task checklist
  liveChecklist: require('../assets/illustrations/07.png') as ImageSourcePropType,
  // 8 · Smart substitution replan
  substitution: require('../assets/illustrations/08.png') as ImageSourcePropType,
  // 9 · Cook complete + servings prediction
  cookComplete: require('../assets/illustrations/09.png') as ImageSourcePropType,
  // 10 · Shopping Agent
  shoppingAgent: require('../assets/illustrations/10.png') as ImageSourcePropType,
  // 11 · Nutrition Coach
  nutritionCoach: require('../assets/illustrations/11.png') as ImageSourcePropType,
  // 12 · Budget Agent
  budgetAgent: require('../assets/illustrations/12.png') as ImageSourcePropType,
  // 13 · Event Planning Agent
  eventPlanning: require('../assets/illustrations/13.png') as ImageSourcePropType,
  // 14 · Inventory & stock states
  inventory: require('../assets/illustrations/14.png') as ImageSourcePropType,
  // 15 · Meal calendar & reminders
  mealCalendar: require('../assets/illustrations/15.png') as ImageSourcePropType,
  // 16 · Share link & cook together
  cookTogether: require('../assets/illustrations/16.png') as ImageSourcePropType,
  // 17 · E2E recipe vault
  vault: require('../assets/illustrations/17.png') as ImageSourcePropType,
  // 18 · Workspace invites & roles
  workspaces: require('../assets/illustrations/18.png') as ImageSourcePropType,
  // 19 · AI memory recall
  memoryRecall: require('../assets/illustrations/19.png') as ImageSourcePropType,
  // 20 · Community forum & channels
  community: require('../assets/illustrations/20.png') as ImageSourcePropType,
} satisfies Record<string, ImageSourcePropType>;

export type IllustrationKey = keyof typeof Illustrations;
