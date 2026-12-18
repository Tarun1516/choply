-- ── RLS: workspace-scope policies (docs/05-Data-Model §12, docs/10 §3) ──
-- ws(role) = membership + role permission check against workspace_roles.permissions
--
-- RECURSION GUARD (critical): policies ON workspace_members must NEVER
-- subquery workspace_members directly — Postgres re-applies the table's own
-- policies to the inner query and recurses infinitely (every workspace query
-- in the app would 500). All membership/permission checks go through the two
-- SECURITY DEFINER helpers below, which run as the deploy owner and bypass
-- RLS. They are caller-bound (app_current_user_id()) so they leak nothing, and every
-- other policy file that subqueries workspace_members terminates here.
create or replace function is_workspace_member(ws_id uuid)
returns boolean language sql stable security definer set search_path = public as
$$ select exists (select 1 from workspace_members where workspace_id = ws_id and user_id = app_current_user_id()) $$;

create or replace function has_workspace_permission(ws_id uuid, perm text)
returns boolean language sql stable security definer set search_path = public as
$$ select exists (
  select 1 from workspace_members wm
  join workspace_roles r on r.workspace_id = wm.workspace_id and r.key = wm.role_key
  where wm.workspace_id = ws_id and wm.user_id = app_current_user_id() and perm = any(r.permissions)
) $$;

alter table workspaces enable row level security;
create policy workspaces_select_members on workspaces for select using (
  is_workspace_member(id)
  and deleted_at is null
);
-- join-request discovery: searchable workspaces expose name+type+member count only
create policy workspaces_select_searchable on workspaces for select using (searchable = true and deleted_at is null);
create policy workspaces_insert on workspaces for insert with check (owner_id = app_current_user_id());
create policy workspaces_update_owner on workspaces for update using (owner_id = app_current_user_id());
create policy workspaces_delete_owner on workspaces for delete using (owner_id = app_current_user_id());

alter table workspace_members enable row level security;
create policy workspace_members_select on workspace_members for select using (
  is_workspace_member(workspace_id)
);
create policy workspace_members_insert_invite on workspace_members for insert with check (
  has_workspace_permission(workspace_members.workspace_id, 'members.invite')
);
create policy workspace_members_update_manage on workspace_members for update using (
  has_workspace_permission(workspace_members.workspace_id, 'members.manage')
  or user_id = app_current_user_id() -- self-leave (FR-7.6)
);
create policy workspace_members_delete on workspace_members for delete using (
  has_workspace_permission(workspace_members.workspace_id, 'members.manage')
  or user_id = app_current_user_id()
);

alter table workspace_roles enable row level security;
create policy workspace_roles_select on workspace_roles for select using (
  workspace_id in (select wm.workspace_id from workspace_members wm where wm.user_id = app_current_user_id())
);
create policy workspace_roles_insert_owner on workspace_roles for insert with check (
  exists (select 1 from workspaces w where w.id = workspace_roles.workspace_id and w.owner_id = app_current_user_id())
);
create policy workspace_roles_update_owner on workspace_roles for update using (
  exists (select 1 from workspaces w where w.id = workspace_roles.workspace_id and w.owner_id = app_current_user_id())
);
create policy workspace_roles_delete_owner on workspace_roles for delete using (
  exists (select 1 from workspaces w where w.id = workspace_roles.workspace_id and w.owner_id = app_current_user_id())
);

