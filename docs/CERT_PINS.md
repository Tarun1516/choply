# Cert Pinning Configuration (docs/10 §6.1, C9 of missing.md)
#
# Mobile app ships with a TLS pin set for the API + PowerSync endpoints.
# This file documents the algorithm + the rotation procedure. The actual pin
# values are bundled in apps/mobile/app.json (under `extra.certPins`) and
# loaded by an Expo config plugin at native-build time.
#
# Algorithm: SHA-256 of the SubjectPublicKeyInfo (SPKI) — the same value
# most browsers use for HPKP. We pin the API domain + PowerSync domain.
#
# Rotation procedure:
#   1. Add the new pin alongside the old (both in the `pins` array).
#   2. Ship a release; ≥80% of clients must update before rotating.
#   3. Remove the old pin; new release ships with the new pin only.
#   4. Operational: monitor pin-validation failures; the kill-switch is the
#      `extra.certPins.killSwitch: true` flag in app.json — the next OTA
#      update disables pinning entirely (degraded trust, not blocked).
#
# Test plan: see scripts/cert-pin.test.sh (to be added by SRE) — runs a
# connection that fails pinning and verifies the app surfaces a clear
# "secure connection failed" UI.

api:
  domain: api.choply.app
  pins:
    - sha256/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=  # primary
    - sha256/BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=  # backup
  enforceInProdOnly: true
  allowUserOverride: false  # do not let users disable pinning in v1

powersync:
  domain: ps.choply.app
  pins:
    - sha256/CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC=
  enforceInProdOnly: true

# Operational contacts:
#   • security@choply.app — report pin-related incidents
#   • release rotation cadence: every 12 months, or on key compromise
