# Dependency security overrides

**Date:** 3 December 2026
**Scanner:** OSV-Scanner 2.7.1 against the final `pnpm-lock.yaml`
**Result:** 0 critical, **0 high**, 13 moderate, 9 low.

## Why overrides instead of direct upgrades

Most of the high advisories came from transitive build tooling (Expo CLI,
Metro, ESLint, Socket.IO tooling). The direct packages either do not expose a
safe version in their current major, or a major upgrade would force an Expo/RN
upgrade that is outside this change. `pnpm.overrides` lets the safe patch be
selected without changing the app's direct dependency ranges.

`brace-expansion` is version-scoped because minimatch v3 (used by ESLint)
requires the v1/v2 API, while Expo's glob/minimatch v10 uses v5. A blanket
override would break ESLint. The range selectors pin each consumer to the
first patched release in its own major.

## High advisories fixed

| Package | Was | Now | Advisories | Why safe |
|---|---|---|---|---|
| `brace-expansion` | 5.0.9 | 5.0.12; 2.1.7 for v1 consumers | GHSA-6j4f-fj2g-mc7p, GHSA-qhr7-859c-m2p7 | DoS recursion fixes; range-scoped |
| `compression` | 1.8.1 | 1.8.2 | GHSA-vc2v-76pw-4v95 | Memory-leak fix; patch |
| `decode-uri-component` | 0.2.2 | 0.5.1 | GHSA-qr28-fpjm-wq7f | DoS fix; query-string API unchanged |
| `engine.io` | 6.5.5 | 6.6.13 | GHSA-gr94-w7qr-f4j3, GHSA-r635-g3xr-vw7x, GHSA-v775-f652-7rv6 | Socket.IO patch line |
| `image-size` | 1.2.1 | 2.3.0 | GHSA-5p2g-fcmc-qvqq, GHSA-w3rx-r6r6-pgpr | Infinite-loop fixes; Metro bundle verified |
| `js-yaml` | 4.3.1 | 4.3.2 | GHSA-2883-xcg3-v3hh | CPU-limit fix; patch |
| `nanoid` | 3.3.8 | 3.3.20 | GHSA-28wg-ghj8-5hjv, GHSA-2v37-7h3g-55p8, GHSA-xwg4-73v4-xw9w | Patch line |
| `node-forge` | 1.4.0 | 1.4.4 | 8 advisories (signature forgery, X.509, TLS DoS, ASN.1) | Patch line; Expo code-signing tested |
| `source-map-js` | 1.2.1 | 1.3.0 | GHSA-68fv-2mgg-jv7q | Event-loop DoS fix |
| `systeminformation` | 5.33.1 | 5.33.31 | GHSA-3f7j-7jwc-fxfj | Windows command-injection fix |

`node-forge` alone accounted for 8 of the 23 high advisories. It is used by
`@expo/cli` and `@expo/code-signing-certificates`, both build-time dependencies;
it is not imported by the API or mobile runtime.

## Remaining moderate and low advisories

These are **not** high/critical and are confined to development/build tooling:

| Package | Severity | Advisory | Used by |
|---|---|---|---|
| `esbuild` 0.18.20 | Moderate | GHSA-67mh-4wv8-2f99 (dev server request read) | Expo CLI / tooling; not the production API |
| `fast-copy` 4.0.4 | Moderate | GHSA-jggr-w7fw-pc2j (deep-copy stack) | Build tooling |
| `glob` 13.0.6 | Moderate | GHSA-3g3m-2fjr-6pw4, GHSA-qxr8-q827-836c | Expo config/CLI |
| `minimatch` 10.2.6 | Moderate | GHSA-c859-jr93-m5j4, GHSA-g3hv-75wg-m249 | Expo CLI |
| `postcss-selector-parser` 6.1.4 | Moderate | GHSA-rj75-hqrm-r3gf | Tailwind/PostCSS build |
| `stream-json` 1.9.1 | Moderate | GHSA-528h-pc64-c93x, GHSA-hqr4-qq8f-hg3x, GHSA-mjw6-4jj6-33hc | Expo/EAS tooling |
| `terser` 5.50.0 | Moderate | GHSA-6jpm-p5cq-9q44 | Vite build |
| `uuid` 7.0.3 / 8.3.2 | Moderate | GHSA-w5hq-g745-h8pq | Expo/CLI tooling |
| 9 low advisories | Low | various | dev/build |

Why not override them now: the safe versions are major bumps (`glob` 14,
`minimatch` 11, `stream-json` 3, `uuid` 11) and the consumers are Expo CLI
internals. Forcing them without testing an Expo prebuild/start is more likely to
break the build than to reduce realistic risk. They stay tracked; re-run OSV on
every dependency update.

## Verification commands

```bash
# Frozen install must still pass
HOME=/home/tarun/choply/.pnpm-home PNPM_HOME=/home/tarun/choply/.pnpm-home \
XDG_DATA_HOME=/home/tarun/choply/.pnpm-home/share \
XDG_CACHE_HOME=/home/tarun/choply/.pnpm-home/cache \
XDG_CONFIG_HOME=/home/tarun/choply/.pnpm-home/config \
npm_config_store_dir=/home/tarun/choply/.pnpm-store \
npm_config_cache=/home/tarun/choply/.npm-cache \
NPM_CONFIG_CACHE=/home/tarun/choply/.npm-cache \
npx --yes pnpm@9.12.0 install --frozen-lockfile

# Rescan
.tools/osv-scanner scan source -L pnpm-lock.yaml --format json \
  --output-file .security-osv-v9.json

# Assert 0 high
python3 - <<'PY'
import json
j = json.load(open('.security-osv-v9.json'))
high = [p for r in j.get('results', []) for p in r.get('packages', [])
        if any(v.get('database_specific', {}).get('severity') == 'HIGH'
               for v in p.get('vulnerabilities', []))]
print('high packages:', len(high))
raise SystemExit(1 if high else 0)
PY
```

Current result: `high packages: 0`.
