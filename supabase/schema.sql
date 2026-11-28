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

-- Newer Supabase projects don't expose new tables automatically; signed-in users need these grants.
-- (The policies below still limit each user to their own rows. Signed-out visitors get nothing.)
grant select, insert, update, delete on public.profiles, public.progress to authenticated;

alter table public.profiles enable row level security;
alter table public.progress enable row level security;

drop policy if exists "own profile" on public.profiles;
create policy "own profile" on public.profiles
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "own progress" on public.progress;
create policy "own progress" on public.progress
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- ============ Test uploads (teammates submit tests; admins convert them) ============
-- Safe to re-run this whole file.

create table if not exists public.admins (
  user_id uuid primary key references auth.users on delete cascade
);
alter table public.admins enable row level security;   -- no policies: only readable via is_admin()

create or replace function public.is_admin() returns boolean
  language sql stable security definer set search_path = public
  as $$ select exists (select 1 from public.admins where user_id = auth.uid()) $$;
grant execute on function public.is_admin() to authenticated;

create table if not exists public.uploads (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users on delete cascade,
  uploader   text,
  event      text not null,
  tournament text,
  year       int,
  notes      text,
  files      jsonb not null default '[]'::jsonb,   -- [{name, path, size}]
  status     text not null default 'pending' check (status in ('pending', 'converted', 'rejected')),
  admin_note text,
  created_at timestamptz not null default now()
);
alter table public.uploads enable row level security;
grant select, insert, update on public.uploads to authenticated;
grant select, update on public.uploads to service_role;   -- tools/uploads.py (secret key) lists and marks uploads

drop policy if exists "submit uploads" on public.uploads;
create policy "submit uploads" on public.uploads for insert to authenticated
  with check (user_id = auth.uid() and status = 'pending');
drop policy if exists "see own uploads, admins see all" on public.uploads;
create policy "see own uploads, admins see all" on public.uploads for select to authenticated
  using (user_id = auth.uid() or public.is_admin());
drop policy if exists "admins update uploads" on public.uploads;
create policy "admins update uploads" on public.uploads for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- private file bucket, 50 MB per file, PDFs / Word docs / images only
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('uploads', 'uploads', false, 52428800, array[
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/msword', 'image/png', 'image/jpeg'])
on conflict (id) do nothing;

-- files go in uploads/<user id>/<upload id>/<file>; you can add to your own folder, admins can read everything
drop policy if exists "upload into own folder" on storage.objects;
create policy "upload into own folder" on storage.objects for insert to authenticated
  with check (bucket_id = 'uploads' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "read own files, admins read all" on storage.objects;
create policy "read own files, admins read all" on storage.objects for select to authenticated
  using (bucket_id = 'uploads' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin()));
