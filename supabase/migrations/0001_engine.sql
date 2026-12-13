-- Automation engine: events, runs, steps, on/off modes and key-value records.
-- Supabase project in ap-south-1 (Mumbai). Only the engine's service role writes;
-- row-level security is on with no policies, so anon and authenticated keys see nothing.

create extension if not exists pgcrypto;

create table if not exists events (
  id uuid primary key default gen_random_uuid(),
  idempotency_key text not null unique,
  source text not null check (source in ('web','telegram','razorpay','alarm','cron')),
  name text not null,
  payload jsonb,
  raw text,
  received_at timestamptz not null default now()
);
create index if not exists events_received_idx on events (received_at desc);

-- One row per mode key: an automation id, or a group that switches together
-- ("meeting-alarm" = Meeting Alarm 1-3, "payments" = PY 1 + PY 2). No row = DEFAULT_MODE.
create table if not exists automations (
  id text primary key,
  mode text not null check (mode in ('live','shadow','off')),
  updated_at timestamptz not null default now()
);

create table if not exists runs (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references events(id) on delete cascade,
  automation_id text not null,
  mode text not null check (mode in ('live','shadow','off')),
  status text not null check (status in ('running','ok','skipped','error')),
  attempt int not null default 1,
  error text,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);
create index if not exists runs_event_idx on runs (event_id, automation_id);
create index if not exists runs_status_idx on runs (status, started_at desc);

create table if not exists run_steps (
  id bigint generated always as identity primary key,
  run_id uuid not null references runs(id) on delete cascade,
  seq int not null,
  name text not null,
  kind text not null check (kind in ('step','effect')),
  status text not null check (status in ('ok','planned','error')),
  detail jsonb,
  output jsonb,
  error text,
  ms int not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists run_steps_run_idx on run_steps (run_id, seq);

-- Replaces the Make data stores. Namespaces in use:
--   alarms     (Make data store 199746)  meeting alarms, key "<id>-60" / "<id>-15"
--   bookings   (Make data store 212729)  website calls, key "web_<calendar event id>"
--   enquiries  (Make data store 212730)  website enquiries and corporate quotes
-- Shadow runs write to "shadow:<ns>", so the parallel run never touches live data.
create table if not exists records (
  ns text not null,
  key text not null,
  data jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (ns, key)
);

alter table events enable row level security;
alter table automations enable row level security;
alter table runs enable row level security;
alter table run_steps enable row level security;
alter table records enable row level security;
