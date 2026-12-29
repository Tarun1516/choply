// Session gate (FR-1): Clerk session JWT handed to ApiClient and the profile
// loaded from GET /v1/me.
//
// Authentication itself is Clerk's: sign-in / create-account run through Clerk's
// native AuthView (components/ClerkAuthView.tsx), which drives the dashboard's
// configured strategies and syncs the resulting session back into this SDK. So
// this module no longer owns an auth UI or any credential handling — it only
// observes the Clerk session and mirrors it into ApiClient.
//
// What remains here is deliberately small:
//   - ClerkBridge subscribes to Clerk's auth state and publishes it.
//   - SessionProvider waits for Clerk to load, restores the tokenCache session,
//     and mirrors sign-in/sign-out (including a sign-out detected elsewhere).
//   - Without a publishable key it stays in offline signed-out mode rather than
//     crashing, and the app remains readable.
//
// The email/password + phone-OTP custom flow that used to live here was removed
// when the native auth view took over; its helpers (requireClerkApis,
// assertPhoneCapable, finalizeResource, …) had no remaining callers.
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import {
  useAuth as useClerkAuth,
  useUser as useClerkUser,
} from '@clerk/expo';
import type { UserResource } from '@clerk/expo/types';
import * as SecureStore from 'expo-secure-store';
import { AppState } from 'react-native';
import { forgetActivity, hasBeenAwayTooLong, markActive } from './inactivity';
import { api, setSessionToken, getSessionTokenSnapshot, setTokenProvider, setAuthInvalidHandler } from './client';
import { flushOfflineShares, getPowerSync } from './powersync';
import { setSentryUser } from './sentry';

export interface WorkspaceMembership {
  workspaceId: string;
  role: string;
  name: string;
}

export interface SessionUser {
  id: string;
  email: string | null;
  displayName: string | null;
  avatarUrl: string | null;
  plan: string;
  /** How the cook signed in ("Google", "Apple", "email"), from Clerk's linked
   *  external account. Display-only: identity itself is Clerk's session. */
  provider?: string | null;
  /** ISO date the account was created, so the UI can say "member since". */
  memberSince?: string | null;
  /** The public Uneats handle (profiles.username) used for discovery; falls
   *  back to Clerk's username only for accounts that predate 0050. */
  username?: string | null;
  workspaceMemberships: WorkspaceMembership[];
  /** /v1/me includes the stored settings blob; analytics consent lives here. */
  settings?: { memoryToggles?: Record<string, boolean> | null } | null;
}

interface SessionState {
  user: SessionUser | null;
  loading: boolean;
  signOut: () => Promise<void>;
  refreshMe: () => Promise<void>;
  /** Fresh Clerk session JWT for /v1 calls (null when signed out). */
  getToken: () => Promise<string | null>;
}

const SessionContext = createContext<SessionState | null>(null);

const STORAGE_KEY = 'uneats.session.v1';

// Session-expired flag: set when the API answers 401-class to a signed-in
// request (expiry/revocation server-side — distinct from a deliberate local
// sign-out). welcome.tsx consumes it to explain WHY the cook is back on the
// auth screen ("Your session expired. Please sign in again to continue.").
// Module-level so it survives the Gate's redirect navigation.
let sessionExpiredFlag = false;

/** True when the last sign-out was caused by an API 401, not the user.
 *  Consumed (once) by welcome.tsx to show the expiry explanation. */
export function wasSessionExpired(): boolean {
  return sessionExpiredFlag;
}

export function clearSessionExpiredFlag(): void {
  sessionExpiredFlag = false;
}

// ── Clerk bridge ──
// SessionProvider cannot call Clerk hooks itself (it must also mount when no
// ClerkProvider exists — offline signed-out mode). ClerkBridge mounts as its
// child only when the root layout paired a ClerkProvider, and publishes the
// live Clerk handles into a module slot the provider reads.

interface ClerkProfile {
  id: string;
  email: string | null;
  displayName: string | null;
  avatarUrl: string | null;
  provider: string | null;
  memberSince: string | null;
  username: string | null;
}

interface ClerkApis {
  isLoaded: boolean;
  isSignedIn: boolean;
  sessionId: string | null;
  profile: ClerkProfile | null;
  getToken: () => Promise<string | null>;
  signOutClerk: () => Promise<void>;
}

let clerkApis: ClerkApis | null = null;
const clerkListeners = new Set<() => void>();

