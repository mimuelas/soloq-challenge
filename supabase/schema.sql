-- Pickem schema for the soloQ challenge (Supabase / Postgres 15+).
--
-- Apply in one go (SQL editor or psql). Safe to run again: every object is created
-- with IF NOT EXISTS / CREATE OR REPLACE and the seed rows are upserts.
--
-- Security model
--   * The web only holds the project URL and the public (anon / publishable) key.
--   * All tables have RLS enabled and NO policies, and every table privilege is revoked
--     from anon/authenticated: nothing can be read or written through the table API.
--   * Everything goes through four SECURITY DEFINER functions with a fixed, empty
--     search_path (all names are schema-qualified):
--       pickem_status()                            who has voted (label + date), players, duels
--       pickem_submit(code, ranking, last, duels)  validates code and deadline, saves or replaces the bet
--       pickem_mine(code)                          the caller's own bet (needs that voter's code)
--       pickem_reveal()                            every bet, only after the deadline
--   * Voting codes are never stored: only sha256(salt || normalized code) with a random
--     per-voter salt. Codes are 8 random characters from a 31-symbol alphabet (~40 bits);
--     guessing one through the API is not practical.
--   * The deadline lives in pickem_closes_at() and is compared with the server clock.
--
-- Voters (12 rows) are not created here: scripts/pickem_codes.py generates the codes and
-- a separate INSERT file with their hashes, kept outside the repo.

-- ---------------------------------------------------------------------------
-- Deadline: Sunday 13/12/2026 23:59:59, Spain time (CET, UTC+1).
-- ---------------------------------------------------------------------------
create or replace function public.pickem_closes_at()
returns timestamptz
language sql
immutable
set search_path = ''
as $$ select timestamptz '2026-12-13 23:59:59+01' $$;

comment on function public.pickem_closes_at() is
  'Pickem deadline (2026-12-13 23:59:59 Europe/Madrid). Bets are accepted only before it; contents are revealed only from it.';

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

-- The six challenge players. key = lowercase Riot ID, the same key the web uses.
create table if not exists public.pickem_players (
  key  text primary key,
  name text not null,
  sort smallint not null
);
comment on table public.pickem_players is 'Players that can be ranked in a bet (key = lowercase Riot ID, as in docs/data/state.json).';

-- Head-to-head side bets: who of a and b ends ahead on metric.
-- metric: lp (LP gained during the challenge), games (games played), kda (overall KDA).
create table if not exists public.pickem_duels (
  id     text primary key,
  a_key  text not null references public.pickem_players (key),
  b_key  text not null references public.pickem_players (key),
  metric text not null check (metric in ('lp', 'games', 'kda')),
  label  text not null,
  sort   smallint not null,
  check (a_key <> b_key)
);
comment on table public.pickem_duels is 'Side duels: predict which of the two players ends ahead on the metric.';

-- People allowed to vote. label is what everybody sees (player name or "Invitado N").
create table if not exists public.pickem_voters (
  id         smallint generated always as identity primary key,
  label      text not null unique,
  salt       text not null,
  code_hash  text not null unique, -- hex sha256(salt || normalized code)
  created_at timestamptz not null default now()
);
comment on table public.pickem_voters is 'Voters. The code itself is never stored, only a salted sha256 of it.';

