// SAML assertion validation tests (M6). Parsing + structural validation live
// in services/saml.ts: base64 and deflate+base64 decoding, Issuer/Assertion/
// AttributeStatement extraction, time-window checks, and the signature-
// presence gate. Unsigned acceptance exists ONLY behind
// ALLOW_UNSIGNED_SAML_FOR_TESTS=1 — the production path rejects unsigned
// assertions, and signed assertions without SAML_IDP_CERT fail closed with
// SAML_NOT_CONFIGURED (never a bypass, never a hardcoded cert).
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { deflateRawSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Hono } from 'hono';
const __dirname = dirname(fileURLToPath(import.meta.url));
import type { Env } from '../env';
import { validateSamlAssertion, decodeSamlResponse } from '../services/saml';
import { samlRoutes } from '../routes/saml';
import { sendError, ApiError, err } from '../middleware/errors';

function b64(s: string): string {
  return Buffer.from(s, 'utf8').toString('base64');
}

function b64deflate(s: string): string {
  return deflateRawSync(Buffer.from(s, 'utf8')).toString('base64');
}

const SAMPLE_XML = `<?xml version="1.0" encoding="UTF-8"?>
<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol"
                xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion">
  <saml:Issuer>https://idp.acme.example/sso</saml:Issuer>
  <saml:Assertion>
    <saml:Issuer>https://idp.acme.example/sso</saml:Issuer>
    <saml:Subject>
      <saml:NameID Format="urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress">chef@acme.example</saml:NameID>
    </saml:Subject>
    <saml:AttributeStatement>
      <saml:Attribute Name="email">
        <saml:AttributeValue xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:type="xs:string">chef@acme.example</saml:AttributeValue>
      </saml:Attribute>
      <saml:Attribute Name="displayName">
        <saml:AttributeValue>Chef Acme</saml:AttributeValue>
      </saml:Attribute>
      <saml:Attribute Name="department">
        <saml:AttributeValue>kitchen</saml:AttributeValue>
      </saml:Attribute>
    </saml:AttributeStatement>
  </saml:Assertion>
</samlp:Response>`;

const SIGNED_XML = SAMPLE_XML.replace(
  '<saml:Assertion>',
  '<saml:Assertion><ds:Signature xmlns:ds="http://www.w3.org/2000/09/xmldsig#"><ds:SignedInfo/></ds:Signature>',
);

const prevAllow = process.env.ALLOW_UNSIGNED_SAML_FOR_TESTS;
const prevCert = process.env.SAML_IDP_CERT;

beforeEach(() => {
  process.env.ALLOW_UNSIGNED_SAML_FOR_TESTS = '1';
  delete process.env.SAML_IDP_CERT;
});

afterEach(() => {
  if (prevAllow === undefined) delete process.env.ALLOW_UNSIGNED_SAML_FOR_TESTS;
  else process.env.ALLOW_UNSIGNED_SAML_FOR_TESTS = prevAllow;
  if (prevCert === undefined) delete process.env.SAML_IDP_CERT;
  else process.env.SAML_IDP_CERT = prevCert;
});

