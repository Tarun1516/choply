// Dynamic Expo config on top of app.json (which stays the declarative base).
//
// Why: Maestro flows (.maestro/*.yaml) and CI target `app.choply.staging`, but
// store builds must be `app.choply`. Variants are selected with the
// APP_VARIANT env var (set by eas.json build profiles), so one source tree
// produces a side-by-side installable staging dev client without touching
// app.json — and app.json remains valid for tools that don't load configs.
import type { ConfigContext, ExpoConfig } from 'expo/config';
import base from './app.json';

const VARIANT = (process.env.APP_VARIANT ?? 'production').trim().toLowerCase();
const IS_STAGING = VARIANT === 'staging';

const cfg = base.expo as Record<string, any>;

const config: Partial<ExpoConfig> = {
  ...cfg,
  name: IS_STAGING ? 'Choply (staging)' : cfg.name,
  slug: IS_STAGING ? 'choply-staging' : cfg.slug,
  // Staging talks to the staging API/worker unless overridden per build.
  extra: {
    ...(cfg.extra ?? {}),
    appVariant: VARIANT,
  },
  ios: {
    ...cfg.ios,
    bundleIdentifier: IS_STAGING ? 'app.choply.staging' : cfg.ios?.bundleIdentifier,
  },
  android: {
    ...cfg.android,
    package: IS_STAGING ? 'app.choply.staging' : cfg.android?.package,
  },
};

export default ({ config: _ }: ConfigContext): ExpoConfig => config as ExpoConfig;
