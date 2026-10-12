// Placeholder for the entry route only.
//
// The destination for "/" is decided by the session gate in app/_layout.tsx
// (signed out + never chose a language → /language, otherwise → /(auth)/welcome,
// signed in → /(tabs)/home). Keeping the decision in one place is what stops the
// chooser from being skipped: it used to be computed here, asynchronously, and
// lost a race with the gate's own redirect (FR-1.5).
export default function Index() {
  return null;
}
