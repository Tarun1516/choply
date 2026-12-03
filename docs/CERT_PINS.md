# Certificate pinning — current state

## Not enabled: there is no API domain yet

The application is development-only. No custom domain is purchased or routed,
and the local API runs on `http://localhost:8790/v1`. Pinning is therefore
prepared but disabled: there is no stable production certificate to pin.

## Ready to enable

- `apps/mobile/plugins/withCertPinning.js` is a real Expo config plugin. It
  writes Android `network_security_config.xml`, sets
  `android:networkSecurityConfig` in the manifest, rejects cleartext by
  default, and allows only `localhost`/`10.0.2.2` for local development.
- `app.json → extra.certPinning` has `enabled: false`, empty hosts/pins, and a
  documented shape. The plugin is a no-op unless `enabled === true`.
- `scripts/check-cert-pins.mjs <host>` derives the live chain SPKI hashes and
  compares them with the committed pins. Exit 1 means the chain changed.
- `apps/mobile/__tests__/certPinningConfig.test.ts` guards that the config
  cannot accidentally ship enabled-but-unpinned.

## Enabling steps (after you own and route a domain)

1. Confirm `getent hosts api.<your-domain>` points at Cloudflare, and
   `curl -i https://api.<your-domain>/v1/health` returns the Hono health JSON.
2. Run `node scripts/check-cert-pins.mjs api.<your-domain>`; copy the leaf and
   intermediate hashes into `app.json` and set `enabled: true`.
3. Set an `expiration` (YYYY-MM-DD) before the leaf certificate expires. Android stops
   enforcing the pin-set after that time rather than failing open forever.
4. Rebuild: `npx expo prebuild --platform android --no-install`, then
   `./gradlew assembleRelease`.
5. On a real device (or an emulator with a proxy) verify a deliberately wrong
   pin fails closed. A pin config that never rejects is worse than none.

## iOS

There is no Info.plist equivalent to Android SPKI pinning. Real iOS pinning
needs a native `URLSessionDelegate` (or TrustKit) and a device test. It is not
faked here.

## Removed earlier fake implementation

The old `X-Cert-Pin` request header checked against `CERT_PIN_ALLOWLIST` was
security theatre: any client can send a header, and the values were
placeholders. It was removed.
