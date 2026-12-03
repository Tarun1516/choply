#!/usr/bin/env node
// Compute live SPKI pins and compare them with apps/mobile/app.json.
// Usage: node scripts/check-cert-pins.mjs [host]
// Exit 1 means the committed pins no longer match the served chain: refresh
// app.json before the next release (and before extra.certPinning.expiration).
import { connect } from 'node:tls';
import { createHash, X509Certificate } from 'node:crypto';
import { readFileSync } from 'node:fs';

const host = process.argv[2];
if (!host) {
  console.error('usage: node scripts/check-cert-pins.mjs <host>');
  process.exit(2);
}
const app = JSON.parse(readFileSync(new URL('../apps/mobile/app.json', import.meta.url), 'utf8'));
const cfg = app.expo?.extra?.certPinning;
if (!cfg) {
  console.error('[pins] no extra.certPinning in app.json');
  process.exit(1);
}
if (cfg.enabled !== true || !Array.isArray(cfg.pins) || cfg.pins.length === 0) {
  console.log('[pins] pinning is disabled in app.json; no pins to compare');
  process.exit(0);
}

const socket = connect({ host, port: 443, servername: host, rejectUnauthorized: true });
socket.setTimeout(10_000, () => socket.destroy(new Error('TLS timeout')));

socket.once('secureConnect', () => {
  const seen = new Set();
  let cert = socket.getPeerCertificate(true);
  const live = [];
  while (cert && cert.raw && !seen.has(cert.fingerprint256)) {
    seen.add(cert.fingerprint256);
    const x = new X509Certificate(cert.raw);
    const spki = x.publicKey.export({ type: 'spki', format: 'der' });
    live.push(`sha256/${createHash('sha256').update(spki).digest('base64')}`);
    cert = cert.issuerCertificate;
  }
  socket.end();
  const normalized = (p) => p.replace(/^sha256\//i, '');
  const liveSet = new Set(live.map(normalized));
  const matched = cfg.pins.filter((p) => liveSet.has(normalized(p)));
  console.log(`[pins] ${host} chain pins:`);
  for (const p of live) console.log(`  ${p}${matched.some((m) => normalized(m) === normalized(p)) ? '  (pinned)' : ''}`);
  if (matched.length === 0) {
    console.error('[pins] FAIL: no committed pin matches the live chain');
    process.exitCode = 1;
  } else {
    console.log(`[pins] OK: ${matched.length} committed pin(s) present in the live chain`);
  }
});

socket.once('error', (e) => {
  console.error(`[pins] TLS error: ${e.message}`);
  process.exitCode = 1;
});
