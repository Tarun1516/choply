// SAML 2.0 Response parsing + structural validation (M6, FR-7.5).
//
// What this module does (real, no network):
//   - Decodes the `SAMLResponse` value from the HTTP-POST binding (base64 of
//     the XML) and from the HTTP-Redirect binding (raw-deflate + base64).
//   - Extracts Issuer / Assertion / AttributeStatement (email + org claims).
//   - Enforces time-window conditions (Conditions NotBefore/NotOnOrAfter,
//     SubjectConfirmationData NotOnOrAfter) with clock skew.
//   - Enforces signature presence: unsigned assertions are rejected in the
//     production path. Acceptance of unsigned assertions exists ONLY for unit
//     tests and is gated behind `ALLOW_UNSIGNED_SAML_FOR_TESTS=1`.
//
// XML-DSig verification is real: `verifySamlSignature` canonicalizes SignedInfo
// and checks the referenced Assertion digest with `xml-crypto` against the PEM in
// `SAML_IDP_CERT`. A missing cert surfaces as `SAML_NOT_CONFIGURED`
// (PROVIDER_ERROR envelope) rather than accepting an unverified assertion.
//
// Dependency note: `@xmldom/xmldom` 0.9 requires an explicit mimeType on
// `parseFromString`; xml-crypto 6.4.0 omits it, so this repo carries a small
// pnpm patch (patches/xml-crypto@6.4.0.patch) adding "text/xml". The 1 MB cap
// and DTD/ENTITY rejection mitigate
// the known 0.8.x parser advisories; see docs/qa/SECURITY-AUDIT.md (O-03).
import { inflateRawSync } from 'node:zlib';
import { SignedXml } from 'xml-crypto';
import { DOMParser, XMLSerializer, type Element as XmlElement } from '@xmldom/xmldom';
import { err } from '../middleware/errors';

/** Real XML-DSig verification: canonicalize + RSA/ECDSA verify over
 *  SignedInfo, with the referenced Assertion digest-checked. Supports both
 *  Response-level and Assertion-level signatures (SAML allows either). */
export function verifySamlSignature(xml: string, idpCertPem: string): boolean {
  try {
    const doc = new DOMParser().parseFromString(xml, 'text/xml');
    const sigNodes = doc.getElementsByTagNameNS(
      'http://www.w3.org/2000/09/xmldsig#',
      'Signature',
    );
    for (let i = 0; i < sigNodes.length; i++) {
      try {
        const node = sigNodes[i];
        if (!node) continue;
        const signedXml = new SignedXml({ publicCert: idpCertPem });
        signedXml.loadSignature(node);
        if (signedXml.checkSignature(xml)) return true;
      } catch {
        /* try next candidate */
      }
    }
    return false;
  } catch {
    return false;
  }
}

export interface SamlValidationResult {
  email: string;
  attributes: Record<string, string>;
  nameId?: string;
  issuer?: string;
  org: string;
  /** Organization claim carried inside the assertion, when the IdP sends one. */
  orgClaim?: string;
  /** True when a `<{ds:}Signature>` element is present on Response/Assertion. */
  signaturePresent: boolean;
  /** Earliest expiry seen on the assertion (Conditions / SubjectConfirmation). */
  notOnOrAfter?: string;
  sessionIndex?: string;
  /** Assertion ID; one-time replay guard at the callback when present. */
  assertionId?: string;
}

export interface SamlValidationOptions {
  /** PEM of the IdP signing cert. Defaults to `SAML_IDP_CERT` env. */
  idpCert?: string | null;
  /** Test-only bypass for unsigned assertions. Defaults to env gate. */
  allowUnsigned?: boolean;
  /** Clock override for tests. */
  now?: Date;
  /** Expected audience (SP entity id). When set, enforced when present. */
  expectedAudience?: string;
  /** Expected IdP entity id. Defaults to `SAML_IDP_ENTITY_ID` when set. */
  expectedIssuer?: string;
  /** Allowed clock skew in seconds (default 300). */
  maxClockSkewSec?: number;
}

const ATTR_RE = /<saml:Attribute\s+(?:[^>]*?\s)?Name="([^"]+)"[^>]*>([\s\S]*?)<\/saml:Attribute>/g;
const TAG_RE = (tag: string) => new RegExp(`<saml:${tag}[^>]*>([\\s\\S]*?)<\\/saml:${tag}>`);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SIG_RE = /<(?:ds:)?Signature[\s>]/;
const CLOCK_SKEW_SEC = 300;

function unsignedAllowed(explicit?: boolean): boolean {
  if (explicit !== undefined) return explicit;
  return (process.env.ALLOW_UNSIGNED_SAML_FOR_TESTS ?? '') === '1';
}

function resolveCert(explicit?: string | null): string | null {
  if (explicit) return explicit;
  const fromEnv =
    process.env.SAML_IDP_CERT ?? process.env.SAML_IDP_CERTIFICATE ?? null;
  return fromEnv && fromEnv.trim().length > 0 ? fromEnv : null;
}

