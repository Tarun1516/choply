// Tracks whether a Clerk native auth view (ClerkAuthView) is currently mounted.
//
// Why this exists: the root Gate in app/_layout.tsx owns the rule "a signed-in
// user must not stay on the (auth) stack". But Clerk's native AuthView never
// navigates itself — it stays mounted after it completes and the app is
// expected to react to the resulting session. Without coordination the two
// disagree: the Gate sees `user` appear and immediately replaces to
// /(tabs)/home, which yanks the route out from under the just-completed native
// flow and skips the post-sign-up onboarding (units / skill / vault setup).
//
// So while a native auth view is on screen the Gate stands down, and the screen
// itself decides where to go next (login -> tabs, signup -> onboarding). The
// counter, rather than a boolean, so an unmount during a remount (Fast Refresh,
// nested navigators) cannot leave the Gate permanently disabled.
let mounted = 0;

export function markAuthViewMounted(): void {
  mounted += 1;
}

export function releaseAuthViewMounted(): void {
  mounted = Math.max(0, mounted - 1);
}

export function isAuthViewActive(): boolean {
  return mounted > 0;
}