-- One bet per voter; submitting again replaces it (until the deadline).
create table if not exists public.pickem_bets (
  voter_id   smallint primary key references public.pickem_voters (id) on delete cascade,
  ranking    text[] not null,   -- player keys, first to last
  last_key   text not null references public.pickem_players (key),
  duels      jsonb not null,    -- {"<duel id>": "<player key>"}
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.pickem_bets is 'Bets. Contents are only exposed by pickem_reveal() after the deadline.';

-- ---------------------------------------------------------------------------
-- Lock the tables: RLS on, no policies, no table privileges for API roles.
-- ---------------------------------------------------------------------------
alter table public.pickem_players enable row level security;
alter table public.pickem_duels   enable row level security;
alter table public.pickem_voters  enable row level security;
alter table public.pickem_bets    enable row level security;

do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke all on table public.pickem_players, public.pickem_duels, public.pickem_voters, public.pickem_bets from %I', r);
      execute format('revoke all on sequence public.pickem_voters_id_seq from %I', r);
    end if;
  end loop;
end $$;
revoke all on table public.pickem_players, public.pickem_duels, public.pickem_voters, public.pickem_bets from public;

-- ---------------------------------------------------------------------------
-- Seed: players and duels (public information, upserted).
-- ---------------------------------------------------------------------------
insert into public.pickem_players (key, name, sort) values
  ('sportmild#3294',    'Teno',    1),
  ('bodyunity#5693',    'Pini',    2),
  ('hectras#euw',       'Hector',  3),
  ('noahscissors#6673', 'Ausini',  4),
  ('joinjesus#4825',    'Miguelo', 5),
  ('colorgina#1270',    'Tostini', 6)
on conflict (key) do update set name = excluded.name, sort = excluded.sort;

insert into public.pickem_duels (id, a_key, b_key, metric, label, sort) values
  ('teno-pini',       'sportmild#3294', 'bodyunity#5693',    'lp',    'Más LP ganados en el reto', 1),
  ('hector-ausini',   'hectras#euw',    'noahscissors#6673', 'games', 'Más partidas jugadas',      2),
  ('miguelo-tostini', 'joinjesus#4825', 'colorgina#1270',    'kda',   'Mejor KDA',                 3)
on conflict (id) do update set a_key = excluded.a_key, b_key = excluded.b_key,
  metric = excluded.metric, label = excluded.label, sort = excluded.sort;

-- ---------------------------------------------------------------------------
-- Internal helper: voter id for a code, or null. Not exposed to API roles.
-- Codes are normalized (uppercase, only letters and digits) so "abcd-2345" == "ABCD2345".
-- ---------------------------------------------------------------------------
create or replace function public.pickem_voter_for(p_code text)
returns smallint
language sql
stable
security definer
set search_path = ''
as $$
  select v.id
  from public.pickem_voters v
  where length(coalesce(p_code, '')) between 1 and 64
    and v.code_hash = encode(
      pg_catalog.sha256(pg_catalog.convert_to(
        v.salt || pg_catalog.upper(pg_catalog.regexp_replace(p_code, '[^A-Za-z0-9]', '', 'g')), 'UTF8')),
      'hex')
$$;

-- Players and duels as JSON (shared by status and reveal).
create or replace function public.pickem_setup_json()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'closesAt', public.pickem_closes_at(),
    'players', coalesce((select jsonb_agg(jsonb_build_object('key', p.key, 'name', p.name) order by p.sort)
                         from public.pickem_players p), '[]'::jsonb),
    'duels', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'a', d.a_key, 'b', d.b_key,
                                                           'metric', d.metric, 'label', d.label) order by d.sort)
                       from public.pickem_duels d), '[]'::jsonb))
$$;

-- ---------------------------------------------------------------------------
-- Public RPCs
-- ---------------------------------------------------------------------------

-- Who has voted (label and last update only, never the contents), plus the setup.
create or replace function public.pickem_status()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select public.pickem_setup_json() || jsonb_build_object(
    'now', now(),
    'closed', now() >= public.pickem_closes_at(),
    'voterCount', (select count(*) from public.pickem_voters),
    'voted', coalesce((select jsonb_agg(jsonb_build_object('label', v.label, 'votedAt', b.updated_at)
                                         order by b.updated_at)
                       from public.pickem_bets b join public.pickem_voters v on v.id = b.voter_id), '[]'::jsonb))
$$;

