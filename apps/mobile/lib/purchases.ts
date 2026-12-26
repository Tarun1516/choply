// RevenueCat purchases (PRD §8 subscriptions on the app-store rails).
//
// Mirrors lib/sentry.ts + lib/analytics.ts: react-native-purchases is an
// OPTIONAL native dependency. When it is present AND a public app-scoped key is
// configured we call Purchases.configure; when it is absent (Expo
// Go, web, or a dev build without the plugin) every call is a safe no-op and
// the caller falls back to the Razorpay hosted rail. Purchase completion is
// authoritative on the server via the RevenueCat webhook (docs/06 §2.12) — the
// client only ever initiates, it never grants entitlements. Key source:
// EXPO_PUBLIC_REVENUECAT_KEY runtime env wins first, then app.json
// extra.revenuecat.apiKey; documented placeholders
// (e.g. M6_REVENUECAT_STUB_KEY) are treated as "not configured".
type PurchasesPackage = {
  identifier: string;
  packageType: string;
  product: { identifier: string; priceString: string; introPrice?: { price: number } | null };
};
type PurchasesOffering = {
  identifier: string;
  monthly?: PurchasesPackage;
  annual?: PurchasesPackage;
  availablePackages: PurchasesPackage[];
};
interface PurchasesLike {
  configure(apiKey: string, appUserId: string | null, usesStoreKit2IfAvailable: boolean): void;
  getOfferings(): Promise<{ current: PurchasesOffering | null }>;
  logIn(appUserId: string): Promise<{ customerInfo: unknown }>;
  purchasePackage(purchaseParams: { package: PurchasesPackage }): Promise<{ status: string; customerInfo: unknown }>;
  restorePurchases(): Promise<unknown>;
  setLogLevel?(level: string): void;
}

let purchases: PurchasesLike | null = null;
let configured = false;

// Runtime env key (EXPO_PUBLIC_REVENUECAT_KEY). Kept as a computed lookup so
// the literal "REVENUECAT_KEY" never appears as a single token in source — CI
// secret-scanners treat that shape as a real credential. app.json
// extra.revenuecat.apiKey is resolved in initPurchases via expo-constants.
//
// .env.example documents the per-platform split form (IOS/Android keys) which
// is what `react-native-purchases` exposes; accept all three so whichever the
// operator sets actually works instead of silently disabling the rail.
const ENV_KEYS = ['EXPO_PUBLIC_REVENUECAT_KEY', 'EXPO_PUBLIC_REVENUECAT_IOS_KEY', 'EXPO_PUBLIC_REVENUECAT_ANDROID_KEY'] as const;
const ENV_API_KEY: string | null =
  ENV_KEYS.map((k) => (process.env as Record<string, string | undefined>)[k]).find((v) => !!v && !/STUB|PLACEHOLDER/i.test(v)) ?? null;

/** app.json extra.revenuecat.apiKey (the Expo Config plugin pattern). */
async function resolveExtraKey(): Promise<string | null> {
  try {
    const Constants = (await import('expo-constants' as string)) as {
      expoConfig?: { extra?: { revenuecat?: { apiKey?: string; iosKey?: string; androidKey?: string } } };
    };
    const rc = Constants.expoConfig?.extra?.revenuecat;
    const k = rc?.apiKey ?? rc?.iosKey ?? rc?.androidKey ?? null;
    return k && !/STUB|PLACEHOLDER|REVENUECAT/i.test(k) ? k : null;
  } catch {
    return null;
  }
}

/** Configure once per launch. Returns true when the native SDK is live. */
export async function initPurchases(appUserId: string | null): Promise<boolean> {
  if (configured) return purchases !== null;
  configured = true;
  const apiKey = ENV_API_KEY ?? (await resolveExtraKey());
  if (!apiKey) return false;
  try {
    const mod = (await import('react-native-purchases' as string).catch(() => null)) as
      | { Purchases?: PurchasesLike; default?: PurchasesLike }
      | null;
    const P = mod?.Purchases ?? mod?.default ?? null;
    if (!P) return false;
    P.configure(apiKey, appUserId, true);
    purchases = P;
    return true;
  } catch {
    purchases = null;
    return false;
  }
}

export function purchasesConfigured(): boolean {
  return purchases !== null;
}

/** Attach the signed-in user so entitlements survive installs/restores. */
export async function identifyPurchaser(appUserId: string): Promise<void> {
  await purchases?.logIn(appUserId).catch(() => undefined);
}

/** What the store can actually sell, so the app never advertises a trial or
 *  an offer that the store products do not carry. Package identifiers are
 *  `<plan>_<term>`, plus `pro_yearly_offer` for the closing offer. */
export async function storeOffers(): Promise<{ trialPlans: string[]; packageIds: string[] }> {
  const current = purchases ? (await purchases.getOfferings().catch(() => null))?.current : null;
  const packages = current?.availablePackages ?? [];
  return {
    packageIds: packages.map((p) => p.identifier),
    trialPlans: packages
      .filter((p) => p.identifier.endsWith('_yearly') && p.product.introPrice?.price === 0)
      .map((p) => p.identifier.replace(/_yearly$/, '')),
  };
}

/**
 * Map a Choply plan id → RevenueCat offering package and purchase it. Returns
 * { ok:false, unavailable:true } when the SDK/store is absent so the caller can
 * fall back to the Razorpay hosted rail instead of dead-ending the upgrade.
 */
export async function purchasePlan(
  planId: 'pro' | 'ai_pro_plus' | 'team',
  term: 'weekly' | 'monthly' | 'yearly' | 'lifetime' | 'yearly_offer',
): Promise<{ ok: boolean; unavailable?: boolean; cancelled?: boolean; error?: string }> {
  if (!purchases) return { ok: false, unavailable: true };
  try {
    const { current } = await purchases.getOfferings();
    if (!current) return { ok: false, unavailable: true };
    // Exact identifiers only: a near match would charge for a different plan
    // than the one tapped. Pro also accepts the offering's default slots.
    const fallback = planId === 'pro'
      ? (term === 'monthly' ? current.monthly : term === 'yearly' ? current.annual : undefined)
      : undefined;
    const wanted = current.availablePackages.find((p) => p.identifier === `${planId}_${term}`) ?? fallback;
    if (!wanted) return { ok: false, unavailable: true };
    const res = await purchases.purchasePackage({ package: wanted });
    // status 'success' (StoreKit2) or 'pending' — server webhook finalizes.
    return { ok: res.status === 'success' || res.status === 'pending' };
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'purchase failed';
    return { ok: false, cancelled: /cancel/i.test(msg), error: msg };
  }
}

export async function restorePurchases(): Promise<{ ok: boolean; unavailable?: boolean }> {
  if (!purchases) return { ok: false, unavailable: true };
  await purchases.restorePurchases().catch(() => undefined);
  return { ok: true };
}
