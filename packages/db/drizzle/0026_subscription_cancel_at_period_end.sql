-- Priority 4: track "cancel at period end" for self-serve web subscriptions.
-- Access persists until current_period_end; the webhook flips status to
-- cancelled once Razorpay reports the subscription ended.
alter table subscriptions add column if not exists cancel_at_period_end boolean not null default false;