-- Saves or replaces the bet of the voter that owns p_code. Errors (HTTP 400 through PostgREST):
--   pickem_closed, invalid_code, invalid_ranking, invalid_last, invalid_duels.
create or replace function public.pickem_submit(p_code text, p_ranking text[], p_last text, p_duels jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_id      smallint;
  v_players int;
  v_label   text;
  v_at      timestamptz;
begin
  if now() >= public.pickem_closes_at() then
    raise exception 'pickem_closed' using errcode = 'P0001';
  end if;

  v_id := public.pickem_voter_for(p_code);
  if v_id is null then
    raise exception 'invalid_code' using errcode = 'P0001';
  end if;

  -- ranking: every player exactly once
  select count(*) into v_players from public.pickem_players;
  if p_ranking is null
     or coalesce(array_ndims(p_ranking), 0) <> 1
     or coalesce(array_length(p_ranking, 1), 0) <> v_players
     or (select count(distinct x) from unnest(p_ranking) x) <> v_players
     or exists (select 1 from unnest(p_ranking) x
                where x is null or not exists (select 1 from public.pickem_players p where p.key = x)) then
    raise exception 'invalid_ranking' using errcode = 'P0001';
  end if;

  if p_last is null or not exists (select 1 from public.pickem_players p where p.key = p_last) then
    raise exception 'invalid_last' using errcode = 'P0001';
  end if;

  -- duels: an object with exactly one answer per duel, each one of its two players
  if p_duels is null or jsonb_typeof(p_duels) <> 'object'
     or (select count(*) from jsonb_object_keys(p_duels)) <> (select count(*) from public.pickem_duels)
     or exists (select 1 from public.pickem_duels d
                where jsonb_typeof(p_duels -> d.id) is distinct from 'string'
                   or (p_duels ->> d.id) not in (d.a_key, d.b_key)) then
    raise exception 'invalid_duels' using errcode = 'P0001';
  end if;

  insert into public.pickem_bets as b (voter_id, ranking, last_key, duels)
  values (v_id, p_ranking, p_last, p_duels)
  on conflict (voter_id) do update
    set ranking = excluded.ranking, last_key = excluded.last_key,
        duels = excluded.duels, updated_at = now()
  returning b.updated_at into v_at;

  select v.label into v_label from public.pickem_voters v where v.id = v_id;
  return jsonb_build_object('label', v_label, 'votedAt', v_at);
end
$$;

-- The caller's own bet (so a voter can check or edit it). Needs that voter's code.
create or replace function public.pickem_mine(p_code text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_id  smallint;
  v_out jsonb;
begin
  v_id := public.pickem_voter_for(p_code);
  if v_id is null then
    raise exception 'invalid_code' using errcode = 'P0001';
  end if;
  select jsonb_build_object('label', v.label,
           'bet', case when b.voter_id is null then null else jsonb_build_object(
             'ranking', to_jsonb(b.ranking), 'last', b.last_key, 'duels', b.duels, 'votedAt', b.updated_at) end)
    into v_out
  from public.pickem_voters v left join public.pickem_bets b on b.voter_id = v.id
  where v.id = v_id;
  return v_out;
end
$$;

-- Every bet with its voter label. Refuses before the deadline (error pickem_not_closed).
-- The result is exactly what scripts/export_picks.py writes to docs/data/picks.json.
create or replace function public.pickem_reveal()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if now() < public.pickem_closes_at() then
    raise exception 'pickem_not_closed' using errcode = 'P0001';
  end if;
  return public.pickem_setup_json() || jsonb_build_object(
    'bets', coalesce((select jsonb_agg(jsonb_build_object(
                         'label', v.label, 'ranking', to_jsonb(b.ranking), 'last', b.last_key,
                         'duels', b.duels, 'votedAt', b.updated_at) order by b.updated_at)
                      from public.pickem_bets b join public.pickem_voters v on v.id = b.voter_id), '[]'::jsonb));
end
$$;

-- ---------------------------------------------------------------------------
-- Function privileges: only the four public RPCs are callable by API roles.
-- (Postgres and Supabase grant EXECUTE to PUBLIC / anon by default, so revoke first.)
-- ---------------------------------------------------------------------------
revoke all on function public.pickem_closes_at()                    from public;
revoke all on function public.pickem_voter_for(text)                from public;
revoke all on function public.pickem_setup_json()                   from public;
revoke all on function public.pickem_status()                       from public;
revoke all on function public.pickem_submit(text, text[], text, jsonb) from public;
revoke all on function public.pickem_mine(text)                     from public;
revoke all on function public.pickem_reveal()                       from public;

do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke all on function public.pickem_closes_at(), public.pickem_voter_for(text), public.pickem_setup_json() from %I', r);
      execute format('grant execute on function public.pickem_status(), public.pickem_submit(text, text[], text, jsonb), public.pickem_mine(text), public.pickem_reveal() to %I', r);
    end if;
  end loop;
end $$;
