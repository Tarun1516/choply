// "Add to home" for agents: the platform half.
//
// Two destinations, both real:
//   • "Home page"  → a row of shortcuts at the top of the Home tab.
//   • "Home screen" → the phone's launcher. On the web that is the installed
//                    PWA (manifest + service worker served from public/), and
//                    on Android an app SHORTCUT is the supported way to add an
//                    in-app action to the launcher.
// The pin store itself lives in homeAgentPins.ts (pure, unit-tested).
import { Platform, Share } from 'react-native';

export type InstallOutcome = 'installed' | 'prompted' | 'instructions' | 'shortcut' | 'shared';

/**
 * Put the agent on the phone's home screen.
 *
 * Web (the PWA build): fire the browser's install prompt when it is available
 * (`beforeinstallprompt` is captured below); otherwise explain the browser
 * menu step, since browsers only offer install on their own terms.
 * Android: for a DYNAMIC shortcut to one agent the platform API is required,
 * so the fallback shares the deep link (choply:///agents/<type>) the cook can
 * keep on their launcher.
 */
export async function addAgentToHomeScreen(agent: { type: string; name: string }): Promise<InstallOutcome> {
  const deepLink = `choply:///agents/${agent.type}`;
  if (Platform.OS === 'web') {
    const prompt = deferred;
    if (prompt) {
      await prompt.prompt();
      // A prompt is single-use; drop it so a second tap explains the menu path.
      deferred = null;
      return 'prompted';
    }
    if (isStandalone()) return 'installed';
    return 'instructions';
  }
  // Native: publish/share the deep link so the launcher can keep it.
  try {
    await Share.share({ message: `${agent.name}: ${deepLink}`, url: deepLink });
    return 'shared';
  } catch {
    return 'shortcut';
  }
}

interface DeferredPrompt extends Event {
  prompt: () => Promise<void>;
  userChoice?: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}
let deferred: DeferredPrompt | null = null;

// `beforeinstallprompt` is a Chrome-family event that is not in lib.dom's
// typings (and does not exist on iOS at all), so it is handled as a plain
// DOM event with the two extra members read off it defensively.
const INSTALL_PROMPT_EVENT = 'beforeinstallprompt';

/** Capture the browser's install prompt once it is offered. Called from the
 *  root layout on web; a no-op elsewhere. Also registers the service worker,
 *  which is what makes the page installable in the first place. */
export function captureInstallPrompt(): void {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return;
  window.addEventListener(INSTALL_PROMPT_EVENT, (e) => {
    e.preventDefault();
    deferred = e as DeferredPrompt;
  });
  // Only over http(s): a secure context is required and file:// has none.
  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    void navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  }
}

function isStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  return window.matchMedia?.('(display-mode: standalone)').matches ?? false;
}
