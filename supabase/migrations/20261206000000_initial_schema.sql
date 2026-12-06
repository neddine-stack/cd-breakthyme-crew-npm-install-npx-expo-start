-- Crew Event: initial schema and row-level security.
-- Run this migration in Supabase SQL Editor (or `supabase db push`).

create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null default '',
  role text not null default 'crew' check (role in ('admin', 'crew')),
  created_at timestamptz not null default now()
);

create table if not exists public.events (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(trim(title)) > 0),
  description text,
  location text not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  pay_amount numeric(10,2) not null default 0 check (pay_amount >= 0),
  status text not null default 'open' check (status in ('open', 'cancelled', 'completed')),
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint events_valid_time check (ends_at > starts_at)
);

create table if not exists public.applications (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  payment_status text not null default 'unpaid' check (payment_status in ('unpaid', 'paid')),
  check_in_at timestamptz,
  check_out_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (event_id, user_id),
  constraint applications_checkout_after_checkin check (check_out_at is null or (check_in_at is not null and check_out_at >= check_in_at))
);

create index if not exists events_status_starts_idx on public.events(status, starts_at);
create index if not exists applications_user_created_idx on public.applications(user_id, created_at desc);
create index if not exists applications_event_idx on public.applications(event_id);

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid()) and p.role = 'admin'
  );
$$;
revoke all on function public.is_admin() from public;
grant execute on function public.is_admin() to authenticated;

-- Automatically create a least-privilege crew profile on signup.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, full_name, role)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'full_name', ''), 'crew')
  on conflict (id) do nothing;
  return new;
end;
$$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
after insert on auth.users
for each row execute procedure public.handle_new_user();

-- Do not allow a crew member to promote themself by changing their profile row.
create or replace function public.protect_profile_role()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.role is distinct from old.role
     and (select auth.uid()) is not null
     and not public.is_admin() then
    raise exception 'Only an admin can change account roles';
  end if;
  return new;
end;
$$;
drop trigger if exists protect_profile_role_trigger on public.profiles;
create trigger protect_profile_role_trigger
before update on public.profiles
for each row execute procedure public.protect_profile_role();

create or replace function public.set_application_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;
drop trigger if exists applications_updated_at on public.applications;
create trigger applications_updated_at
before update on public.applications
for each row execute procedure public.set_application_updated_at();

alter table public.profiles enable row level security;
alter table public.events enable row level security;
alter table public.applications enable row level security;

drop policy if exists "Users and admins can read profiles" on public.profiles;
create policy "Users and admins can read profiles" on public.profiles
for select to authenticated using (id = (select auth.uid()) or (select public.is_admin()));
drop policy if exists "Users can create own crew profile" on public.profiles;
create policy "Users can create own crew profile" on public.profiles
for insert to authenticated with check (id = (select auth.uid()) and role = 'crew');
drop policy if exists "Users can update own profile or admin can update any" on public.profiles;
create policy "Users can update own profile or admin can update any" on public.profiles
for update to authenticated using (id = (select auth.uid()) or (select public.is_admin()))
with check (id = (select auth.uid()) or (select public.is_admin()));

drop policy if exists "Authenticated users can view events" on public.events;
create policy "Authenticated users can view events" on public.events
for select to authenticated using (true);
drop policy if exists "Admins can create events" on public.events;
create policy "Admins can create events" on public.events
for insert to authenticated with check ((select public.is_admin()) and created_by = (select auth.uid()));
drop policy if exists "Admins can update events" on public.events;
create policy "Admins can update events" on public.events
for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
drop policy if exists "Admins can delete events" on public.events;
create policy "Admins can delete events" on public.events
for delete to authenticated using ((select public.is_admin()));

drop policy if exists "Crew can read own applications and admins can read all" on public.applications;
create policy "Crew can read own applications and admins can read all" on public.applications
for select to authenticated using (user_id = (select auth.uid()) or (select public.is_admin()));
drop policy if exists "Crew can apply for open events" on public.applications;
create policy "Crew can apply for open events" on public.applications
for insert to authenticated with check (
  user_id = (select auth.uid()) and status = 'pending' and payment_status = 'unpaid'
  and check_in_at is null and check_out_at is null
  and exists (select 1 from public.events e where e.id = event_id and e.status = 'open')
);
drop policy if exists "Admins can manage applications" on public.applications;
create policy "Admins can manage applications" on public.applications
for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
drop policy if exists "Admins can delete applications" on public.applications;
create policy "Admins can delete applications" on public.applications
for delete to authenticated using ((select public.is_admin()));

-- Crew attendance is performed through narrow RPCs, not direct table updates.
create or replace function public.check_in(application_id uuid)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare attendance_time timestamptz;
begin
  if (select auth.uid()) is null then raise exception 'Authentication required'; end if;
  update public.applications a
     set check_in_at = now(), updated_at = now()
   where a.id = application_id
     and a.user_id = (select auth.uid())
     and a.status = 'approved'
     and a.check_in_at is null
  returning a.check_in_at into attendance_time;
  if attendance_time is null then raise exception 'Application is not approved or is already checked in'; end if;
  return attendance_time;
end;
$$;

create or replace function public.check_out(application_id uuid)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare attendance_time timestamptz;
begin
  if (select auth.uid()) is null then raise exception 'Authentication required'; end if;
  update public.applications a
     set check_out_at = now(), updated_at = now()
   where a.id = application_id
     and a.user_id = (select auth.uid())
     and a.status = 'approved'
     and a.check_in_at is not null
     and a.check_out_at is null
  returning a.check_out_at into attendance_time;
  if attendance_time is null then raise exception 'Application must be approved and checked in before check-out'; end if;
  return attendance_time;
end;
$$;
revoke all on function public.check_in(uuid) from public;
revoke all on function public.check_out(uuid) from public;
grant execute on function public.check_in(uuid) to authenticated;
grant execute on function public.check_out(uuid) to authenticated;

-- Table privileges complement RLS; there are no client-side service-role credentials.
grant usage on schema public to authenticated;
grant select, insert, update on public.profiles to authenticated;
grant select, insert, update, delete on public.events to authenticated;
grant select, insert, update, delete on public.applications to authenticated;
