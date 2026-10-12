# Cook-together sessions are link-scoped with server-visible membership and host-side re-encryption

A cook-together session is the same Cooking Partner Session entity as a solo one, with a `participants[]` list whose one row is flagged as host (`owner ∈ participants` always holds). Cook-together is always link-scoped — there is exactly one access vehicle; a workspace invite is sugar that materializes the same link-scoped session. Membership is plaintext on the server (deliberately letting it answer "who's cooking" for activity feeds), but recipe/ingredient/procedure content stays encrypted.

- The link alone grants *view*; *joining* requires membership in `participants[]` (host add or approved join request).
- `session.link_id` is provenance, not a live dependency: revoking or expiring the link never aborts a live session — revocation only stops new joins. There is no "revoked → abort session" cascade.
- The server never holds the keys and cannot re-encrypt: the host's client re-encrypts the session key / working copy to each new participant, and the server stores the per-participant envelope.
- Rejected alternatives: a second (workspace-native) session type, server-side re-encryption, and encrypting membership itself. Enterprise SSO'd link auth and policy-gated joins slot in later without a model change.
