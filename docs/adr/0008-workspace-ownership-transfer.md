# Workspace ownership transfer and deletion semantics

Ownership transfer requires the Owner's password re-auth and transfers role + billing + key-admin envelope in one transaction. Account deletion is blocked for a sole Owner until ownership transfers — except for a sole Owner of a workspace with no other members, who may delete the account with the workspace soft-deleting alongside (without this exception, account deletion deadlocks on solo workspaces, which exist even at Pro).

- Workspace deletion is a 7-day soft-delete (restorable by the Owner), then a hard purge. It coexists with the 30-day account-deletion SLA — different entities, both timelines hold.
- Role powers: Owner (transfer, billing, key admin), Admin (member management), Editor, Member (own bookings only).
- "Owner = key admin" is load-bearing on the still-unresolved key lifecycle (recovery, rotation on member exit, re-encryption cost): the future key-management ADR either honors this or explicitly overrides it — it must not silently contradict the glossary.
- These mechanics were decided inline during grilling (Q25) and recorded here because they are one-way doors.
