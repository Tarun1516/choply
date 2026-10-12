-- Platform audit bucket.
--
-- `services/auditLogger.ts` documents that cross-workspace / admin audit
-- actions are routed under a synthetic all-zeros workspace id, with the note
-- "real production will route these into a separate admin_audit_log table; the
-- schema is gated behind a v6 migration".
--
-- That insert could never succeed: `workspace_audit_log.workspace_id` carries a
-- foreign key to `workspaces(id)`, and no such row existed. Every
-- non-workspace audit write therefore raised
-- `insert or update on table "workspace_audit_log" violates foreign key
-- constraint "workspace_audit_log_workspace_id_workspaces_id_fk"` — user
-- suspends, admin console actions, session ratings and any other action logged
-- with a null workspaceId. The error was swallowed by auditLogger's catch, so
-- every call site reported success while writing nothing.
--
-- Rather than drop the foreign key (which would leave the audit log able to
-- reference workspaces that do not exist), this creates the two inert sentinel
-- rows the design already assumes: a platform profile (because
-- `workspaces.owner_id` is NOT NULL and references profiles) and the bucket
-- workspace that owns the audit rows.
--
-- Both are unreachable through the product: the profile has no credentials and
-- cannot authenticate, and the workspace has `searchable = false`, is not a
-- member of anything, and never appears in listings because every read path
-- filters on membership.

-- Sentinel owner profile for the audit bucket workspace.
INSERT INTO profiles (id, clerk_id, display_name, email)
VALUES (
  '00000000-0000-0000-0000-000000000000',
  'system:platform-audit',
  'Platform',
  'platform-audit@internal.invalid'
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO workspaces (id, name, type, owner_id, seats_included, plan_tier, searchable)
VALUES (
  '00000000-0000-0000-0000-000000000000',
  'Platform audit bucket',
  'cloud_kitchen',
  '00000000-0000-0000-0000-000000000000',
  0,
  'enterprise',
  false
)
ON CONFLICT (id) DO NOTHING;

-- Keep the bucket out of the anti-enumeration workspace search (FR-7.4):
-- a user searching by name must never be able to discover it.
UPDATE workspaces SET searchable = false
WHERE id = '00000000-0000-0000-0000-000000000000';