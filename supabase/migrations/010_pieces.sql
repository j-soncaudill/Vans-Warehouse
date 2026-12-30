-- Floorcast — a label for every piece.
--
-- SAFE ON A LIVE DATABASE: this adds one table, two columns and the triggers
-- that keep them in step. Every box, return and photo is kept, and boxes
-- already received stay exactly as they are. Running it twice is fine.
--
-- Paste this whole file into Supabase → SQL Editor → New query → Run.

begin;

-- How many pieces came in the delivery. Null = received before piece labels.
alter table public.packages add column if not exists piece_count smallint;
alter table public.packages drop constraint if exists packages_piece_count_check;
alter table public.packages add constraint packages_piece_count_check check (piece_count is null or piece_count between 1 and 99);

-- Which piece moved. Null = the whole delivery (or a single box).
alter table public.package_moves add column if not exists piece smallint;

-- One row per piece, only for deliveries of two or more. Piece 3 of VW-ABC123
-- wears the label VW-ABC123-3. The packages row is the parent.
create table if not exists public.package_pieces (
  package_code   text not null references public.packages (code) on update cascade on delete cascade,
  n              smallint not null check (n between 1 and 99),
  status         text not null default 'on_floor' check (status in ('on_floor','checked_out')),
  checked_out_to text,
  checked_out_at timestamptz,
  last_location  text,
  location_at    timestamptz,
  primary key (package_code, n)
);

alter table public.package_pieces enable row level security;
grant select, insert, update, delete on public.package_pieces to anon, authenticated;
drop policy if exists package_pieces_anon_all on public.package_pieces;
create policy package_pieces_anon_all on public.package_pieces
  for all to anon, authenticated using (true) with check (true);

-- ------------------------------------------------------ pieces → delivery

-- The delivery is on the floor while any piece is. Its place is where most of
-- the pieces still here are.
create or replace function public.rollup_pieces(p_code text)
returns void language plpgsql set search_path = '' as $$
declare
  total int;
  here int;
  last_out record;
  place record;
begin
  -- Two phones taking different pieces at once: one waits here for the other.
  perform 1 from public.packages where code = p_code for update;
  select count(*), count(*) filter (where status = 'on_floor') into total, here
    from public.package_pieces where package_code = p_code;
  if total = 0 then return; end if;

  select checked_out_to, checked_out_at into last_out from public.package_pieces
    where package_code = p_code and status = 'checked_out'
    order by checked_out_at desc nulls last limit 1;
  select last_location, min(location_at) as since into place from public.package_pieces
    where package_code = p_code and (status = 'on_floor' or here = 0)
    group by last_location order by count(*) desc, max(location_at) desc nulls last limit 1;

  update public.packages set
    status         = case when here = 0 then 'checked_out' else 'on_floor' end,
    checked_out_to = case when here = 0 then last_out.checked_out_to else checked_out_to end,
    checked_out_at = case when here = 0 then last_out.checked_out_at else checked_out_at end,
    last_location  = place.last_location,
    location_at    = place.since
  where code = p_code;
end;
$$;

create or replace function public.pieces_changed()
returns trigger language plpgsql set search_path = '' as $$
begin
  -- Deeper than 1: the delivery itself changed and is updating its pieces.
  if pg_trigger_depth() > 1 then return null; end if;
  perform public.rollup_pieces(coalesce(new.package_code, old.package_code));
  return null;
end;
$$;

drop trigger if exists package_pieces_changed on public.package_pieces;
create trigger package_pieces_changed
after insert or update or delete on public.package_pieces
for each row execute function public.pieces_changed();

-- ------------------------------------------------------ delivery → pieces

-- Receiving with a piece count makes the pieces. Checking out, returning or
-- moving the whole delivery does the same to the pieces it applies to.
create or replace function public.package_to_pieces()
returns trigger language plpgsql set search_path = '' as $$
declare
  want int := coalesce(new.piece_count, 1);
begin
  if pg_trigger_depth() > 1 then return null; end if;

  if tg_op = 'UPDATE' and new.piece_count is distinct from old.piece_count then
    if exists (
      select 1 from public.package_pieces
      where package_code = new.code and status = 'checked_out' and (want < 2 or n > want)
    ) then
      raise exception 'A piece you would be removing is checked out. Return it to the floor first.';
    end if;
    delete from public.package_pieces where package_code = new.code and (want < 2 or n > want);
  end if;

  if want > 1 then
    insert into public.package_pieces (package_code, n, status, checked_out_to, checked_out_at, last_location, location_at)
    select new.code, g, new.status,
           case when new.status = 'checked_out' then new.checked_out_to end,
           case when new.status = 'checked_out' then new.checked_out_at end,
           new.last_location, new.location_at
    from generate_series(1, want) g
    on conflict do nothing;
  end if;

  if tg_op = 'UPDATE' then
    if new.status is distinct from old.status then
      if new.status = 'checked_out' then
        update public.package_pieces
          set status = 'checked_out', checked_out_to = new.checked_out_to, checked_out_at = new.checked_out_at
          where package_code = new.code and status = 'on_floor';
      else
        update public.package_pieces set status = 'on_floor' where package_code = new.code and status = 'checked_out';
      end if;
    end if;
    if new.last_location is distinct from old.last_location or new.location_at is distinct from old.location_at then
      update public.package_pieces
        set last_location = new.last_location, location_at = new.location_at
        where package_code = new.code
          and (status = 'on_floor' or new.status = 'checked_out')
          and (location_at is null or new.location_at is null or location_at <= new.location_at);
    end if;
    if new.piece_count is distinct from old.piece_count then
      perform public.rollup_pieces(new.code);
    end if;
  end if;
  return null;
end;
$$;

drop trigger if exists packages_to_pieces on public.packages;
create trigger packages_to_pieces
after insert or update on public.packages
for each row execute function public.package_to_pieces();

-- ------------------------------------------------------ realtime

alter table public.package_pieces replica identity full;
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'package_pieces') then
    alter publication supabase_realtime add table public.package_pieces;
  end if;
end
$$;

commit;

-- Check: expect 1.
select count(*) as pieces_table
from information_schema.tables
where table_schema = 'public' and table_name = 'package_pieces';
