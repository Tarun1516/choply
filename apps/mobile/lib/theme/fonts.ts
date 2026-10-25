// Font family policy — single source for the app's face.
//
// San Francisco is Apple's proprietary system typeface. React Native has no
// bundled SF font file; on iOS the correct way to request it is `fontFamily:
// 'System'` (which resolves to SF), while omitting fontFamily also yields it.
// Android has no licensed SF; the closest system default is `sans-serif`
// (Roboto). We therefore commit to the *system* face on each platform,
// explicitly, so no screen or component can drift to a different family.
//
// Everything that renders text goes through <AppText /> (or the shared Input
// component), which applies this constant first; an explicit fontFamily on a
// style still wins because it comes later in the style array.
import { Platform } from 'react-native';

export const SYSTEM_FONT: string | undefined = Platform.select({
  ios: 'System',
  android: 'sans-serif',
  default: undefined,
});