function publishClerkApis(next: ClerkApis | null): void {
  const prev = clerkApis;
  if (
    prev &&
    next &&
    prev.isLoaded === next.isLoaded &&
    prev.isSignedIn === next.isSignedIn &&
    prev.sessionId === next.sessionId &&
    prev.profile?.id === next.profile?.id
  ) {
    return;
  }
  clerkApis = next;
  for (const fn of clerkListeners) {
    try {
      fn();
    } catch {
      /* ignore */
    }
  }
}

function subscribeClerkApis(fn: () => void): () => void {
  clerkListeners.add(fn);
  return () => {
    clerkListeners.delete(fn);
  };
}

function getClerkApisSnapshot(): ClerkApis | null {
  return clerkApis;
}

/** Clerk reports social sign-ins as `oauth_google`, `oauth_apple`, … and
 *  password sign-ins as nothing at all. The settings page should say "Google",
 *  not "oauth_google", so the label is derived once, here. */
function providerLabel(u: UserResource): string | null {
  const accounts = (u.externalAccounts ?? []) as { provider?: string }[];
  const raw = accounts.find((a) => typeof a.provider === 'string')?.provider;
  if (!raw) {
    if (!u.passwordEnabled) {
      // No linked social account and no password: the identity can still be
      // told from the verified email's domain (a Google address is a Google
      // sign-in even when Clerk does not list the account).
      const email = u.primaryEmailAddress?.emailAddress ?? '';
      const host = email.split('@')[1]?.toLowerCase() ?? '';
      if (host === 'gmail.com' || host === 'googlemail.com') return 'Google';
      if (host === 'icloud.com' || host === 'me.com') return 'Apple';
      if (host.startsWith('outlook.') || host.startsWith('hotmail.') || host.startsWith('live.')) return 'Microsoft';
      return null;
    }
    return 'email';
  }
  const name = raw.replace(/^oauth_/, '').replace(/^custom_/, '');
  return name ? name.charAt(0).toUpperCase() + name.slice(1) : null;
}

function mapProfile(u: UserResource | null | undefined): ClerkProfile | null {
  if (!u) return null;
  return {
    id: u.id,
    email: u.primaryEmailAddress?.emailAddress ?? null,
    // `fullName` is null when the social account exposes only a first name, so
    // fall back the same way the server profile does rather than showing blank.
    displayName: u.fullName ?? ([u.firstName, u.lastName].filter(Boolean).join(' ') || null),
    avatarUrl: u.imageUrl ?? null,
    provider: providerLabel(u),
    memberSince: u.createdAt ? new Date(u.createdAt).toISOString() : null,
    username: u.username ?? null,
  };
}

function ClerkBridge() {
  const auth = useClerkAuth();
  const userHook = useClerkUser();

  // Publish after every render; publishClerkApis no-ops when nothing
  // meaningful changed, so provider re-renders (and this effect) settle.
  useEffect(() => {
    publishClerkApis({
      isLoaded: auth.isLoaded,
      isSignedIn: auth.isSignedIn === true,
      sessionId: typeof auth.sessionId === 'string' ? auth.sessionId : null,
      profile: mapProfile(userHook.user),
      getToken: () => auth.getToken(),
      signOutClerk: () => auth.signOut(),
    });
  });
  return null;
}

/** Verified Clerk identity used when GET /v1/me is unreachable — the app
 *  stays usable offline instead of bouncing a signed-in user to auth. */
function fallbackUser(profile: ClerkProfile): SessionUser {
  return {
    id: profile.id,
    email: profile.email,
    displayName: profile.displayName,
    avatarUrl: profile.avatarUrl,
    plan: 'free',
    workspaceMemberships: [],
    provider: profile.provider,
    memberSince: profile.memberSince,
    username: profile.username,
  };
}

async function loadMe(): Promise<SessionUser> {
  const me = await api.get<SessionUser>('/me');
  return me;
}

/** Names the server invents when it has no real one (provisioning uses the
 *  email local-part, which for social sign-ins is often just "cook"). */
function isPlaceholderName(name: string | null | undefined): boolean {
  const n = (name ?? '').trim().toLowerCase();
  return n === '' || n === 'cook' || n === 'uneats cook' || n === 'dev cook';
}

