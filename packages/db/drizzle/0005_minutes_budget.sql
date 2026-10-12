-- 0005: supervisory minutes budget on partner_sessions.
-- The API heartbeat owns minutes accounting; the worker's SessionSupervisor
-- seeds its backstop budget from minutes_budget (-1 = unlimited).
alter table partner_sessions add column if not exists minutes_budget integer;