/**
 * Decode a SAMLResponse value. Supports POST binding (base64 XML) and
 * Redirect binding (raw-deflate + base64, URL-safe tolerant).
 */
export function decodeSamlResponse(samlResponseB64: string): string {
  const input = samlResponseB64.trim();
  if (!input) throw err.validation('samlResponse is required');
  // Be tolerant of form-encoded / URL-safe transports.
  let normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  try {
    normalized = decodeURIComponent(normalized);
  } catch {
    /* not percent-encoded — use as-is */
  }
  const pad = normalized.length % 4;
  if (pad === 2) normalized += '==';
  else if (pad === 3) normalized += '=';
  let raw: Buffer;
  try {
    raw = Buffer.from(normalized, 'base64');
  } catch {
    throw err.validation('Could not base64-decode SAMLResponse');
  }
  if (raw.length === 0) throw err.validation('Could not base64-decode SAMLResponse');
  const asText = raw.toString('utf8');
  if (asText.trimStart().startsWith('<')) return asText;
  // Redirect binding: raw DEFLATE of the XML document.
  try {
    const inflated = inflateRawSync(raw).toString('utf8');
    if (inflated.includes('<')) return inflated;
  } catch {
    /* fall through to the error below */
  }
  throw err.validation('SAMLResponse did not decode to XML (expected base64 XML or deflate+base64)');
}

function parseInstant(value: string | undefined, attr: string): number | null {
  if (!value) return null;
  const t = Date.parse(value);
  if (Number.isNaN(t)) throw err.validation(`SAML assertion has an unparseable ${attr} timestamp`);
  return t;
}

/**
 * Validate a base64-encoded SAMLResponse for a given org. Returns the user's
 * email + AttributeStatement so the caller can map it to a profile row.
 * Throws a validation error when the assertion is malformed, expired, or
 * unsigned (outside the test gate), and a `SAML_NOT_CONFIGURED` provider
 * error when a signature is present but no IdP cert is configured.
 */
