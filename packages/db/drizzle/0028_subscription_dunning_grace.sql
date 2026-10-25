-- Priority 3: a halted Razorpay subscription enters a short grace window
-- instead of losing access immediately. The sweep expires rows once the window
-- closes; grace_reminder_sent_at dedupes the day-2 reminder across sweeps.
alter table subscriptions add column if not exists grace_period_ends_at timestamptz;
alter table subscriptions add column if not exists grace_reminder_sent_at timestamptz;

create index if not exists subscriptions_grace_due_idx on subscriptions (grace_period_ends_at) where status = 'past_due';
create index if not exists subscriptions_period_end_idx on subscriptions (current_period_end) where status in ('active', 'trialing');