alter table workspace_invites enable row level security;
create policy workspace_invites_select on workspace_invites for select using (
  workspace_id in (select wm.workspace_id from workspace_members wm where wm.user_id = app_current_user_id())
  or email = (select email from profiles where id = app_current_user_id()) -- invitee-by-email (FR-7.3)
);
create policy workspace_invites_insert on workspace_invites for insert with check (
  exists (select 1 from workspace_members wm
          join workspace_roles r on r.workspace_id = wm.workspace_id and r.key = wm.role_key
          where wm.workspace_id = workspace_invites.workspace_id and wm.user_id = app_current_user_id()
            and 'members.invite' = any(r.permissions))
);
create policy workspace_invites_update_resolve on workspace_invites for update using (
  email = (select email from profiles where id = app_current_user_id())
  or exists (select 1 from workspace_members wm
             join workspace_roles r on r.workspace_id = wm.workspace_id and r.key = wm.role_key
             where wm.workspace_id = workspace_invites.workspace_id and wm.user_id = app_current_user_id()
               and 'members.invite' = any(r.permissions))
) with check (
  -- The NEW row must stay inside the same workspace and keep the same invitee:
  -- without WITH CHECK an UPDATE could re-point the invite at another
  -- workspace or email while still matching USING on the old row.
  workspace_id = (select workspace_id from workspace_invites w where w.id = workspace_invites.id)
  and email = (select email from workspace_invites w where w.id = workspace_invites.id)
);

alter table workspace_join_requests enable row level security;
create policy workspace_join_requests_select on workspace_join_requests for select using (
  requester_id = app_current_user_id()
  or exists (select 1 from workspace_members wm
             join workspace_roles r on r.workspace_id = wm.workspace_id and r.key = wm.role_key
             where wm.workspace_id = workspace_join_requests.workspace_id and wm.user_id = app_current_user_id()
               and 'members.approve' = any(r.permissions))
);
create policy workspace_join_requests_insert on workspace_join_requests for insert with check (requester_id = app_current_user_id());
create policy workspace_join_requests_update on workspace_join_requests for update using (
  exists (select 1 from workspace_members wm
          join workspace_roles r on r.workspace_id = wm.workspace_id and r.key = wm.role_key
          where wm.workspace_id = workspace_join_requests.workspace_id and wm.user_id = app_current_user_id()
            and 'members.approve' = any(r.permissions))
);

-- audit log: append-only, admin+ read
alter table workspace_audit_log enable row level security;
create policy workspace_audit_log_select on workspace_audit_log for select using (
  exists (select 1 from workspace_members wm
          join workspace_roles r on r.workspace_id = wm.workspace_id and r.key = wm.role_key
          where wm.workspace_id = workspace_audit_log.workspace_id and wm.user_id = app_current_user_id()
            and 'audit.read' = any(r.permissions))
);
-- INSERT is permitted for members of the audited workspace.
--
-- `services/workspaceEvents.ts::audit()` runs as the authenticated API role on
-- every membership / role / invite change, and its write is wrapped in a
-- try/catch that only logs. With no INSERT policy the policy violation was
-- swallowed, so FR-7.7's audit trail silently recorded NOTHING while every
-- call site reported success. Found by a write-path E2E test.
--
-- UPDATE/DELETE stay revoked: the log is append-only, per docs/05 §12.
create policy workspace_audit_log_insert on workspace_audit_log for insert with check (
  -- Real workspace action: any member of that workspace.
  exists (select 1 from workspace_members wm where wm.workspace_id = workspace_audit_log.workspace_id and wm.user_id = app_current_user_id())
  -- Cross-workspace / admin action: `services/auditLogger.ts` routes these under
  -- the synthetic all-zeros workspace id. Scoped to the acting user so a caller
  -- can only file their OWN non-workspace audit rows.
  or (
    workspace_audit_log.workspace_id = '00000000-0000-0000-0000-000000000000'::uuid
    and workspace_audit_log.actor_id = app_current_user_id()
  )
);
revoke update, delete on workspace_audit_log from authenticated;

-- workspace_dek_envelopes — per-member DEK delivery (A4 + B7.1).
-- A member can read their own envelope + write their own. Service role handles
-- rotation writes (workspaceKeyRotation job) via the worker service-role key.
alter table workspace_dek_envelopes enable row level security;
create policy workspace_dek_envelopes_select_self on workspace_dek_envelopes for select using (principal_id = app_current_user_id());
create policy workspace_dek_envelopes_update_self on workspace_dek_envelopes for update using (principal_id = app_current_user_id());

