-- M6: SAML configurations
create table if not exists saml_configurations (
  id uuid primary key default gen_random_uuid(),
  org text unique not null,
  idp_entity_id text not null,
  idp_sso_url text not null,
  idp_certificate text not null,
  attribute_mappings jsonb not null default '{}',
  enabled boolean not null default true,
  created_at timestamptz not null default now()
);

-- M6: ONDC buyer app config
create table if not exists ondc_bap_configs (
  id uuid primary key default gen_random_uuid(),
  subscriber_id text unique not null,
  subscriber_url text not null,
  private_key text not null,
  public_key text not null,
  enabled boolean not null default true,
  created_at timestamptz not null default now()
);

-- Subscription invoices
create table if not exists subscription_invoices (
  id uuid primary key default gen_random_uuid(),
  subscription_id uuid not null references subscriptions(id),
  rail text not null,
  rail_invoice_id text not null,
  amount_minor integer not null,
  currency text not null default 'INR',
  status text not null,
  invoice_url text,
  period_start timestamptz not null,
  period_end timestamptz not null,
  gst_invoice text,
  created_at timestamptz not null default now()
);

-- Cert pins (FR-6.1)
create table if not exists cert_pins (
  id uuid primary key default gen_random_uuid(),
  app_version text not null,
  domain text not null,
  pins jsonb not null,
  kill_switch boolean not null default false,
  enforced_at timestamptz not null default now(),
  retired_at timestamptz
);

-- Audit log partitioned for Enterprise (1-7 yr retention)
create table if not exists workspace_audit_log_partitioned (
  id uuid not null,
  workspace_id uuid not null,
  actor_id uuid,
  action text not null,
  target jsonb,
  ip text,
  created_at timestamptz not null default now()
) partition by range (created_at);

create table if not exists workspace_audit_log_default partition of workspace_audit_log_partitioned default;

-- vault_encrypted_at timestamp on recipes
alter table recipes add column if not exists vault_encrypted_at timestamptz;