export function validateSamlAssertion(
  org: string,
  samlResponseB64: string,
  opts: SamlValidationOptions = {},
): SamlValidationResult {
  if (!org) throw err.validation('org is required');
  if (!samlResponseB64) throw err.validation('samlResponse is required');

  let xml = decodeSamlResponse(samlResponseB64);
  if (xml.length > 1_000_000) throw err.validation('SAMLResponse is too large');
  // XXE: never let the parser see a DTD/entity declaration.
  if (/<!DOCTYPE/i.test(xml) || /<!ENTITY/i.test(xml)) {
    throw err.validation('SAMLResponse must not contain a DTD');
  }

  // XML Signature Wrapping defence: exactly ONE Assertion may be present.
  // The verifier finds "a signature anywhere" while the claim regexes read
  // the first match anywhere, so an unsigned sibling Assertion prepended to
  // a legitimately signed one yielded attacker-controlled email/org. Claims
  // below are parsed from this one Assertion subtree only.
  let assertionXml: string;
  let assertionId: string | undefined;
  try {
    const doc = new DOMParser().parseFromString(xml, 'text/xml');
    const assertions: XmlElement[] = [];
    const all = doc.getElementsByTagName('*');
    for (let i = 0; i < all.length; i++) {
      const el = all[i];
      if (el && el.localName === 'Assertion') assertions.push(el);
    }
    if (assertions.length === 0) throw err.validation('SAMLResponse is missing an Assertion element');
    if (assertions.length > 1) throw err.validation('SAMLResponse contains multiple Assertions');
    assertionXml = new XMLSerializer().serializeToString(assertions[0]!);
    assertionId = assertions[0]?.getAttribute('ID') ?? undefined;
  } catch (e) {
    if (e instanceof Error && e.message.startsWith('SAMLResponse')) throw e;
    throw err.validation('SAMLResponse is not valid XML');
  }

  const signaturePresent = SIG_RE.test(xml);
  const idpCert = resolveCert(opts.idpCert);

  if (signaturePresent && !idpCert) {
    // Fail closed with an explicit marker the admin console can key on.
    // Kept on PROVIDER_ERROR (502) so the shared ERROR_CODES union (which
    // mirrors docs/06 §1.9) does not need a new code before prod onboarding.
    throw err.provider(
      'SAML_NOT_CONFIGURED: IdP certificate is not configured (set SAML_IDP_CERT). ' +
        'Refusing to trust a signed assertion without the IdP cert.',
    );
  }
  if (!signaturePresent && !unsignedAllowed(opts.allowUnsigned)) {
    throw err.validation(
      'SAML assertion is not signed. Configure the IdP to sign assertions ' +
        '(unsigned responses are accepted only when ALLOW_UNSIGNED_SAML_FOR_TESTS=1).',
    );
  }

  // Cryptographic XML-DSig verification. When a real IdP cert is configured
  // and the assertion claims a signature, the signature MUST verify. The
  // unsigned-test gate does not bypass verification of signatures that are
  // actually present — it only tolerates assertions with NO signature.
  if (signaturePresent && idpCert && !verifySamlSignature(xml, idpCert)) {
    throw err.validation('SAML assertion signature verification failed');
  }

  const claimsXml = assertionXml;

  // ── Time windows (Conditions + SubjectConfirmationData) ──
  const nowMs = (opts.now ?? new Date()).getTime();
  const skewMs = (opts.maxClockSkewSec ?? CLOCK_SKEW_SEC) * 1000;
  const conditionsTag = claimsXml.match(/<saml:Conditions([^>]*)>/);
  if (conditionsTag) {
    const attrs = conditionsTag[1] ?? '';
    const notBefore = parseInstant(/NotBefore="([^"]+)"/.exec(attrs)?.[1], 'Conditions NotBefore');
    const notOnOrAfter = parseInstant(/NotOnOrAfter="([^"]+)"/.exec(attrs)?.[1], 'Conditions NotOnOrAfter');
    if (notBefore !== null && nowMs + skewMs < notBefore) {
      throw err.validation('SAML assertion is not yet valid (Conditions NotBefore is in the future)');
    }
    if (notOnOrAfter !== null && nowMs - skewMs >= notOnOrAfter) {
      throw err.validation('SAML assertion is expired (Conditions NotOnOrAfter has passed)');
    }
  }
  const scdTag = claimsXml.match(/<saml:SubjectConfirmationData([^>]*)\/?>/);
  if (scdTag) {
    const attrs = scdTag[1] ?? '';
    const notOnOrAfter = parseInstant(
      /NotOnOrAfter="([^"]+)"/.exec(attrs)?.[1],
      'SubjectConfirmationData NotOnOrAfter',
    );
    if (notOnOrAfter !== null && nowMs - skewMs >= notOnOrAfter) {
      throw err.validation('SAML assertion is expired (SubjectConfirmationData NotOnOrAfter has passed)');
    }
    const recipient = /Recipient="([^"]+)"/.exec(attrs)?.[1];
    if (opts.expectedAudience && recipient && recipient !== opts.expectedAudience) {
      throw err.validation('SAML assertion Recipient does not match this service provider');
    }
  }
  const audience = claimsXml.match(/<saml:Audience[^>]*>([\s\S]*?)<\/saml:Audience>/)?.[1]?.trim();
  if (opts.expectedAudience && audience && audience !== opts.expectedAudience) {
    throw err.validation('SAML assertion Audience does not match this service provider');
  }

  // ── Email: explicit attribute first, NameID fallback ──
  const emailMatch =
    claimsXml.match(
      /<saml:Attribute[^>]*Name="(email|mail|urn:oid:0\.9\.2342\.19200300\.100\.1\.3)"[^>]*>[\s\S]*?<saml:AttributeValue[^>]*>([\s\S]*?)<\/saml:AttributeValue>/i,
    ) ??
    claimsXml.match(
      /<saml:NameID[^>]*Format="urn:oasis:names:tc:SAML:1\.1:nameid-format:emailAddress"[^>]*>([\s\S]*?)<\/saml:NameID>/i,
    );
  const rawEmail = (emailMatch?.[2] ?? emailMatch?.[1] ?? '').trim();
  if (!rawEmail || !EMAIL_RE.test(rawEmail)) {
    throw err.validation('SAML assertion is missing a valid email attribute');
  }

  const attributes: Record<string, string> = {};
  for (const m of claimsXml.matchAll(ATTR_RE)) {
    const name = m[1];
    const block = m[2] ?? '';
    const valMatch = block.match(/<saml:AttributeValue[^>]*>([\s\S]*?)<\/saml:AttributeValue>/);
    if (valMatch?.[1] !== undefined && name) {
      attributes[name] = valMatch[1].trim();
    }
  }

  const issuer = claimsXml.match(TAG_RE('Issuer'))?.[1]?.trim();
  const expectedIssuer = opts.expectedIssuer ?? process.env.SAML_IDP_ENTITY_ID;
  if (expectedIssuer && issuer !== expectedIssuer) {
    throw err.validation('SAML assertion Issuer does not match the configured IdP');
  }
  const nameId = claimsXml.match(/<saml:NameID[^>]*>([\s\S]*?)<\/saml:NameID>/i)?.[1]?.trim();
  const sessionIndex = /SessionIndex="([^"]+)"/.exec(claimsXml)?.[1];
  const notOnOrAfter =
    /NotOnOrAfter="([^"]+)"/.exec(conditionsTag?.[0] ?? '')?.[1] ??
    /NotOnOrAfter="([^"]+)"/.exec(scdTag?.[0] ?? '')?.[1];
  const orgClaim =
    attributes['org'] ?? attributes['organization'] ?? attributes['department'] ?? undefined;

  return {
    email: rawEmail.toLowerCase(),
    attributes,
    ...(nameId ? { nameId } : {}),
    ...(issuer ? { issuer } : {}),
    org,
    ...(orgClaim ? { orgClaim } : {}),
    signaturePresent,
    ...(notOnOrAfter ? { notOnOrAfter } : {}),
    ...(sessionIndex ? { sessionIndex } : {}),
    ...(assertionId ? { assertionId } : {}),
  };
}