-- workspace_key_rotation_log — admin+ read, service role only write
alter table workspace_key_rotation_log enable row level security;
create policy workspace_key_rotation_log_select_admin on workspace_key_rotation_log for select using (
  exists (select 1 from workspace_members wm
          join workspace_roles r on r.workspace_id = wm.workspace_id and r.key = wm.role_key
          where wm.workspace_id = workspace_key_rotation_log.workspace_id and wm.user_id = app_current_user_id()
            and 'audit.read' = any(r.permissions))
);
revoke insert, update, delete on workspace_key_rotation_log from authenticated;

-- ── team_tasks · FR-4.8 Kitchen Management real task table ──
-- Workspace members can read; any workspace member can create (FR-4.8 lets
-- any member assign prep/restock/cleanup tasks); assignedTo and members with
-- 'team.manage' can update; only 'team.manage' holders can delete.
alter table team_tasks enable row level security;
create policy team_tasks_select on team_tasks for select using (
  workspace_id in (select wm.workspace_id from workspace_members wm where wm.user_id = app_current_user_id())
);
create policy team_tasks_insert on team_tasks for insert with check (
  workspace_id in (select wm.workspace_id from workspace_members wm where wm.user_id = app_current_user_id())
  and created_by = app_current_user_id()
);
create policy team_tasks_update on team_tasks for update using (
  assigned_to = app_current_user_id()
  or created_by = app_current_user_id()
  or exists (select 1 from workspace_members wm
             join workspace_roles r on r.workspace_id = wm.workspace_id and r.key = wm.role_key
             where wm.workspace_id = team_tasks.workspace_id and wm.user_id = app_current_user_id()
               and 'team.manage' = any(r.permissions))
);
create policy team_tasks_delete on team_tasks for delete using (
  exists (select 1 from workspace_members wm
          join workspace_roles r on r.workspace_id = wm.workspace_id and r.key = wm.role_key
          where wm.workspace_id = team_tasks.workspace_id and wm.user_id = app_current_user_id()
            and 'team.manage' = any(r.permissions))
);

-- ── cook_together_messages · FR-6.2 in-session chat ──
-- Any participant of the session can read; only the sender (or the host)
-- can write/update/delete their own messages. Cook-together is a group
-- activity with an explicit invite, so the messages are not protected by
-- the personal vault.
alter table cook_together_messages enable row level security;
create policy cook_together_messages_select on cook_together_messages for select using (
  exists (select 1 from cook_together_participants p
          where p.session_id = cook_together_messages.session_id
            and p.user_id = app_current_user_id())
  or exists (select 1 from cook_together_sessions s
             where s.id = cook_together_messages.session_id and s.host_user_id = app_current_user_id())
);
create policy cook_together_messages_insert on cook_together_messages for insert with check (
  -- The sender must be the caller (or a host-authored system message), AND the
  -- caller must actually belong to the session: identity alone let anyone post
  -- into any session id.
  (
    sender_id = app_current_user_id()
    or (sender_id is null and exists (select 1 from cook_together_sessions s
        where s.id = cook_together_messages.session_id and s.host_user_id = app_current_user_id()))
  )
  and exists (select 1 from cook_together_sessions s
              where s.id = cook_together_messages.session_id
                and (s.host_user_id = app_current_user_id()
                     or exists (select 1 from cook_together_participants p
                                where p.session_id = s.id and p.user_id = app_current_user_id())))
);
create policy cook_together_messages_update on cook_together_messages for update using (
  sender_id = app_current_user_id()
);
create policy cook_together_messages_delete on cook_together_messages for delete using (
  sender_id = app_current_user_id()
  or exists (select 1 from cook_together_sessions s
             where s.id = cook_together_messages.session_id and s.host_user_id = app_current_user_id())
);

