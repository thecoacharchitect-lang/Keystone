-- Scenario platform: saved scenarios (Make blueprint shape), their versions, connections,
-- secrets and data stores. Only the engine's service role reads or writes these tables.

alter table events drop constraint if exists events_source_check;
alter table events add constraint events_source_check
  check (source in ('web','telegram','razorpay','alarm','cron','hook','schedule','manual','subscenario'));

create table if not exists scenarios (
  id text primary key,                       -- our id (short slug, e.g. "py1-payment-link")
  name text not null,
  description text,
  blueprint jsonb not null,                  -- { flow: [...] } as in Make
  hook text unique,                          -- webhook path: /hook/<hook>
  schedule jsonb not null default '{"type":"immediately"}',
  tz text not null default 'Asia/Kolkata',
  relay_secret text,                         -- name of the secret holding the Make webhook URL to relay to while not live
  make_scenario_id bigint unique,
  version int not null default 1,
  next_run_at timestamptz,                   -- for scheduled scenarios
  archived boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists scenarios_next_run_idx on scenarios (next_run_at) where next_run_at is not null and not archived;

-- Every saved version, so a change can be compared or rolled back.
create table if not exists scenario_versions (
  scenario_id text not null references scenarios(id) on delete cascade,
  version int not null,
  blueprint jsonb not null,
  note text,
  created_at timestamptz not null default now(),
  primary key (scenario_id, version)
);

-- Credentials for apps. `secret` is AES-GCM encrypted with the CONNECTIONS_KEY Worker secret;
-- the database never holds a readable token.
create table if not exists connections (
  id text primary key,                       -- our id, or the Make connection id it replaces
  app text not null,
  label text not null,
  secret text not null,                      -- base64(iv || ciphertext)
  config jsonb not null default '{}',
  updated_at timestamptz not null default now()
);

-- Named secrets used in scenarios as {{secret.<name>}} (bot tokens in URLs, API keys, relay hooks).
create table if not exists secrets (
  name text primary key,
  value text not null,                       -- base64(iv || ciphertext)
  updated_at timestamptz not null default now()
);

-- Data stores (their records live in `records` under namespace "ds:<id>").
create table if not exists data_stores (
  id text primary key,                       -- Make data store id for imported ones
  name text not null,
  structure jsonb,
  created_at timestamptz not null default now()
);

alter table scenarios enable row level security;
alter table scenario_versions enable row level security;
alter table connections enable row level security;
alter table secrets enable row level security;
alter table data_stores enable row level security;
