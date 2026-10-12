// Session gate (FR-1): Clerk custom-flow auth (email/password + email-code
// verification + phone OTP) with the Clerk session JWT handed to ApiClient
// and the profile loaded from GET /v1/me.
//
// Custom flow per the Expo quickstart (Expo Go compatible): the app keeps its
// own auth UI and drives Clerk's Future resource API directly —
// signUp.password → verifications.sendEmailCode → verifyEmailCode →
// finalize, and signIn.password → finalize. No hosted browser session, no
// native-only modules. Phone OTP uses Clerk's phone_code factors when the
// instance enables them; otherwise sendPhoneOtp/verifyPhoneOtp fail closed
// with CLERK_PHONE_UNAVAILABLE (never a fake session).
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
  useSignIn as useClerkSignIn,
  useSignUp as useClerkSignUp,
  useUser as useClerkUser,
} from '@clerk/expo';
import type {
  SignInFutureResource,
  SignUpFutureResource,
  UserResource,
} from '@clerk/expo/types';
import * as SecureStore from 'expo-secure-store';
import { t } from './i18n';
import { api, setSessionToken, getSessionTokenSnapshot, setTokenProvider } from './client';
import { flushOfflineShares, getPowerSync } from './powersync';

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
  workspaceMemberships: WorkspaceMembership[];
}

/** Explicit fail-closed code when phone OTP cannot run (SDK or instance
 *  lacks phone_code support). Callers surface it; never fake a session. */
export const CLERK_PHONE_UNAVAILABLE = 'CLERK_PHONE_UNAVAILABLE';

export type VerificationMode = 'signup-email' | 'signin-email-code' | 'phone-signup' | 'phone-signin';

export interface PendingVerification {
  mode: VerificationMode;
  /** Email address (email modes) or E.164 phone (phone modes) awaiting a code. */
  identifier: string;
}

export interface AuthResult {
  /** True when the caller must collect an email verification code next
   *  (see pendingVerification + verifyEmailCode/resendEmailCode). */
  emailVerificationPending: boolean;
}

interface SessionState {
  user: SessionUser | null;
  loading: boolean;
  signIn: (email: string, password: string) => Promise<AuthResult>;
  signUp: (email: string, password: string) => Promise<AuthResult>;
  /** India-first auth (PRD §5): Clerk phone_code OTP (sign-in or sign-up). */
  sendPhoneOtp: (phone: string) => Promise<void>;
  verifyPhoneOtp: (phone: string, token: string) => Promise<void>;
  signOut: () => Promise<void>;
  refreshMe: () => Promise<void>;
  /** Fresh Clerk session JWT for /v1 calls (null when signed out). */
  getToken: () => Promise<string | null>;
  pendingVerification: PendingVerification | null;
  verifyEmailCode: (code: string) => Promise<void>;
  resendEmailCode: () => Promise<void>;
  cancelVerification: () => void;
}

const SessionContext = createContext<SessionState | null>(null);

const STORAGE_KEY = 'choply.session.v1';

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
}

interface ClerkApis {
  isLoaded: boolean;
  isSignedIn: boolean;
  sessionId: string | null;
  profile: ClerkProfile | null;
  getToken: () => Promise<string | null>;
  signOutClerk: () => Promise<void>;
  signUp: SignUpFutureResource | null;
  signIn: SignInFutureResource | null;
}

type ReadyClerkApis = Omit<ClerkApis, 'signUp' | 'signIn'> & {
  signUp: SignUpFutureResource;
  signIn: SignInFutureResource;
};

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
    prev.signUp === next.signUp &&
    prev.signIn === next.signIn &&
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

function mapProfile(u: UserResource | null | undefined): ClerkProfile | null {
  if (!u) return null;
  return {
    id: u.id,
    email: u.primaryEmailAddress?.emailAddress ?? null,
    displayName: u.fullName ?? null,
    avatarUrl: u.imageUrl ?? null,
  };
}

function ClerkBridge() {
  const auth = useClerkAuth();
  const userHook = useClerkUser();
  const { signUp } = useClerkSignUp();
  const { signIn } = useClerkSignIn();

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
      signUp: signUp ?? null,
      signIn: signIn ?? null,
    });
  });
  return null;
}

// ── Error helpers (Future methods resolve { error } with a flat ClerkError) ──