-- ── cook_together_participants · FR-6.2 ──
-- Durable home for these policies. They were originally created only by
-- migration 0025 (mirroring sql/hardening.sql), which `db:rls` never re-applies
-- on deploy — so a fix made in hardening.sql alone would never reach Neon.
-- Re-declared here so every deploy refreshes them. The previous SELECT policy
-- had a branch with NO user predicate (`exists (... where cts.id = session_id)`),
-- which made every participant row of every session readable by anyone; only
-- the host or the participant themselves may read a row.
alter table cook_together_participants enable row level security;
drop policy if exists ctp_select_member on cook_together_participants;
create policy ctp_select_member on cook_together_participants for select using (
  user_id = app_current_user_id()
  or exists (select 1 from cook_together_sessions cts
             where cts.id = cook_together_participants.session_id
               and cts.host_user_id = app_current_user_id())
);
drop policy if exists ctp_insert_host on cook_together_participants;
create policy ctp_insert_host on cook_together_participants for insert with check (
  exists (select 1 from cook_together_sessions cts
          where cts.id = cook_together_participants.session_id
            and cts.host_user_id = app_current_user_id())
);

-- ─────────────────────────────────────────────────────────────────────────────
-- §9.8 — new_features.md B1/B2 enterprise ops
-- ─────────────────────────────────────────────────────────────────────────────

-- Orgs (hotel groups): owner manages; members read.
alter table organizations enable row level security;
create policy organizations_select on organizations for select using (
  owner_id = app_current_user_id()
  or exists (select 1 from organization_members om where om.org_id = organizations.id and om.user_id = app_current_user_id())
);
create policy organizations_insert on organizations for insert with check (owner_id = app_current_user_id());
create policy organizations_update on organizations for update using (owner_id = app_current_user_id()) with check (owner_id = app_current_user_id());
create policy organizations_delete on organizations for delete using (owner_id = app_current_user_id());

alter table organization_members enable row level security;
create policy organization_members_select on organization_members for select using (
  user_id = app_current_user_id()
  or exists (select 1 from organizations o where o.id = organization_members.org_id and o.owner_id = app_current_user_id())
  or exists (select 1 from organization_members om2 where om2.org_id = organization_members.org_id and om2.user_id = app_current_user_id())
);
create policy organization_members_insert on organization_members for insert with check (
  exists (select 1 from organizations o where o.id = organization_members.org_id and o.owner_id = app_current_user_id())
);
create policy organization_members_delete on organization_members for delete using (
  user_id = app_current_user_id()
  or exists (select 1 from organizations o where o.id = organization_members.org_id and o.owner_id = app_current_user_id())
);

alter table organization_outlets enable row level security;
create policy organization_outlets_select on organization_outlets for select using (
  exists (select 1 from organizations o where o.id = organization_outlets.org_id
    and (o.owner_id = app_current_user_id()
      or exists (select 1 from organization_members om where om.org_id = o.id and om.user_id = app_current_user_id())))
);
create policy organization_outlets_insert on organization_outlets for insert with check (
  exists (select 1 from organizations o where o.id = organization_outlets.org_id and o.owner_id = app_current_user_id())
);
create policy organization_outlets_delete on organization_outlets for delete using (
  exists (select 1 from organizations o where o.id = organization_outlets.org_id and o.owner_id = app_current_user_id())
);

-- B1 compliance: any workspace member reads; the cook's finalize inserts the
-- own-session row. Scores are numeric aggregates — never recipe plaintext.
alter table session_compliance enable row level security;
create policy session_compliance_select on session_compliance for select using (
  exists (select 1 from workspace_members wm where wm.workspace_id = session_compliance.workspace_id and wm.user_id = app_current_user_id())
);
create policy session_compliance_insert on session_compliance for insert with check (
  cook_user_id = app_current_user_id()
  and exists (select 1 from workspace_members wm where wm.workspace_id = session_compliance.workspace_id and wm.user_id = app_current_user_id())
);

-- B2 dish costs: computed by the sweep (service role bypasses RLS); members read.
alter table dish_cost_snapshots enable row level security;
create policy dish_cost_snapshots_select on dish_cost_snapshots for select using (
  exists (select 1 from workspace_members wm where wm.workspace_id = dish_cost_snapshots.workspace_id and wm.user_id = app_current_user_id())
);
