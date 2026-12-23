-- Connections that belong to one client of The Coach Architect platform.
-- owner = the platform workspace id; NULL = an agency ("house") connection, used as before.

alter table connections add column if not exists owner text;
alter table connections add column if not exists status text;          -- 'ok' | 'broken' | NULL (not checked)
alter table connections add column if not exists checked_at timestamptz;
alter table connections add column if not exists detail text;

create index if not exists connections_owner on connections (owner) where owner is not null;
