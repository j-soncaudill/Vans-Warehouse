-- Floorcast — exception log.
--
-- SAFE ON A LIVE DATABASE: this adds one column and makes the packing slip
-- photo optional. Every dock receipt, box and return is kept. Running it
-- twice is fine.
--
-- Paste this whole file into Supabase → SQL Editor → New query → Run.

begin;

-- Dock receipts become the exception log: anything that couldn't go through
-- the scanner (a delivery with no admin around, a label that won't scan, a
-- box with no label, the scanner being down). The person says what happened;
-- older rows, from before this update, have no reason.
alter table public.dock_receipts add column if not exists reason text;

alter table public.dock_receipts drop constraint if exists dock_receipts_reason_check;
alter table public.dock_receipts add constraint dock_receipts_reason_check
  check (reason is null or reason in ('delivery', 'wont_scan', 'no_label', 'scanner_down', 'other'));

-- A box that won't scan often has no packing slip.
alter table public.dock_receipts alter column slip_photo_path drop not null;
alter table public.dock_receipts alter column slip_thumb_path drop not null;

commit;

-- Check: expect 1.
select count(*) as exception_log_reason
from information_schema.columns
where table_schema = 'public' and table_name = 'dock_receipts' and column_name = 'reason';
