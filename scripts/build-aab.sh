#!/usr/bin/env bash
# Build the production Android AAB via Expo Application Services (EAS).
set -euo pipefail

if [ -z "${EXPO_TOKEN:-}" ]; then
  echo "EXPO_TOKEN is not set. Run: eas login" >&2
  exit 1
fi

cd apps/mobile
eas build --platform android --non-interactive --profile production
