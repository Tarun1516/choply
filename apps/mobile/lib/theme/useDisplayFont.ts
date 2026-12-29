// Loads the app faces before the first screen paints. The files are vendored in
// assets/fonts so the app never waits on the network for its own typography.
// Failure is non-blocking: styles fall through to the platform face.
import { useEffect, useState } from 'react';
import { useFonts } from 'expo-font';
import { markDisplayReady } from './type';

export function useDisplayFont(): { ready: boolean } {
  const [loaded, error] = useFonts({
    JetBrainsMono_400Regular: require('../../assets/fonts/JetBrainsMono_400Regular.ttf'),
    JetBrainsMono_600SemiBold: require('../../assets/fonts/JetBrainsMono_600SemiBold.ttf'),
    JetBrainsMono_700Bold: require('../../assets/fonts/JetBrainsMono_700Bold.ttf'),
    // Noto Sans Tamil covers the Tamil block and carries its shaping tables.
    NotoSansTamil_400Regular: require('../../assets/fonts/NotoSansTamil-Regular.ttf'),
  });
  const [forced, setForced] = useState(false);

  useEffect(() => {
    if (loaded) {
      markDisplayReady(true);
      return;
    }
    // A missing glyph file must not hold the first paint hostage.
    if (error) {
      markDisplayReady(false);
      setForced(true);
    }
  }, [loaded, error]);

  return { ready: loaded || forced };
}
