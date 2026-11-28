-- Run once in Supabase: Dashboard -> SQL Editor -> New query -> paste -> Run.
-- One profile row per user, and one progress row per user per event.
-- Row-level security means each signed-in user can only read and write their own rows.

create table if not exists public.profiles (
  user_id    uuid primary key references auth.users on delete cascade,
  name       text,
  data       jsonb not null default '{}'::jsonb,   -- { events: [...], t }
  updated_at timestamptz not null default now()
);

create table if not exists public.progress (
  user_id    uuid not null references auth.users on delete cascade,
  event      text not null,
  data       jsonb not null default '{}'::jsonb,   -- attempts, qstats, flags, in-progress tests
  updated_at timestamptz not null default now(),
  primary key (user_id, event)
);

alter table public.profiles enable row level security;
alter table public.progress enable row level security;

drop policy if exists "own profile" on public.profiles;
create policy "own profile" on public.profiles
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "own progress" on public.progress;
create policy "own progress" on public.progress
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
