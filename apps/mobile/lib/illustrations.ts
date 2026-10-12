// Brand assets: app logo + hand-drawn illustration set.
//
// Source art lives in /assets (repo root) — the display icon master is
// assets/logo/App_logo.png and the full set is assets/illustrations/.
// The files under apps/mobile/assets are bundle-optimized copies
// (max 800px, JPEG q82) generated from those masters — regenerate them if
// the masters change, then update the map below.
//
// Usage: `import { Illustrations, AppIcon } from '@/lib/illustrations';`
//   <Image source={Illustrations.libraryEmpty} ... />
import type { ImageSourcePropType } from 'react-native';

// Display icon (Play Store high-res icon + launcher): App_logo.png master.
export const AppIcon = {
  // 1024px launcher (expo `icon`)
  icon: require('../assets/icon.png') as ImageSourcePropType,
  // 512px Play Store listing master copy lives at assets/playstore/.
  // In-app wordmark-adjacent logo mark:
  logo: require('../assets/icon.png') as ImageSourcePropType,
};

// Semantic illustration map — pick by meaning, not filename, so art can be
// swapped without touching screens.
export const Illustrations = {
  // Auth / onboarding
  welcome: require('../assets/illustrations/ILL-01.jpg') as ImageSourcePropType,
  login: require('../assets/illustrations/ILL-36.jpg') as ImageSourcePropType,
  onboarding: require('../assets/illustrations/ILL-03.jpg') as ImageSourcePropType,
  vaultSetup: require('../assets/illustrations/ILL-09.jpg') as ImageSourcePropType,
  celebration: require('../assets/illustrations/ILL-38.jpg') as ImageSourcePropType,

  // Library / import
  libraryEmpty: require('../assets/illustrations/ILL-05.jpg') as ImageSourcePropType,
  importHowTo: require('../assets/illustrations/ILL-05.jpg') as ImageSourcePropType,
  manualCreate: require('../assets/illustrations/ILL-23.jpg') as ImageSourcePropType,
  voiceNote: require('../assets/illustrations/ILL-22.jpg') as ImageSourcePropType,
  voiceRecipe: require('../assets/illustrations/ILL-32.jpg') as ImageSourcePropType,

  // AI discovery / memory
  aiEmpty: require('../assets/illustrations/ILL_15.jpg') as ImageSourcePropType,
  discovery: require('../assets/illustrations/ILL-11.jpg') as ImageSourcePropType,
  memoryEmpty: require('../assets/illustrations/ILL-16.jpg') as ImageSourcePropType,
  stories: require('../assets/illustrations/ILL-02.jpg') as ImageSourcePropType,

  // Cooking partner
  partner: require('../assets/illustrations/ILL-08.jpg') as ImageSourcePropType,
  partnerLive: require('../assets/illustrations/ILL-21.jpg') as ImageSourcePropType,
  tasting: require('../assets/illustrations/ILL-31.jpg') as ImageSourcePropType,
  timers: require('../assets/illustrations/ILL-27.jpg') as ImageSourcePropType,
  knifeSkills: require('../assets/illustrations/ILL-39.jpg') as ImageSourcePropType,
  plating: require('../assets/illustrations/ILL-25.jpg') as ImageSourcePropType,

  // Pantry / shopping / calendar
  pantryEmpty: require('../assets/illustrations/ILL-14.jpg') as ImageSourcePropType,
  groceryList: require('../assets/illustrations/ILL-28.jpg') as ImageSourcePropType,
  inventory: require('../assets/illustrations/ILL-12.jpg') as ImageSourcePropType,
  spices: require('../assets/illustrations/ILL-35.jpg') as ImageSourcePropType,
  nutrition: require('../assets/illustrations/ILL-29.jpg') as ImageSourcePropType,
  delivery: require('../assets/illustrations/ILL-37.jpg') as ImageSourcePropType,
  unboxing: require('../assets/illustrations/ILL-10.jpg') as ImageSourcePropType,
  calendarEmpty: require('../assets/illustrations/ILL-13.jpg') as ImageSourcePropType,
  reminders: require('../assets/illustrations/ILL-07.jpg') as ImageSourcePropType,

  // Social / teams
  communityEmpty: require('../assets/illustrations/ILL-24.jpg') as ImageSourcePropType,
  cookTogether: require('../assets/illustrations/ILL-06.jpg') as ImageSourcePropType,
  workspaces: require('../assets/illustrations/ILL-03.jpg') as ImageSourcePropType,
  kitchenTeam: require('../assets/illustrations/ILL-34.jpg') as ImageSourcePropType,

  // Generic fallback
  emptyBox: require('../assets/illustrations/ILL-09.jpg') as ImageSourcePropType,
} satisfies Record<string, ImageSourcePropType>;

export type IllustrationKey = keyof typeof Illustrations;
