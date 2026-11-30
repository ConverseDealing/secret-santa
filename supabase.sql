-- =====================================================================
-- Secret Santa — Supabase schema
-- Run once in Supabase → SQL Editor → New query → paste everything → Run.
-- At the bottom, put the admin password (no e-mail is used anywhere).
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------- tables ----------
-- Admin: a password (stored only as a bcrypt hash) unlocks admin rights for the current device.
create table if not exists public.admin_secret (
  id   int primary key default 1 check (id = 1),
  hash text not null
);
create table if not exists public.admin_users (
  uid        uuid primary key,
  created_at timestamptz not null default now()
);
create table if not exists public.admin_attempts (
  at timestamptz not null default now()
);

create table if not exists public.settings (
  id            int primary key default 1 check (id = 1),
  title         text   not null default 'Գաղտնի Ձմեռ Պապ' check (char_length(title) between 1 and 60),
  amount        bigint not null default 5000 check (amount > 0),
  exchange_date date
);
insert into public.settings (id) values (1) on conflict do nothing;

create table if not exists public.participants (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (char_length(name) between 1 and 60),
  created_at timestamptz not null default now()
);
create unique index if not exists participants_name_uq on public.participants (lower(name));

-- Which device (anonymous account) chose which name: one name per device, one device per name.
create table if not exists public.claims (
  participant_id uuid primary key references public.participants(id) on delete cascade,
  user_id        uuid not null unique,
  created_at     timestamptz not null default now()
);

-- Who gives to whom. Written only by draw_my(); readable only by the giver and the admin.
create table if not exists public.draws (
  giver_id    uuid primary key references public.participants(id) on delete restrict,
  receiver_id uuid not null unique references public.participants(id) on delete restrict,
  created_at  timestamptz not null default now(),
  check (giver_id <> receiver_id)
);

create table if not exists public.wishes (
  id             uuid primary key default gen_random_uuid(),
  participant_id uuid not null references public.participants(id) on delete cascade,
  text           text not null check (char_length(text) between 1 and 200),
  url            text not null default '' check (char_length(url) <= 400),
  img            text not null default '' check (char_length(img) <= 400000),
  created_at     timestamptz not null default now()
);
create index if not exists wishes_participant_idx on public.wishes (participant_id);

-- ---------- helpers ----------
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and exists (select 1 from public.admin_users a where a.uid = auth.uid());
$$;

create or replace function public.my_pid() returns uuid
language sql stable security definer set search_path = public as $$
  select participant_id from public.claims where user_id = auth.uid();
$$;

-- ---------- row level security ----------
alter table public.admin_secret   enable row level security;
alter table public.admin_users    enable row level security;
alter table public.admin_attempts enable row level security;
alter table public.settings     enable row level security;
alter table public.participants enable row level security;
alter table public.claims       enable row level security;
alter table public.draws        enable row level security;
alter table public.wishes       enable row level security;

drop policy if exists settings_read   on public.settings;
drop policy if exists settings_admin  on public.settings;
create policy settings_read  on public.settings for select to authenticated using (true);
create policy settings_admin on public.settings for update to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists participants_read  on public.participants;
drop policy if exists participants_admin on public.participants;
create policy participants_read  on public.participants for select to authenticated using (true);
create policy participants_admin on public.participants for all    to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists claims_read  on public.claims;
drop policy if exists claims_admin on public.claims;
create policy claims_read  on public.claims for select to authenticated using (true);
create policy claims_admin on public.claims for delete to authenticated using (public.is_admin());

drop policy if exists draws_read  on public.draws;
drop policy if exists draws_admin on public.draws;
create policy draws_read  on public.draws for select to authenticated using (public.is_admin() or giver_id = public.my_pid());
create policy draws_admin on public.draws for delete to authenticated using (public.is_admin());

drop policy if exists wishes_read   on public.wishes;
drop policy if exists wishes_insert on public.wishes;
drop policy if exists wishes_delete on public.wishes;
create policy wishes_read   on public.wishes for select to authenticated using (true);
create policy wishes_insert on public.wishes for insert to authenticated
  with check (participant_id = public.my_pid()
              and (select count(*) from public.wishes w where w.participant_id = public.my_pid()) < 15);
create policy wishes_delete on public.wishes for delete to authenticated
  using (participant_id = public.my_pid() or public.is_admin());

