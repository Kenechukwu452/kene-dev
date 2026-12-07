-- Fitness and diet tracker: database for kenechukwuogbuagu.dev/tracker
-- Run once in the Supabase dashboard: SQL Editor -> New query -> paste this file -> Run.
-- Every table has row-level security: a signed-in user can read and write only their own rows,
-- and visitors who are not signed in can read nothing. The page uses the public (anon/publishable)
-- key, which is safe to publish only because of these policies. Never put the service_role or
-- secret key in the site.

create table if not exists public.weights (
  id         bigint generated always as identity primary key,
  user_id    uuid not null default auth.uid() references auth.users on delete cascade,
  day        date not null,
  kg         numeric(5,2) not null check (kg > 0 and kg < 500),
  note       text check (char_length(note) <= 500),
  created_at timestamptz not null default now(),
  unique (user_id, day)
);

create table if not exists public.meals (
  id         bigint generated always as identity primary key,
  user_id    uuid not null default auth.uid() references auth.users on delete cascade,
  day        date not null,
  meal       text not null check (meal in ('breakfast', 'lunch', 'dinner', 'snack')),
  name       text not null check (char_length(name) between 1 and 200),
  kcal       integer not null default 0 check (kcal >= 0 and kcal < 20000),
  protein_g  numeric(6,1) not null default 0 check (protein_g >= 0),
  created_at timestamptz not null default now()
);

create table if not exists public.workouts (
  id          bigint generated always as identity primary key,
  user_id     uuid not null default auth.uid() references auth.users on delete cascade,
  day         date not null,
  kind        text not null check (char_length(kind) between 1 and 60),
  minutes     integer check (minutes >= 0 and minutes < 1440),
  distance_km numeric(6,2) check (distance_km >= 0),
  details     text check (char_length(details) <= 2000),
  created_at  timestamptz not null default now()
);

create table if not exists public.habits (
  id         bigint generated always as identity primary key,
  user_id    uuid not null default auth.uid() references auth.users on delete cascade,
  day        date not null,
  water_ml   integer check (water_ml >= 0 and water_ml < 20000),
  steps      integer check (steps >= 0 and steps < 200000),
  sleep_h    numeric(4,2) check (sleep_h >= 0 and sleep_h <= 24),
  created_at timestamptz not null default now(),
  unique (user_id, day)
);

create table if not exists public.settings (
  user_id         uuid primary key default auth.uid() references auth.users on delete cascade,
  kcal_target     integer,
  protein_target  integer,
  goal_kg         numeric(5,2),
  water_target_ml integer,
  steps_target    integer,
  sleep_target_h  numeric(4,2),
  pin_hash        text check (pin_hash is null or char_length(pin_hash) = 64),  -- screen-lock PIN, SHA-256
  updated_at      timestamptz not null default now()
);

create index if not exists meals_user_day    on public.meals (user_id, day);
create index if not exists workouts_user_day on public.workouts (user_id, day);

-- Allowlist: the only account(s) that may use the tracker. Add yourself AFTER your first sign-in (README, step 8):
--   insert into public.allowed_users (user_id) select id from auth.users where email = 'YOUR-GMAIL-ADDRESS';
-- Keep the e-mail address out of this file: the repository is public.
create table if not exists public.allowed_users (
  user_id uuid primary key references auth.users on delete cascade
);
alter table public.allowed_users enable row level security;
drop policy if exists "see own entry" on public.allowed_users;
create policy "see own entry" on public.allowed_users for select to authenticated
  using ((select auth.uid()) = user_id);

-- Row-level security: own rows only, and only for an allowlisted account
do $$
declare t text;
begin
  foreach t in array array['weights', 'meals', 'workouts', 'habits', 'settings'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "own rows" on public.%I', t);
    execute format('create policy "own rows" on public.%I for all to authenticated '
                   'using ((select auth.uid()) = user_id and exists (select 1 from public.allowed_users a where a.user_id = (select auth.uid()))) '
                   'with check ((select auth.uid()) = user_id and exists (select 1 from public.allowed_users a where a.user_id = (select auth.uid())))', t);
  end loop;
end $$;
