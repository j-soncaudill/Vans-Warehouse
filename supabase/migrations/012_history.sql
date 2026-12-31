-- Floorcast — who had each box, and a safety net.
--
-- SAFE ON A LIVE DATABASE: this adds two tables, one column on two tables and
-- the triggers that fill them in. Every box, return, badge and photo is kept.
-- Running it twice is fine.
--
-- Paste this whole file into Supabase → SQL Editor → New query → Run.

begin;

-- ------------------------------------------------------ who had it

-- One row each time a box (or one piece) goes out or comes back. The database
-- writes these itself, so every phone and the station are covered.
create table if not exists public.package_events (
  id           bigint generated always as identity primary key,
  package_code text not null references public.packages (code) on update cascade on delete cascade,
  piece        smallint,                    -- null = a single box
  kind         text not null check (kind in ('out', 'back')),
  who          text,                        -- who took it, or who brought it back
  at           timestamptz not null default now(),
  constraint package_events_once unique nulls not distinct (package_code, piece, kind, at)
);

alter table public.package_events enable row level security;
-- The app reads this and can add to it (restoring a backup), never change or erase it.
revoke all on public.package_events from anon, authenticated;
grant select, insert on public.package_events to anon, authenticated;
drop policy if exists package_events_anon_read on public.package_events;
create policy package_events_anon_read on public.package_events for select to anon, authenticated using (true);
drop policy if exists package_events_anon_add on public.package_events;
create policy package_events_anon_add on public.package_events for insert to anon, authenticated with check (true);

-- Who brought it back. Sent along with "back on the floor".
alter table public.packages add column if not exists returned_by text;
alter table public.package_pieces add column if not exists returned_by text;

create or replace function public.clear_returned_by()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.returned_by := null;
  return new;
end;
$$;
drop trigger if exists packages_clear_returned_by on public.packages;
create trigger packages_clear_returned_by before update on public.packages
for each row when (new.status = 'checked_out' and old.status = 'on_floor') execute function public.clear_returned_by();
drop trigger if exists package_pieces_clear_returned_by on public.package_pieces;
create trigger package_pieces_clear_returned_by before update on public.package_pieces
for each row when (new.status = 'checked_out' and old.status = 'on_floor') execute function public.clear_returned_by();

create or replace function public.log_custody()
returns trigger language plpgsql set search_path = '' as $$
declare
  v_code text;
  v_piece smallint;
  v_by text := new.returned_by;
begin
  if current_setting('floorcast.quiet', true) = 'on' then return null; end if;
  if tg_table_name = 'packages' then
    -- A delivery of several is logged piece by piece.
    if coalesce(new.piece_count, 1) > 1 then return null; end if;
    v_code := new.code;
  else
    v_code := new.package_code;
    v_piece := new.n;
    -- The whole delivery came back at once: the name is on the delivery.
    if v_by is null and pg_trigger_depth() > 1 then
      select returned_by into v_by from public.packages where code = v_code;
    end if;
  end if;
  insert into public.package_events (package_code, piece, kind, who, at)
  values (v_code, v_piece,
          case when new.status = 'checked_out' then 'out' else 'back' end,
          case when new.status = 'checked_out' then new.checked_out_to else v_by end,
          case when new.status = 'checked_out' then coalesce(new.checked_out_at, now()) else now() end)
  on conflict do nothing;
  return null;
end;
$$;
drop trigger if exists packages_log_custody on public.packages;
create trigger packages_log_custody after update on public.packages
for each row when (new.status is distinct from old.status) execute function public.log_custody();
drop trigger if exists package_pieces_log_custody on public.package_pieces;
create trigger package_pieces_log_custody after update on public.package_pieces
for each row when (new.status is distinct from old.status) execute function public.log_custody();

-- What is already known: the last person to take each box, even if it's back.
insert into public.package_events (package_code, piece, kind, who, at)
select code, null, 'out', checked_out_to, checked_out_at from public.packages
where coalesce(piece_count, 1) < 2 and checked_out_to is not null and checked_out_at is not null
on conflict do nothing;
insert into public.package_events (package_code, piece, kind, who, at)
select package_code, n, 'out', checked_out_to, checked_out_at from public.package_pieces
where checked_out_to is not null and checked_out_at is not null
on conflict do nothing;

-- ------------------------------------------------------ safety net

-- What every changed or deleted row said before. It's in its own schema, which
-- the website can't reach: only someone signed in to Supabase can read it.
create schema if not exists floorcast_log;
revoke all on schema floorcast_log from public, anon, authenticated;
create table if not exists floorcast_log.changes (
  id   bigint generated always as identity primary key,
  at   timestamptz not null default now(),
  tx   bigint not null default txid_current(), -- rows changed together share this
  tbl  text not null,
  op   text not null,                          -- UPDATE or DELETE
  key  text,                                   -- the box code, or the row's id
  was  jsonb not null                          -- DELETE: the whole row. UPDATE: the old values of what changed
);
create index if not exists changes_key_idx on floorcast_log.changes (key, at desc);
create index if not exists changes_tx_idx on floorcast_log.changes (tx);
alter table floorcast_log.changes enable row level security;
revoke all on floorcast_log.changes from public, anon, authenticated;