-- ---------- game actions ----------
-- Bind the current device to a participant name.
create or replace function public.claim_name(p uuid) returns uuid
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not_signed_in'; end if;
  if exists (select 1 from claims where user_id = auth.uid()) then raise exception 'already_claimed'; end if;
  if not exists (select 1 from participants where id = p) then raise exception 'no_participant'; end if;
  insert into claims (participant_id, user_id) values (p, auth.uid());
  return p;
exception when unique_violation then
  raise exception 'name_taken';
end $$;

-- Draw a receiver for the current device's participant (or return the existing one).
-- Runs on the server under a lock: never yourself, every name at most once,
-- and the last person is never left with only their own name.
create or replace function public.draw_my()
returns table (receiver_id uuid, receiver_name text)
language plpgsql security definer set search_path = public as $$
declare
  me uuid; c uuid; g_cnt int; g_last uuid; f_cnt int; last_free boolean;
begin
  select cl.participant_id into me from claims cl where cl.user_id = auth.uid();
  if me is null then raise exception 'no_claim'; end if;

  perform pg_advisory_xact_lock(hashtext('secret_santa_draw'));

  select d.receiver_id into c from draws d where d.giver_id = me;
  if c is null then
    -- givers still waiting after me
    select count(*), (array_agg(p.id))[1] into g_cnt, g_last
      from participants p
     where p.id <> me and not exists (select 1 from draws d where d.giver_id = p.id);
    -- receivers still free
    select count(*) into f_cnt
      from participants p
     where not exists (select 1 from draws d where d.receiver_id = p.id);
    last_free := g_last is not null and not exists (select 1 from draws d where d.receiver_id = g_last);

    select p.id into c
      from participants p
     where p.id <> me
       and not exists (select 1 from draws d where d.receiver_id = p.id)
       and not (g_cnt = 1 and last_free and f_cnt = 2 and p.id <> g_last)
     order by random()
     limit 1;

    if c is null then raise exception 'no_free_name'; end if;
    insert into draws (giver_id, receiver_id) values (me, c);
  end if;

  return query select p.id, p.name from participants p where p.id = c;
end $$;

-- Admin: unlock with the password (max 10 wrong attempts per 10 minutes, for everyone together).
create or replace function public.admin_login(pw text) returns boolean
language plpgsql volatile security definer set search_path = public, extensions as $$
declare h text;
begin
  if auth.uid() is null then raise exception 'not_signed_in'; end if;
  delete from admin_attempts where at < now() - interval '1 day';
  if (select count(*) from admin_attempts where at > now() - interval '10 minutes') >= 10 then
    raise exception 'too_many_attempts';
  end if;
  select hash into h from admin_secret where id = 1;
  if h is not null and crypt(coalesce(pw, ''), h) = h then
    insert into admin_users (uid) values (auth.uid()) on conflict do nothing;
    return true;
  end if;
  insert into admin_attempts default values;
  return false;
end $$;

create or replace function public.admin_logout() returns void
language sql volatile security definer set search_path = public as $$
  delete from public.admin_users where uid = auth.uid();
$$;

-- Admin: progress per participant (claimed / drawn) without revealing who got whom.
create or replace function public.admin_status()
returns table (participant_id uuid, claimed boolean, drew boolean)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'not_admin'; end if;
  return query
    select p.id,
           exists (select 1 from claims c where c.participant_id = p.id),
           exists (select 1 from draws d where d.giver_id = p.id)
      from participants p;
end $$;

-- Admin: wipe all choices and draws (participants and wishes stay).
create or replace function public.admin_reset_all() returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'not_admin'; end if;
  delete from draws where true;
  delete from claims where true;
end $$;

-- ---------- permissions ----------
revoke all on function public.is_admin(), public.my_pid(), public.claim_name(uuid), public.draw_my(),
                       public.admin_login(text), public.admin_logout(),
                       public.admin_status(), public.admin_reset_all() from public, anon;
grant execute on function public.is_admin(), public.my_pid(), public.claim_name(uuid), public.draw_my(),
                          public.admin_login(text), public.admin_logout(),
                          public.admin_status(), public.admin_reset_all() to authenticated;

-- ---------- realtime (live updates) ----------
do $$
declare t text;
begin
  foreach t in array array['settings','participants','claims','wishes'] loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

-- ---------- admin ----------
-- ⬇ Replace ADMIN_PASSWORD_HERE with your admin password, then run.
--   To change it later, run only this statement again with the new password.
insert into public.admin_secret (id, hash) values (1, crypt('V.094039153.V', gen_salt('bf')))
on conflict (id) do update set hash = excluded.hash;
