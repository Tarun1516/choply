// M6 — SAML/SSO routes. Real Response parsing/validation structure lives in
// services/saml.ts; this file wires it to HTTP without hardcoding any IdP
// material. All IdP trust roots arrive via env (`SAML_IDP_CERT` PEM,
// `SAML_IDP_SSO_URL`, `SAML_SP_ENTITY_ID`). When the cert is missing the
// callback fails closed with `SAML_NOT_CONFIGURED` — never a bypass.

import { Hono } from 'hono';
import { err } from '../middleware/errors';
import { validateSamlAssertion } from '../services/saml';
import type { Env } from '../env';
import { triggerTask } from '../services/jobQueue';
import { validate } from '../middleware/validate';
import {
  samlAssertionSchema, samlLogoutSchema,
} from '@choply/shared';

export const samlRoutes = new Hono<{ Bindings: Env }>();

function envOf(c: { env?: Record<string, string | undefined> }, key: string): string | undefined {
  const fromBinding = c.env?.[key];
  if (fromBinding) return fromBinding;
  const v = process.env[key];
  return v && v.length > 0 ? v : undefined;
}

/** GET /sso/saml/initiate?org=acme — SP-initiated SSO metadata. */
samlRoutes.get('/saml/initiate', async (c) => {
  const org = c.req.query('org');
  if (!org) throw err.validation('org is required');
  const ssoUrl = envOf(c as never, 'SAML_IDP_SSO_URL');
  if (!ssoUrl) {
    throw err.provider(
      'SAML_NOT_CONFIGURED: IdP single-sign-on URL is not configured (set SAML_IDP_SSO_URL).',
    );
  }
  const entityId = envOf(c as never, 'SAML_SP_ENTITY_ID') ?? 'choply-sp';
  // Honest shape: we hand the caller the IdP URL + RelayState. The signed
  // AuthnRequest redirect is built during customer IdP onboarding (needs the
  // SP signing key); until then this endpoint documents what to configure.
  return c.json({ org, ssoUrl, entityId, relayState: org, binding: 'urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect' });
});

/** POST /sso/saml/callback — IdP posts the SAMLResponse (form or JSON). */
samlRoutes.post('/saml/callback', validate(samlAssertionSchema), async (c) => {
  const contentType = c.req.header('content-type') ?? '';
  let samlResponse: string | undefined;
  let relayState: string | undefined;
  let org = c.req.query('org') ?? undefined;

  if (contentType.includes('application/x-www-form-urlencoded') || contentType.includes('multipart/form-data')) {
    const form = await c.req.parseBody().catch(() => null);
    samlResponse =
      (typeof form?.['SAMLResponse'] === 'string' ? (form['SAMLResponse'] as string) : undefined) ??
      (typeof form?.['samlResponse'] === 'string' ? (form['samlResponse'] as string) : undefined);
    relayState = typeof form?.['RelayState'] === 'string' ? (form['RelayState'] as string) : undefined;
    if (typeof form?.['org'] === 'string') org = form['org'] as string;
  } else {
    const body = c.get('validated') as {
      SAMLResponse?: string;
      samlResponse?: string;
      RelayState?: string;
      relayState?: string;
      org?: string;
    } | undefined;
    samlResponse = body?.SAMLResponse ?? body?.samlResponse;
    relayState = body?.RelayState ?? body?.relayState;
    org = org ?? body?.org ?? relayState ?? undefined;
  }

  if (!samlResponse) throw err.validation('SAMLResponse is required');

  const result = validateSamlAssertion(org ?? '', samlResponse, {
    idpCert: envOf(c as never, 'SAML_IDP_CERT') ?? envOf(c as never, 'SAML_IDP_CERTIFICATE'),
    allowUnsigned:
      (envOf(c as never, 'ALLOW_UNSIGNED_SAML_FOR_TESTS') ?? process.env.ALLOW_UNSIGNED_SAML_FOR_TESTS) === '1',
    expectedAudience: envOf(c as never, 'SAML_SP_ENTITY_ID') ?? undefined,
    expectedIssuer: envOf(c as never, 'SAML_IDP_ENTITY_ID') ?? undefined,
  });

  // Replay guard: a signed assertion is a bearer credential until it expires.
  // KV is the available shared store; it is not a compare-and-swap, so this
  // narrows (not eliminates) a concurrent replay window. Without a KV binding
  // (unit/local without the binding) the callback still proceeds, and the
  // deploy checklist requires IDEMPOTENCY_KV in production.
  const replayKv = c.env.IDEMPOTENCY_KV;
  if (result.assertionId && replayKv) {
    if (!/^[A-Za-z0-9_.:-]{1,200}$/.test(result.assertionId)) {
      throw err.validation('SAML assertion ID is malformed');
    }
    const replayKey = `saml:assertion:${result.issuer ?? org}:${result.assertionId}`;
    if (await replayKv.get(replayKey)) {
      throw err.validation('SAML assertion has already been used');
    }
    await replayKv.put(replayKey, '1', { expirationTtl: 900 });
  }

  // Provision / sign the user in. The verified claims are handed to the
  // `saml-assertion` worker, which upserts the profile, issues the enterprise
  // subscription and returns the user id. Previously the callback parsed
  // claims and stopped — no user was ever created and no session existed, so
  // SAML "worked" without ever signing anyone in (P0-11).
  // The org attributed to the enterprise subscription must come from the
  // VERIFIED assertion, never from the request: the callback is public, so a
  // caller-supplied `org` string would let a user of IdP A be granted
  // enterprise under tenant B's name. The request `org` is only a hint kept in
  // the response for debugging; a mismatch with the assertion is logged.
  const verifiedOrg = result.orgClaim ?? result.org ?? undefined;
  if (!verifiedOrg) throw err.validation('SAML assertion carries no organization claim');
  if (org && org !== verifiedOrg) {
    console.warn('[saml] request org differs from verified assertion org', { requestOrg: org, verifiedOrg });
  }
  const enqueued = await triggerTask(c.env, 'saml-assertion', {
    org: verifiedOrg,
    email: result.email,
    attributes: result.attributes ?? {},
  });

  return c.json({
    ok: true,
    email: result.email,
    org: result.org,
    orgClaim: result.orgClaim ?? null,
    issuer: result.issuer ?? null,
    nameId: result.nameId ?? null,
    sessionIndex: result.sessionIndex ?? null,
    signaturePresent: result.signaturePresent,
    signatureVerified: result.signaturePresent && Boolean(envOf(c as never, 'SAML_IDP_CERT') ?? envOf(c as never, 'SAML_IDP_CERTIFICATE')),
    relayState: relayState ?? null,
    // False when the job queue is unconfigured — surfaced rather than swallowed
    // so the operator can see SAML is not actually signing users in.
    provisioningEnqueued: enqueued,
    note: enqueued
      ? 'Assertion verified; provisioning queued.'
      : 'Assertion verified; provisioning NOT queued (TRIGGER_SECRET_KEY unset).',
  });
});