describe('validateSamlAssertion', () => {
  it('extracts email + attributes from a typical SAML 2.0 response', () => {
    const result = validateSamlAssertion('acme', b64(SAMPLE_XML));
    expect(result.email).toBe('chef@acme.example');
    expect(result.org).toBe('acme');
    expect(result.attributes.email).toBe('chef@acme.example');
    expect(result.attributes.displayName).toBe('Chef Acme');
    expect(result.attributes.department).toBe('kitchen');
    expect(result.issuer).toBe('https://idp.acme.example/sso');
    expect(result.nameId).toBe('chef@acme.example');
  });

  it('falls back to NameID when no email Attribute is present', () => {
    const xml = SAMPLE_XML.replace(/<saml:Attribute Name="email">[\s\S]*?<\/saml:Attribute>/, '');
    const result = validateSamlAssertion('acme', b64(xml));
    expect(result.email).toBe('chef@acme.example');
  });

  it('rejects XML Signature Wrapping: more than one Assertion', () => {
    const evil = SAMPLE_XML.replace(
      '<saml:Assertion>',
      '<saml:Assertion><saml:Subject><saml:NameID>admin@victim.example</saml:NameID></saml:Subject></saml:Assertion><saml:Assertion>',
    );
    expect(() => validateSamlAssertion('acme', b64(evil))).toThrow(/multiple Assertions/);
  });

  it('reads claims only from the single Assertion, never a NameID outside it', () => {
    const xml = SAMPLE_XML
      .replace(/<saml:Attribute Name="email">[\s\S]*?<\/saml:Attribute>/, '')
      .replace(
        '<saml:Assertion>',
        '<saml:NameID>admin@victim.example</saml:NameID><saml:Assertion>',
      );
    const result = validateSamlAssertion('acme', b64(xml));
    expect(result.email).toBe('chef@acme.example');
    expect(result.nameId).toBe('chef@acme.example');
  });

  it('rejects a DTD/entity declaration (XXE)', () => {
    expect(() => validateSamlAssertion('acme', b64('<!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]>' + SAMPLE_XML)))
      .toThrow(/must not contain a DTD/);
  });

  it('enforces the configured IdP entity id', () => {
    expect(() => validateSamlAssertion('acme', b64(SAMPLE_XML), { expectedIssuer: 'https://other.example' }))
      .toThrow(/Issuer does not match/);
  });

  it('rejects an empty payload', () => {
    expect(() => validateSamlAssertion('acme', '')).toThrow(/samlResponse is required/);
  });

  it('rejects a base64 payload that is not an assertion', () => {
    const fake = b64('<?xml version="1.0"?><html><body>not saml</body></html>');
    expect(() => validateSamlAssertion('acme', fake)).toThrow(/missing an Assertion element/);
  });

  it('rejects an assertion without a valid email', () => {
    const noEmail = SAMPLE_XML.replace(/<saml:Attribute Name="email">[\s\S]*?<\/saml:Attribute>/, '').replace(/<saml:NameID[^>]*>[^<]+<\/saml:NameID>/, '');
    expect(() => validateSamlAssertion('acme', b64(noEmail))).toThrow(/missing a valid email attribute/);
  });

  it('requires the org argument', () => {
    expect(() => validateSamlAssertion('', b64(SAMPLE_XML))).toThrow(/org is required/);
  });

  it('normalizes the email to lowercase', () => {
    const xml = SAMPLE_XML.replace('chef@acme.example', 'Chef@ACME.example');
    const result = validateSamlAssertion('acme', b64(xml));
    expect(result.email).toBe('chef@acme.example');
  });

  it('decodes Redirect-binding deflate+base64 payloads', () => {
    const result = validateSamlAssertion('acme', b64deflate(SAMPLE_XML));
    expect(result.email).toBe('chef@acme.example');
    expect(decodeSamlResponse(b64deflate(SAMPLE_XML))).toContain('<saml:Assertion');
  });

  it('accepts an assertion inside its Conditions time window', () => {
    const now = new Date();
    const nb = new Date(now.getTime() - 60_000).toISOString();
    const noa = new Date(now.getTime() + 300_000).toISOString();
    const xml = SAMPLE_XML.replace(
      '<saml:Assertion>',
      `<saml:Assertion><saml:Conditions NotBefore="${nb}" NotOnOrAfter="${noa}"/>`,
    );
    const result = validateSamlAssertion('acme', b64(xml), { now });
    expect(result.email).toBe('chef@acme.example');
    expect(result.notOnOrAfter).toBe(noa);
  });

  it('rejects an expired assertion (Conditions NotOnOrAfter in the past)', () => {
    const now = new Date('2026-09-07T12:00:00Z');
    const xml = SAMPLE_XML.replace(
      '<saml:Assertion>',
      '<saml:Assertion><saml:Conditions NotBefore="2026-09-07T10:00:00Z" NotOnOrAfter="2026-09-07T11:00:00Z"/>',
    );
    expect(() => validateSamlAssertion('acme', b64(xml), { now })).toThrow(/expired/);
  });

  it('rejects a not-yet-valid assertion (Conditions NotBefore in the future)', () => {
    const now = new Date('2026-09-07T12:00:00Z');
    const xml = SAMPLE_XML.replace(
      '<saml:Assertion>',
      '<saml:Assertion><saml:Conditions NotBefore="2026-09-07T13:00:00Z" NotOnOrAfter="2026-09-07T14:00:00Z"/>',
    );
    expect(() => validateSamlAssertion('acme', b64(xml), { now })).toThrow(/not yet valid/);
  });

  it('rejects an expired SubjectConfirmationData window', () => {
    const now = new Date('2026-09-07T12:00:00Z');
    const xml = SAMPLE_XML.replace(
      '<saml:NameID Format="urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress">chef@acme.example</saml:NameID>',
      '<saml:NameID Format="urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress">chef@acme.example</saml:NameID>' +
        '<saml:SubjectConfirmation Method="urn:oasis:names:tc:SAML:2.0:cm:bearer">' +
        '<saml:SubjectConfirmationData NotOnOrAfter="2026-09-07T11:00:00Z"/></saml:SubjectConfirmation>',
    );
    expect(() => validateSamlAssertion('acme', b64(xml), { now })).toThrow(/expired/);
  });

  it('rejects unsigned assertions in the production path (gate unset)', () => {
    expect(() => validateSamlAssertion('acme', b64(SAMPLE_XML), { allowUnsigned: false })).toThrow(
      /not signed/,
    );
  });

  it('fails closed with SAML_NOT_CONFIGURED when signed but no IdP cert is set', () => {
    expect(() => validateSamlAssertion('acme', b64(SIGNED_XML))).toThrow(/SAML_NOT_CONFIGURED/);
  });

  it('parses a signed assertion structurally once the IdP cert is configured', () => {
    const signedXml = readFileSync(
      join(__dirname, 'fixtures', 'signed-assertion.xml'),
      'utf8',
    );
    const certPem = readFileSync(join(__dirname, 'fixtures', 'cert.pem'), 'utf8');
    const result = validateSamlAssertion('acme', b64(signedXml), { idpCert: certPem });
    expect(result.email).toBe('chef@acme.example');
    expect(result.signaturePresent).toBe(true);
  });

  it('rejects a signature that does not verify against the IdP cert', () => {
    const signedXml = readFileSync(
      join(__dirname, 'fixtures', 'signed-assertion.xml'),
      'utf8',
    ).replace('chef@acme.example', 'mallory@acme.example');
    const certPem = readFileSync(join(__dirname, 'fixtures', 'cert.pem'), 'utf8');
    expect(() => validateSamlAssertion('acme', b64(signedXml), { idpCert: certPem })).toThrow(
      /signature verification failed/,
    );
  });

  it('never hardcodes a certificate (no PEM in the validator source)', async () => {
    const { readFileSync } = await import('node:fs');
    const { fileURLToPath } = await import('node:url');
    const { dirname, join } = await import('node:path');
    const here = dirname(fileURLToPath(import.meta.url));
    const src = readFileSync(join(here, '..', 'services', 'saml.ts'), 'utf8');
    expect(src).not.toMatch(/BEGIN CERTIFICATE/);
  });
});