function clerkMessage(err: unknown): string {
  if (typeof err === 'string') return err;
  if (err && typeof err === 'object') {
    const e = err as { message?: unknown; longMessage?: unknown; errors?: unknown };
    if (Array.isArray(e.errors)) {
      const [first] = e.errors as Array<{ message?: unknown; longMessage?: unknown }>;
      const m = first?.longMessage ?? first?.message;
      if (typeof m === 'string' && m) return m;
    }
    if (typeof e.longMessage === 'string' && e.longMessage) return e.longMessage;
    if (typeof e.message === 'string' && e.message) return e.message;
  }
  return t('errors.unknown');
}

function clerkCodes(err: unknown): string[] {
  const out: string[] = [];
  if (err && typeof err === 'object') {
    const e = err as { code?: unknown; errors?: unknown };
    if (typeof e.code === 'string') out.push(e.code);
    if (Array.isArray(e.errors)) {
      for (const x of e.errors as Array<{ code?: unknown }>) {
        if (typeof x?.code === 'string') out.push(x.code);
      }
    }
  }
  return out;
}

function throwIfFutureError(res: { error: unknown } | null | undefined, label?: string): void {
  const err = res?.error;
  if (err) throw new Error(label ? `${label}: ${clerkMessage(err)}` : clerkMessage(err));
}

async function finalizeResource(
  r: Pick<SignUpFutureResource, 'finalize'> | Pick<SignInFutureResource, 'finalize'>,
): Promise<void> {
  const { error } = await r.finalize();
  if (error) throw new Error(clerkMessage(error));
}

function phoneUnavailable(): Error {
  const err = new Error(t('auth.phoneUnavailable'));
  (err as { code?: string }).code = CLERK_PHONE_UNAVAILABLE;
  return err;
}

function requireClerkApis(clerkAvailable: boolean): ReadyClerkApis {
  if (!clerkAvailable) throw new Error(t('errors.backendNotConfigured'));
  const c = getClerkApisSnapshot();
  if (!c || !c.isLoaded || !c.signUp || !c.signIn) throw new Error(t('errors.tryAgain'));
  return { ...c, signUp: c.signUp, signIn: c.signIn };
}

/** Fail closed when the installed SDK cannot drive phone_code factors. */
function assertPhoneCapable(c: ReadyClerkApis): void {
  if (
    typeof c.signUp.create !== 'function' ||
    typeof c.signUp.verifications?.sendPhoneCode !== 'function' ||
    typeof c.signUp.verifications?.verifyPhoneCode !== 'function' ||
    typeof c.signIn.phoneCode?.sendCode !== 'function' ||
    typeof c.signIn.phoneCode?.verifyCode !== 'function'
  ) {
    throw phoneUnavailable();
  }
}

function normalizePhone(raw: string): string {
  const p = raw.trim().replace(/[\s-]/g, '');
  return p.startsWith('+') ? p : `+91${p}`;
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
  };
}

async function loadMe(): Promise<SessionUser> {
  const me = await api.get<SessionUser>('/me');
  return me;
}

