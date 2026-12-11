-- =====================================================================
-- Ranjumon database setup. Run this ONCE in Supabase > SQL Editor.
-- Before running: replace the two example emails and names at the
-- bottom of section 1 with your real ones.
-- =====================================================================

-- 1. Who is allowed in ---------------------------------------------------
create table if not exists public.allowed_emails (
  email        text primary key check (email = lower(email)),
  display_name text not null
);

-- >>> EDIT THESE TWO LINES <<<  (emails must be lowercase)
insert into public.allowed_emails (email, display_name) values
  ('monishgowda045@gmail.com',  'Mon'),
  ('ranjushree003@.gmail.com', 'Ranju')
on conflict (email) do update set display_name = excluded.display_name;

-- True only when the logged-in user's email is on the list above.
create or replace function public.is_allowed()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.allowed_emails
    where email = lower(coalesce(auth.jwt() ->> 'email', ''))
  );
$$;

revoke all on function public.is_allowed() from public, anon;
grant execute on function public.is_allowed() to authenticated;

-- 2. Categories ----------------------------------------------------------
create table if not exists public.categories (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (length(trim(name)) between 1 and 40),
  emoji      text not null default '📍',
  sort       int  not null default 100,
  created_at timestamptz not null default now()
);
create unique index if not exists categories_name_uniq on public.categories (lower(name));

insert into public.categories (name, emoji, sort) values
  ('Restaurant',  '🍽️', 1),
  ('Cafe',        '☕',  2),
  ('Pub',         '🍺', 3),
  ('Hotel',       '🏨', 4),
  ('Sightseeing', '📸', 5),
  ('Shopping',    '🛍️', 6)
on conflict do nothing;

-- 3. Places --------------------------------------------------------------
create table if not exists public.places (
  id             uuid primary key default gen_random_uuid(),
  name           text not null check (length(trim(name)) between 1 and 120),
  city           text not null check (length(trim(city)) between 1 and 60),
  area           text,
  category_id    uuid references public.categories(id) on delete set null,
  maps_url       text check (maps_url is null or maps_url ~* '^https?://'),
  note           text check (note is null or length(note) <= 1000),
  status         text not null default 'want' check (status in ('want', 'been')),
  added_by_email text not null default lower(coalesce(auth.jwt() ->> 'email', '')),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index if not exists places_city_idx on public.places (lower(city));

create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  new.added_by_email := old.added_by_email;  -- "added by" never changes
  return new;
end;
$$;

drop trigger if exists places_touch on public.places;
create trigger places_touch before update on public.places
  for each row execute function public.touch_updated_at();

-- 4. Security: lock everything, then open it only to the two of you ------
alter table public.allowed_emails enable row level security;
alter table public.categories     enable row level security;
alter table public.places         enable row level security;

revoke all on public.allowed_emails, public.categories, public.places from anon;

drop policy if exists "allowed read names" on public.allowed_emails;
create policy "allowed read names" on public.allowed_emails
  for select to authenticated using (public.is_allowed());

drop policy if exists "allowed all categories" on public.categories;
create policy "allowed all categories" on public.categories
  for all to authenticated using (public.is_allowed()) with check (public.is_allowed());

drop policy if exists "allowed all places" on public.places;
create policy "allowed all places" on public.places
  for all to authenticated using (public.is_allowed()) with check (public.is_allowed());

-- Nobody can edit the allowlist from the app. Change it here in SQL only.
revoke insert, update, delete on public.allowed_emails from authenticated;

-- 5. Keep-alive ping (used by the daily GitHub Action) --------------------
-- Returns only the word 'ok'. Exposes no data.
create or replace function public.ping()
returns text language sql stable as $$ select 'ok'::text $$;
grant execute on function public.ping() to anon, authenticated;

-- 6. Live updates between both phones ------------------------------------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin
      alter publication supabase_realtime add table public.places;
    exception when duplicate_object then null;
    end;
    begin
      alter publication supabase_realtime add table public.categories;
    exception when duplicate_object then null;
    end;
  end if;
end $$;