describe('samlRoutes callback/initiate (prod path honesty)', () => {
  function buildApp(env: Record<string, string | undefined>) {
    const app = new Hono<{ Bindings: Env }>();
    app.route('/v1/sso', samlRoutes);
    app.onError((e, c) => (e instanceof ApiError ? sendError(c, e) : sendError(c, err.internal())));
    const fullEnv = {
      R2_PUBLIC_BASE: 'https://r2.example',
      ...env,
    } as unknown as Env;
    return { app, fullEnv };
  }

  it('initiate fails closed with SAML_NOT_CONFIGURED when the IdP URL is missing', async () => {
    const { app, fullEnv } = buildApp({});
    const res = await app.request('/v1/sso/saml/initiate?org=acme', {}, fullEnv);
    expect(res.status).toBe(502);
    expect(((await res.json()) as Record<string, any>).error.message).toContain('SAML_NOT_CONFIGURED');
  });

  it('initiate returns IdP metadata once SAML_IDP_SSO_URL is configured', async () => {
    const { app, fullEnv } = buildApp({ SAML_IDP_SSO_URL: 'https://idp.acme.example/sso' });
    const res = await app.request('/v1/sso/saml/initiate?org=acme', {}, fullEnv);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, string>;
    expect(body.ssoUrl).toBe('https://idp.acme.example/sso');
    expect(body.org).toBe('acme');
  });

  it('callback rejects unsigned assertions in the prod path (no bypass)', async () => {
    const saved = process.env.ALLOW_UNSIGNED_SAML_FOR_TESTS;
    delete process.env.ALLOW_UNSIGNED_SAML_FOR_TESTS;
    try {
      const { app, fullEnv } = buildApp({});
      const res = await app.request(
        '/v1/sso/saml/callback',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ SAMLResponse: b64(SAMPLE_XML), org: 'acme' }),
        },
        fullEnv,
      );
      expect(res.status).toBe(400);
    } finally {
      if (saved !== undefined) process.env.ALLOW_UNSIGNED_SAML_FOR_TESTS = saved;
    }
  });

  it('callback accepts the synthetic unsigned assertion only with the test gate', async () => {
    const { app, fullEnv } = buildApp({ ALLOW_UNSIGNED_SAML_FOR_TESTS: '1' });
    const res = await app.request(
      '/v1/sso/saml/callback',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ SAMLResponse: b64(SAMPLE_XML), org: 'acme' }),
      },
      fullEnv,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.email).toBe('chef@acme.example');
    expect(body.signatureVerified).toBe(false);
  });

  it('callback rejects a replayed signed assertion (one-time ID guard)', async () => {
    const signedXml = readFileSync(join(__dirname, 'fixtures', 'signed-assertion.xml'), 'utf8');
    const certPem = readFileSync(join(__dirname, 'fixtures', 'cert.pem'), 'utf8');
    const store = new Map<string, string>();
    const kv = {
      async get(key: string) { return store.get(key) ?? null; },
      async put(key: string, value: string) { store.set(key, value); },
    };
    const { app, fullEnv } = buildApp({ SAML_IDP_CERT: certPem, IDEMPOTENCY_KV: kv as never });
    const body = JSON.stringify({ SAMLResponse: b64(signedXml), org: 'acme' });
    const first = await app.request('/v1/sso/saml/callback', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body,
    }, fullEnv);
    expect(first.status).toBe(200);
    const second = await app.request('/v1/sso/saml/callback', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body,
    }, fullEnv);
    expect(second.status).toBe(400);
    expect(((await second.json()) as Record<string, any>).error.message).toContain('already been used');
  });

  it('callback returns SAML_NOT_CONFIGURED for signed assertions without a cert', async () => {
    const { app, fullEnv } = buildApp({ ALLOW_UNSIGNED_SAML_FOR_TESTS: '1' });
    const res = await app.request(
      '/v1/sso/saml/callback',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ SAMLResponse: b64(SIGNED_XML), org: 'acme' }),
      },
      fullEnv,
    );
    expect(res.status).toBe(502);
    expect(((await res.json()) as Record<string, any>).error.message).toContain('SAML_NOT_CONFIGURED');
  });
});
