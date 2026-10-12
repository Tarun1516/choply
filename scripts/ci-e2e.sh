#!/usr/bin/env bash
# CI end-to-end smoke: typecheck, test, vault guard, i18n parity.
# Exits 0 on success, 1 on any failure. Runs at the repo root.
set -euo pipefail

echo "==> pnpm -r typecheck"
pnpm -r typecheck

echo "==> pnpm -r test"
pnpm -r test

echo "==> pnpm --filter @choply/shared gen:i18n"
pnpm --filter @choply/shared gen:i18n

echo "==> verify vault no-plaintext"
pnpm exec tsx scripts/verify-vault-no-plaintext.ts

echo "==> pnpm audit (skip on --skip-audit)"
if [ "${SKIP_AUDIT:-0}" != "1" ]; then
  pnpm audit --prod || echo "audit warnings above (non-blocking)"
fi

echo "CI E2E OK"
