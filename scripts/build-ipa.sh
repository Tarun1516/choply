#!/usr/bin/env bash
# Build the production iOS IPA via Expo Application Services (EAS).
# Requires EXPO_TOKEN in env and an EAS project configured.
set -euo pipefail

if [ -z "${EXPO_TOKEN:-}" ]; then
  echo "EXPO_TOKEN is not set. Run: eas login" >&2
  exit 1
fi

if [ ! -f "apps/mobile/eas.json" ]; then
  echo "apps/mobile/eas.json not found" >&2
  exit 1
fi

cd apps/mobile
eas build --platform ios --non-interactive --profile production