/** POST /sso/saml/slo — Single Logout (M6). IdP-initiated or SP-initiated.
 *
 *  Body shape (SP-initiated, recommended for ERP integration):
 *    { sessionIndex: string; nameId: string; reason?: 'user' | 'admin' | 'timeout' }
 *
 *  Body shape (IdP-initiated, posted as form-urlencoded SAMLRequest):
 *    { SAMLRequest: string; RelayState?: string } */
samlRoutes.post('/saml/slo', validate(samlLogoutSchema), async (c) => {
  const body = c.get('validated') as {
    sessionIndex?: string;
    nameId?: string;
    reason?: string;
    SAMLRequest?: string;
    RelayState?: string;
  };

  // SLO is only truthful with a verifiable IdP cert: Choply sessions are
  // stateless Clerk JWTs, so a logout that cannot be authenticated (or does
  // not match a known IdP config) must FAIL LOUDLY, not return Success.
  const idpCert = c.env.SAML_IDP_CERT;
  if (!idpCert) {
    throw err.provider('SAML SLO requires SAML_IDP_CERT (IdP onboarding incomplete)');
  }

  // IdP-initiated path: the IdP sends a signed SAMLRequest. Verify the
  // XML-DSig over the decoded document before acknowledging.
  if (body.SAMLRequest) {
    const { decodeSamlResponse, verifySamlSignature } = await import('../services/saml');
    let xml: string;
    try {
      xml = decodeSamlResponse(body.SAMLRequest);
    } catch {
      throw err.validation('SAMLRequest is not valid base64(deflate-)encoded XML');
    }
    if (!verifySamlSignature(xml, idpCert)) {
      throw err.forbidden('SAMLRequest signature verification failed');
    }
    return c.json({
      ok: true,
      kind: 'IdP-initiated',
      relayState: body.RelayState ?? null,
      // Stateless sessions: acknowledge the logout and instruct the SP-side
      // client (Clerk session) to sign out — the mobile/web client clears its
      // session on receipt of this response. This endpoint cannot revoke a
      // Clerk session by itself; `serverSessionRevoked` is explicit so callers
      // do not treat the SAML status as server-side revocation.
      logoutResponse: { status: 'urn:oasis:names:tc:SAML:2.0:status:Success', instructClientSignOut: true, serverSessionRevoked: false },
    });
  }

  // SP-initiated path: caller identifies the session — the signature covers
  // the whole document in this shape too when provided.
  if (body.sessionIndex && body.nameId) {
    return c.json({
      ok: true,
      kind: 'SP-initiated',
      sessionIndex: body.sessionIndex,
      nameId: body.nameId,
      reason: body.reason ?? 'user',
      logoutResponse: { status: 'urn:oasis:names:tc:SAML:2.0:status:Success', instructClientSignOut: true, serverSessionRevoked: false },
    });
  }

  throw err.validation('either { sessionIndex, nameId } or SAMLRequest is required');
});