create or replace function floorcast_log.keep()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  o jsonb := to_jsonb(old);
  n jsonb;
  d jsonb := o;
begin
  if tg_op = 'UPDATE' then
    n := to_jsonb(new);
    select jsonb_object_agg(e.key, e.value) into d from jsonb_each(o) e
      where e.key <> 'updated_at' and n -> e.key is distinct from e.value;
    if d is null then return null; end if;
  end if;
  insert into floorcast_log.changes (tbl, op, key, was)
  values (tg_table_name, tg_op, coalesce(o ->> 'code', o ->> 'package_code', o ->> 'id'),
          case when tg_op = 'UPDATE' then d || jsonb_strip_nulls(jsonb_build_object('id', o -> 'id', 'n', o -> 'n')) else d end);
  return null;
end;
$$;
revoke all on function floorcast_log.keep() from public, anon, authenticated;

do $$
declare t text;
begin
  foreach t in array array['packages', 'package_pieces', 'package_moves', 'package_events', 'returns', 'employees', 'dock_receipts'] loop
    execute format('drop trigger if exists zz_keep_old on public.%I', t);
    execute format('create trigger zz_keep_old after update or delete on public.%I for each row execute function floorcast_log.keep()', t);
    -- Emptying a whole table at once would skip the log. The app never does it.
    execute format('revoke truncate, trigger, references on public.%I from anon, authenticated', t);
  end loop;
end
$$;

-- ------------------------------------------------------ removed boxes

-- Boxes removed and not received again since, newest first.
create or replace function public.removed_packages()
returns table (id bigint, code text, job_name text, pieces int, removed_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select * from (
    select distinct on (c.key) c.id, c.key, c.was ->> 'job_name', coalesce((c.was ->> 'piece_count')::int, 1), c.at
    from floorcast_log.changes c
    where c.tbl = 'packages' and c.op = 'DELETE'
      and not exists (select 1 from public.packages p where p.code = c.key)
    order by c.key, c.at desc
  ) x order by 5 desc limit 100;
$$;

-- Puts a removed box back as it was, with its pieces and history.
create or replace function public.put_back_package(p_id bigint)
returns text language plpgsql security definer set search_path = '' as $$
declare
  c floorcast_log.changes;
begin
  select * into c from floorcast_log.changes where id = p_id and tbl = 'packages' and op = 'DELETE';
  if not found then raise exception 'That one can''t be put back.'; end if;
  if exists (select 1 from public.packages where code = c.key) then
    raise exception '% is already in the warehouse.', c.key;
  end if;
  perform set_config('floorcast.quiet', 'on', true);
  insert into public.packages overriding system value
    select * from jsonb_populate_record(null::public.packages, c.was);
  -- The delivery just made fresh pieces; swap in the ones it had.
  delete from public.package_pieces where package_code = c.key;
  insert into public.package_pieces
    select r.* from floorcast_log.changes x, jsonb_populate_record(null::public.package_pieces, x.was) r
    where x.tx = c.tx and x.tbl = 'package_pieces' and x.op = 'DELETE' and x.key = c.key;
  insert into public.package_moves overriding system value
    select r.* from floorcast_log.changes x, jsonb_populate_record(null::public.package_moves, x.was) r
    where x.tx = c.tx and x.tbl = 'package_moves' and x.op = 'DELETE' and x.key = c.key
    on conflict do nothing;
  insert into public.package_events overriding system value
    select r.* from floorcast_log.changes x, jsonb_populate_record(null::public.package_events, x.was) r
    where x.tx = c.tx and x.tbl = 'package_events' and x.op = 'DELETE' and x.key = c.key
    on conflict do nothing;
  perform set_config('floorcast.quiet', 'off', true);
  return c.key;
end;
$$;
revoke all on function public.removed_packages() from public;
revoke all on function public.put_back_package(bigint) from public;
grant execute on function public.removed_packages() to anon, authenticated;
grant execute on function public.put_back_package(bigint) to anon, authenticated;

-- The website can no longer delete photos, so a removed box comes back with
-- its photos and nobody can wipe them. Labels can be redrawn, so those can go.
drop policy if exists "vw_files_delete" on storage.objects;
create policy "vw_files_delete" on storage.objects
  for delete to anon, authenticated
  using (bucket_id = 'barcodes');

commit;

-- Check: expect 1.
select count(*) as history_table
from information_schema.tables
where table_schema = 'public' and table_name = 'package_events';