export function SessionProvider({ children, clerkAvailable = true }: { children: ReactNode; clerkAvailable?: boolean }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [pendingVerification, setPendingVerification] = useState<PendingVerification | null>(null);
  const liveClerk = useSyncExternalStore(subscribeClerkApis, getClerkApisSnapshot, getClerkApisSnapshot);

  const clerkAvailableRef = useRef(clerkAvailable);
  clerkAvailableRef.current = clerkAvailable;
  const liveRef = useRef(liveClerk);
  liveRef.current = liveClerk;
  const pendingRef = useRef(pendingVerification);
  pendingRef.current = pendingVerification;
  const userRef = useRef(user);
  userRef.current = user;
  const didInitRef = useRef(false);
  const lastSessionRef = useRef<string | null>(null);
  const lastProfileRef = useRef<string | null>(null);

  const refreshMe = useCallback(async () => {
    const me = await loadMe();
    setUser(me);
  }, []);

  const syncSignedIn = useCallback(async () => {
    const c = getClerkApisSnapshot();
    if (!c || !c.isSignedIn) return;
    const token = await c.getToken().catch(() => null);
    setSessionToken(token);
    try {
      await refreshMe();
    } catch {
      // /v1/me unreachable or profile not provisioned yet — stay usable on
      // the verified Clerk identity; refreshMe() retries on next screen.
      if (c.profile) setUser(fallbackUser(c.profile));
    }
    const baseUrl = process.env.EXPO_PUBLIC_API_BASE_URL ?? 'http://localhost:8787/v1';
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
    })();
  }, [refreshMe]);

  const clearLocal = useCallback(async () => {
    setSessionToken(null);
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
    setUser(null);
    setPendingVerification(null);
  }, []);

  // Boot: without a Clerk key there is no auth client — stay signed out
  // offline (FR-1.8 degraded). With a key, wait for Clerk to load, then sync
  // any restored session (tokenCache) into ApiClient + /v1/me.
  useEffect(() => {
    if (!clerkAvailableRef.current) {
      setLoading(false);
      return;
    }
    if (didInitRef.current) return;
    const c = liveRef.current;
    if (!c || !c.isLoaded) return;
    didInitRef.current = true;
    lastSessionRef.current = c.isSignedIn ? c.sessionId : null;
    lastProfileRef.current = c.isSignedIn ? c.profile?.id ?? null : null;
    // Drop any Supabase-era cached token: Clerk's tokenCache is the only
    // session store now and nothing reads this key anymore.
    void SecureStore.deleteItemAsync(STORAGE_KEY).catch(() => undefined);
    if (c.isSignedIn) {
      void syncSignedIn().finally(() => setLoading(false));
    } else {
      setSessionToken(null);
      setUser(null);
      setLoading(false);
    }
  }, [liveClerk, syncSignedIn]);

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
    if (sessionChanged || profileArrived) {
      void syncSignedIn();
    }
  }, [liveClerk, syncSignedIn, clearLocal]);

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

  const signIn = useCallback(
    async (email: string, password: string): Promise<AuthResult> => {
      const c = requireClerkApis(clerkAvailableRef.current);
      const id = email.trim();
      await c.signIn.reset();
      throwIfFutureError(await c.signIn.password({ emailAddress: id, password }));
      if (c.signIn.status === 'complete') {
        await finalizeResource(c.signIn);
        setPendingVerification(null);
        await syncSignedIn();
        return { emailVerificationPending: false };
      }
      // New-device Device Trust check: default second-factor strategy is an
      // email code (custom MFA setups beyond email_code fail closed below).
      if (c.signIn.status === 'needs_client_trust') {
        const offered = c.signIn.supportedSecondFactors ?? [];
        if (offered.some((f) => f.strategy === 'email_code')) {
          throwIfFutureError(await c.signIn.mfa.sendEmailCode());
          setPendingVerification({ mode: 'signin-email-code', identifier: id });
          return { emailVerificationPending: true };
        }
      }
      throw new Error(t('auth.authNeedsStep', { status: c.signIn.status ?? 'unknown' }));
    },
    [syncSignedIn],
  );

  const signUp = useCallback(
    async (email: string, password: string): Promise<AuthResult> => {
      const c = requireClerkApis(clerkAvailableRef.current);
      const id = email.trim();
      await c.signUp.reset();
      throwIfFutureError(await c.signUp.password({ emailAddress: id, password }));
      if (c.signUp.status === 'complete') {
        await finalizeResource(c.signUp);
        setPendingVerification(null);
        await syncSignedIn();
        return { emailVerificationPending: false };
      }
      throwIfFutureError(await c.signUp.verifications.sendEmailCode());
      setPendingVerification({ mode: 'signup-email', identifier: id });
      return { emailVerificationPending: true };
    },
    [syncSignedIn],
  );

  const verifyEmailCode = useCallback(
    async (code: string): Promise<void> => {
      const c = requireClerkApis(clerkAvailableRef.current);
      const p = pendingRef.current;
      if (!p || (p.mode !== 'signup-email' && p.mode !== 'signin-email-code')) {
        throw new Error(t('auth.verifyFailed'));
      }
      const clean = code.trim();
      if (p.mode === 'signup-email') {
        throwIfFutureError(await c.signUp.verifications.verifyEmailCode({ code: clean }), t('auth.verifyFailed'));
        if (c.signUp.status !== 'complete') {
          throw new Error(t('auth.authNeedsStep', { status: c.signUp.status ?? 'unknown' }));
        }
        await finalizeResource(c.signUp);
      } else {
        throwIfFutureError(await c.signIn.mfa.verifyEmailCode({ code: clean }), t('auth.verifyFailed'));
        if (c.signIn.status !== 'complete') {
          throw new Error(t('auth.authNeedsStep', { status: c.signIn.status ?? 'unknown' }));
        }
        await finalizeResource(c.signIn);
      }
      setPendingVerification(null);
      await syncSignedIn();
    },
    [syncSignedIn],
  );

  const resendEmailCode = useCallback(async (): Promise<void> => {
    const c = requireClerkApis(clerkAvailableRef.current);
    const p = pendingRef.current;
    if (!p || (p.mode !== 'signup-email' && p.mode !== 'signin-email-code')) {
      throw new Error(t('auth.verifyFailed'));
    }
    if (p.mode === 'signup-email') {
      throwIfFutureError(await c.signUp.verifications.sendEmailCode());
    } else {
      throwIfFutureError(await c.signIn.mfa.sendEmailCode());
    }
  }, []);

  const cancelVerification = useCallback(() => {
    const c = getClerkApisSnapshot();
    void c?.signUp?.reset().catch(() => undefined);
    void c?.signIn?.reset().catch(() => undefined);
    setPendingVerification(null);
  }, []);

  const sendPhoneOtp = useCallback(async (phone: string): Promise<void> => {
    const c = requireClerkApis(clerkAvailableRef.current);
    assertPhoneCapable(c);
    const phoneNumber = normalizePhone(phone);
    await c.signIn.reset();
    await c.signUp.reset();
    // Existing user? Passwordless sign-in sends the SMS on sendCode. Thrown
    // errors and { error } results share the same code inspection below.
    let sendErr: unknown = null;
    try {
      const res = await c.signIn.phoneCode.sendCode({ phoneNumber });
      sendErr = res.error;
    } catch (e) {
      sendErr = e;
    }
    if (!sendErr) {
      setPendingVerification({ mode: 'phone-signin', identifier: phoneNumber });
      return;
    }
    // Unknown number → provision via sign-up (isTransferable is the
    // documented signal; the form_identifier_not_found code is the belt).
    // Anything else fails closed with Clerk's own message.
    const transferable = c.signIn.isTransferable === true;
    if (!transferable && !clerkCodes(sendErr).includes('form_identifier_not_found')) {
      throw new Error(clerkMessage(sendErr));
    }
    // New number — provision via sign-up, then send the SMS.
    throwIfFutureError(await c.signUp.create({ phoneNumber }));
    throwIfFutureError(await c.signUp.verifications.sendPhoneCode());
    setPendingVerification({ mode: 'phone-signup', identifier: phoneNumber });
  }, []);

  const verifyPhoneOtp = useCallback(
    async (phone: string, token: string): Promise<void> => {
      void phone;
      const c = requireClerkApis(clerkAvailableRef.current);
      assertPhoneCapable(c);
      const clean = token.trim();
      const mode = pendingRef.current?.mode;
      if (mode === 'phone-signup') {
        throwIfFutureError(await c.signUp.verifications.verifyPhoneCode({ code: clean }), t('auth.verifyFailed'));
        if (c.signUp.status !== 'complete') {
          throw new Error(t('auth.verifyFailed'));
        }
        await finalizeResource(c.signUp);
      } else {
        throwIfFutureError(await c.signIn.phoneCode.verifyCode({ code: clean }), t('auth.verifyFailed'));
        if (c.signIn.status !== 'complete') {
          throw new Error(t('auth.verifyFailed'));
        }
        await finalizeResource(c.signIn);
      }
      setPendingVerification(null);
      await syncSignedIn();
    },
    [syncSignedIn],
  );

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
      signIn,
      signUp,
      sendPhoneOtp,
      verifyPhoneOtp,
      signOut,
      refreshMe,
      getToken,
      pendingVerification,
      verifyEmailCode,
      resendEmailCode,
      cancelVerification,
    }),
    [user, loading, signIn, signUp, sendPhoneOtp, verifyPhoneOtp, signOut, refreshMe, getToken, pendingVerification, verifyEmailCode, resendEmailCode, cancelVerification],
  );

  return (
    <SessionContext.Provider value={value}>
      {children}
      {clerkAvailable ? <ClerkBridge /> : null}
    </SessionContext.Provider>
  );
}

export function useSession(): SessionState {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('useSession must be used within SessionProvider');
  return ctx;
}
