#!/usr/bin/env bash
# extract-cert-pins.sh — derive SPKI SHA-256 pins for certificate pinning.
#
# Usage:
#   scripts/extract-cert-pins.sh <domain> [port] [servername]
#
# Example:
#   scripts/extract-cert-pins.sh api.<your-domain> 443 > /tmp/api-pins.txt
#
# For each certificate the server presents (leaf + chain), prints one line:
#   sha256/<base64-of-SPKI-sha256>
# Paste the leaf pin as `primary` and an intermediate/CA pin as `backup`
# into apps/mobile/app.json (`extra.certPins.<service>.pins`), following the
# rotation procedure in docs/CERT_PINS.md. Never commit real pins for a
# domain you do not control; placeholders stay until the prod domain is live.
set -euo pipefail

domain="${1:?usage: extract-cert-pins.sh <domain> [port] [servername]}"
port="${2:-443}"
servername="${3:-$domain}"

tmpdir="$(mktemp -d)"
trap 'rm -rf "$tmpdir"' EXIT

# -showcerts so intermediates are included; s_client exits non-zero on some
# TLS stacks even after a successful handshake, hence `|| true`.
openssl s_client -connect "${domain}:${port}" -servername "$servername" -showcerts </dev/null 2>/dev/null \
  | awk '/BEGIN CERTIFICATE/,/END CERTIFICATE/' >"$tmpdir/chain.pem" || true

if [ ! -s "$tmpdir/chain.pem" ]; then
  echo "error: no certificates retrieved from ${domain}:${port}" >&2
  exit 1
fi

# Split the chain into individual PEM files.
csplit -s -z -f "$tmpdir/cert-" "$tmpdir/chain.pem" '/-----BEGIN CERTIFICATE-----/' '{*}'
i=0
for cert in "$tmpdir"/cert-*; do
  [ -s "$cert" ] || continue
  if ! openssl x509 -in "$cert" -noout -subject >/dev/null 2>&1; then
    continue
  fi
  subject="$(openssl x509 -in "$cert" -noout -subject -nameopt RFC2253 2>/dev/null)"
  pin="$(openssl x509 -in "$cert" -pubkey -noout 2>/dev/null \
    | openssl pkey -pubin -outform der 2>/dev/null \
    | openssl dgst -sha256 -binary \
    | openssl base64)"
  i=$((i + 1))
  echo "# cert $i: $subject"
  echo "sha256/$pin"
done

if [ "$i" -eq 0 ]; then
  echo "error: could not parse any certificate from ${domain}:${port}" >&2
  exit 1
fi
