-- Floorcast — name each item in a delivery.
--
-- SAFE ON A LIVE DATABASE: this adds one empty column. Every box, piece,
-- return and photo stays exactly as it is. Running it twice is fine.
--
-- Paste this whole file into Supabase → SQL Editor → New query → Run.

begin;

-- What each piece is, in order: {Condenser,Compressor,NULL}. Null = not named.
alter table public.packages add column if not exists piece_names text[];
alter table public.packages drop constraint if exists packages_piece_names_check;
alter table public.packages add constraint packages_piece_names_check check (piece_names is null or cardinality(piece_names) <= 99);

commit;

-- Check: expect 1.
select count(*) as item_names
from information_schema.columns
where table_schema = 'public' and table_name = 'packages' and column_name = 'piece_names';
