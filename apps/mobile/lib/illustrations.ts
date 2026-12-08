// Brand assets: the app icon.
//
// The hand-drawn illustration set that used to live here was removed on the
// product owner's request (newer art is being supplied). Screens now express
// empty and celebratory states with the icon system (`<EmptyState icon=…>`),
// which keeps the bundle free of placeholder JPGs and keeps every state in the
// same visual language as the rest of the UI.
//
// When the replacement art arrives, add a semantic map here (pick by meaning,
// not filename) and pass the source to `<EmptyState image={…}>`.
import type { ImageSourcePropType } from 'react-native';

// Display icon (Play Store high-res icon + launcher): App_logo.png master.
export const AppIcon = {
  // 1024px launcher (expo `icon`)
  icon: require('../assets/icon.png') as ImageSourcePropType,
  // 512px Play Store listing master copy lives at assets/playstore/.
  // In-app wordmark-adjacent logo mark:
  logo: require('../assets/icon.png') as ImageSourcePropType,
};