export function SessionProvider({ children, clerkAvailable = true }: { children: ReactNode; clerkAvailable?: boolean }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [loading, setLoading] = useState(true);
  // Crash reports say which account hit them.
  useEffect(() => setSentryUser(user?.id ?? null), [user?.id]);
  const liveClerk = useSyncExternalStore(subscribeClerkApis, getClerkApisSnapshot, getClerkApisSnapshot);

  const clerkActive = clerkAvailable;
  const clerkAvailableRef = useRef(clerkActive);
  clerkAvailableRef.current = clerkActive;
  const liveRef = useRef(liveClerk);
  liveRef.current = liveClerk;
  const userRef = useRef(user);
  userRef.current = user;
  const didInitRef = useRef(false);
  const lastSessionRef = useRef<string | null>(null);
  const lastProfileRef = useRef<string | null>(null);
  // De-dupes the expiry path: one 401 burst triggers ONE sign-out, and the
  // gate re-arms on the next successful /me sync.
  const authInvalidRef = useRef(false);

  const refreshMe = useCallback(async () => {
    let me = await loadMe();
    const p = getClerkApisSnapshot()?.profile ?? null;
    // The server provisions a placeholder display name ("Cook") from the
    // email local-part the first time an account is seen. A cook who signed in
    // with Google has a real name in Clerk, and that is the name the community
    // should show (post authors, comments, rosters) — not the placeholder.
    // Push it to the server while the stored name is still the placeholder,
    // so every surface reads the real name from the server and not only this
    // device's session. A name the cook edited themselves is never touched.
    if (p && isPlaceholderName(me.displayName) && !isPlaceholderName(p.displayName)) {
      try {
        await api.patch('/me', {
          displayName: p.displayName,
          ...(p.avatarUrl && !me.avatarUrl ? { avatarUrl: p.avatarUrl } : {}),
        });
        me = await loadMe();
      } catch {
        /* best-effort: the session still falls back to Clerk's name below */
      }
    }
    // A Uneats avatar is preferred, but social sign-in images (including
    // Google) remain available until the cook chooses a custom avatar.
    //
    // The same precedence applies to the NAME and EMAIL: `GET /me` returns the
    // stored profile, which is empty until the cook edits it, and an empty name
    // used to fall through to a "Uneats cook" placeholder in the UI. Clerk holds
    // the verified identity the cook actually signed in with, so use it
    // whenever the server row has no value of its own.
    // A server-side placeholder ("cook" from the email local-part) must never
    // hide the verified name from Google/Clerk, even when the PATCH above could
    // not be persisted. The profile page and every community surface then show
    // the same real name.
    const serverName = isPlaceholderName(me.displayName) ? null : me.displayName;
    const clerkName = isPlaceholderName(p?.displayName) ? null : p?.displayName;
    setUser({
      ...me,
      displayName: serverName || clerkName || me.displayName || p?.displayName || null,
      email: me.email || p?.email || null,
      avatarUrl: me.avatarUrl || p?.avatarUrl || null,
      provider: p?.provider ?? null,
      memberSince: p?.memberSince ?? null,
      // The Uneats handle (profiles.username) is the discoverable identity and
      // wins over Clerk's; Clerk's is only a fallback for older accounts.
      username: me.username || p?.username || null,
    });
  }, []);

  const syncSignedIn = useCallback(async () => {
    const c = getClerkApisSnapshot();
    if (!c || !c.isSignedIn) return;
    const token = await c.getToken().catch(() => null);
    setSessionToken(token);
    try {
      await refreshMe();
      // A real server-verified profile resets the expiry gate and clears any
      // stale "session expired" explanation from a previous run.
      authInvalidRef.current = false;
      clearSessionExpiredFlag();
    } catch {
      // /v1/me unreachable or profile not provisioned yet — stay usable on
      // the verified Clerk identity; refreshMe() retries on next screen.
      if (c.profile) setUser(fallbackUser(c.profile));
    }
    const baseUrl = process.env.EXPO_PUBLIC_API_BASE_URL ?? 'http://localhost:8790/v1';
    // FR-1.1: replay any OS shares cached while signed out.
    void flushOfflineShares(baseUrl, () => Promise.resolve(getSessionTokenSnapshot())).catch(() => undefined);
    // FR-1.8: replay offline queued edits (field-level LWW) now that we have
    // a token — runs in the background; failures stay queued for next time.
    void (async () => {
      try {
        const ps = await getPowerSync();
        await ps.flush({
          fetch: globalThis.fetch.bind(globalThis),
          baseUrl,
          token: () => Promise.resolve(getSessionTokenSnapshot()),
        });
      } catch {
        /* queue persists for the next flush */
      }
      // FR-1.8: replay field-level LWW edits queued by screens.
      try {
        const { flushLwwWrites } = await import('./offline');
        await flushLwwWrites((path, fields) => api.patch(path, fields));
      } catch {
        /* stays queued */
      }
    })();
  }, [refreshMe]);

  const clearLocal = useCallback(async () => {
    setSessionToken(null);
    await forgetActivity().catch(() => undefined);
    try {
      await SecureStore.deleteItemAsync(STORAGE_KEY);
    } catch {
      /* best-effort */
    }
    // The offline recipe snapshots (FR-1.8) live in SecureStore under their own
    // keys and were never cleared on sign-out, so the next user to sign in on
    // this device could see the previous account's recipes. purgeRecipeCaches()
    // removes the list snapshot and every per-recipe detail snapshot.
    try {
      const { purgeRecipeCaches } = await import('./powersync');
      await purgeRecipeCaches();
    } catch {
      /* best-effort */
    }
    // Everything else account-scoped: generic API snapshots, PowerSync row
    // cache, LWW edits, offline share/import queues, analytics queue and the
    // active workspace id. Without this the next account on a shared device
    // could read A's cached pantry/library AND replay A's queued writes under
    // B's bearer token.
    try {
      const { clearAccountScopedStorage } = await import('./storage');
      const { clearQueuedAnalytics } = await import('./analytics');
      await clearAccountScopedStorage();
      clearQueuedAnalytics();
    } catch {
      /* best-effort */
    }
    setUser(null);
  }, []);

  /** Sign out because the session is over (not because the cook asked), and
   *  record why so the welcome screen can say so. */
  const expire = useCallback(async () => {
    sessionExpiredFlag = true;
    try {
      await getClerkApisSnapshot()?.signOutClerk();
    } catch {
      /* no Clerk backend — clearLocal below still runs */
    }
    await clearLocal();
  }, [clearLocal]);

  // Boot: without a Clerk key there is no auth client — stay signed out
  // offline (FR-1.8 degraded). With a key, wait for Clerk to load, then sync
  // any restored session (tokenCache) into ApiClient + /v1/me. Without a key
  // the app is signed out — EXCEPT for EXPO_PUBLIC_DEV_TOKEN, which exists
  // solely for local-stack E2E (scripts/local-stack.ts + a mock JWKS issuer):
  // it injects a pre-minted identity token and enters the app fully signed
  // in. The env is never set in production builds; unset behaves identically
  // to before.
  useEffect(() => {
    if (!clerkAvailableRef.current) {
      // __DEV__ makes this impossible to enable in a store/production bundle
      // even if EXPO_PUBLIC_DEV_TOKEN leaks into the build environment.
      const devToken = __DEV__ ? (process.env.EXPO_PUBLIC_DEV_TOKEN ?? '') : '';
      if (devToken) {
        let cancelled = false;
        let retryOff: (() => void) | null = null;
        const syncDevUser = async () => {
          try {
            const me = await loadMe();
            if (!cancelled) setUser(me);
          } catch {
            // Never invent an identity: a placeholder "Dev Cook" hid the fact
            // that the backend was unreachable and made the app look signed in
            // as someone who does not exist. Keep the real token, leave the
            // user null, and retry the moment the network comes back.
            if (!cancelled) setUser(null);
          }
        };
        void (async () => {
          setSessionToken(devToken);
          await syncDevUser();
          if (!cancelled) {
            const { onReconnect } = await import('./network');
            retryOff = onReconnect(() => { void syncDevUser(); });
            setLoading(false);
          }
        })();
        return () => {
          cancelled = true;
          retryOff?.();
        };
      }
      setLoading(false);
      return;
    }
    if (didInitRef.current) return;
    const c = liveRef.current;
    if (!c || !c.isLoaded) return;
    didInitRef.current = true;
    lastSessionRef.current = c.isSignedIn ? c.sessionId : null;
    lastProfileRef.current = c.isSignedIn ? c.profile?.id ?? null : null;
    // Drop any legacy cached token: Clerk's tokenCache is the only
    // session store now and nothing reads this key anymore.
    void SecureStore.deleteItemAsync(STORAGE_KEY).catch(() => undefined);
    if (c.isSignedIn) {
      // A restored session is only ended by a long absence.
      void (async () => {
        if (await hasBeenAwayTooLong().catch(() => false)) await expire();
        else {
          await markActive().catch(() => undefined);
          await syncSignedIn();
        }
      })().finally(() => setLoading(false));
    } else {
      setSessionToken(null);
      setUser(null);
      setLoading(false);
    }
  }, [liveClerk, syncSignedIn, expire]);

  // Coming back to the app (or leaving it) is use of it. A phone that kept the
  // app in memory past the limit is checked on return, before it counts.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (!liveRef.current?.isSignedIn) return;
      void (async () => {
        if (state === 'active' && await hasBeenAwayTooLong()) await expire();
        else await markActive();
      })().catch(() => undefined);
    });
    return () => sub.remove();
  }, [expire]);

  // Runtime session changes (expiry/revoke elsewhere, fresh sign-in): mirror
  // into ApiClient + profile, or clear back to signed-out. Also re-syncs when
  // the Clerk profile arrives after a /v1/me miss left us without a user.
  useEffect(() => {
    if (!didInitRef.current) return;
    const sid = liveClerk?.isSignedIn ? liveClerk.sessionId : null;
    const pid = liveClerk?.isSignedIn ? liveClerk.profile?.id ?? null : null;
    const sessionChanged = sid !== lastSessionRef.current;
    const profileArrived = sid !== null && userRef.current === null && pid !== null && pid !== lastProfileRef.current;
    lastSessionRef.current = sid;
    lastProfileRef.current = pid;
    if (!sid) {
      if (sessionChanged) void clearLocal();
      return;
    }
    if (sessionChanged) void markActive().catch(() => undefined);
    if (sessionChanged || profileArrived) {
      void syncSignedIn();
    }
  }, [liveClerk, syncSignedIn, clearLocal]);

  // A boot-time /me miss (network blip, backend restarting) leaves a valid
  // Clerk session with no user object, and nothing retried it: the app showed
  // no signed-in identity until the session itself changed. Retry when the
  // network comes back.
  useEffect(() => {
    let off: (() => void) | null = null;
    void import('./network').then(({ onReconnect }) => {
      off = onReconnect(() => {
        if (liveRef.current?.isSignedIn && !userRef.current) void syncSignedIn();
      });
    });
    return () => { off?.(); };
  }, [syncSignedIn]);

  const getToken = useCallback(async (): Promise<string | null> => {
    const c = getClerkApisSnapshot();
    if (clerkAvailableRef.current && c?.isSignedIn) {
      try {
        const token = await c.getToken();
        setSessionToken(token);
        return token;
      } catch {
        /* fall through to the snapshot */
      }
    }
    return getSessionTokenSnapshot();
  }, []);

  // ApiClient always reads through here, so /v1 calls carry a fresh Clerk
  // JWT even after silent rotation (replaces the old TOKEN_REFRESHED hook).
  useEffect(() => {
    setTokenProvider(() => getToken());
    return () => setTokenProvider(null);
  }, [getToken]);

  // Session-expiry sink: a 401-class API response means the Clerk session was
  // revoked or expired server-side. Sign the cook out through Clerk (which
  // mirrors through the session-change effect into clearLocal + the Gate
  // redirect to welcome) and record WHY, so welcome can explain it instead of
  // presenting an unexplained sign-out. De-duped — one burst, one sign-out.
  useEffect(() => {
    setAuthInvalidHandler(() => {
      if (authInvalidRef.current) return;
      authInvalidRef.current = true;
      void expire();
    });
    return () => setAuthInvalidHandler(null);
  }, [expire]);

  const signOut = useCallback(async () => {
    const c = getClerkApisSnapshot();
    try {
      await c?.signOutClerk();
    } catch {
      /* no backend — still clear local state below */
    }
    await clearLocal();
  }, [clearLocal]);

  const value = useMemo(
    () => ({
      user,
      loading,
      signOut,
      refreshMe,
      getToken,
    }),
    [user, loading, signOut, refreshMe, getToken],
  );

  return (
    <SessionContext.Provider value={value}>
      {children}
      {clerkActive ? <ClerkBridge /> : null}
    </SessionContext.Provider>
  );
}

export function useOptionalSession(): SessionState | null {
  return useContext(SessionContext);
}

export function useSession(): SessionState {
  const ctx = useContext(SessionContext);
  if (!ctx) {
    return {
      user: null,
      loading: false,
      signOut: async () => {},
      refreshMe: async () => {},
      getToken: async () => null,
    };
  }
  return ctx;
}
