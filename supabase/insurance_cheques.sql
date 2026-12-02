-- ═══════════════════════════════════════════════════════════════════
--  Insurance Cheques — paper cheques from insurers, tracked like ACH.
--
--  Same workflow as ach_entries (Received By / Belongs To, splits,
--  Match, Status, Initials, Notes, Transfer Complete), with the cheque
--  number in place of the bank description.
--
--  Access, enforced HERE in the database (the app's buttons are only a
--  convenience — these rules hold even against someone calling the API
--  directly with their own login):
--
--    see cheques     admin, management, or a user/viewer whose
--                    profiles.can_view_cheques switch is on
--    add / upload    admin, management, user — with the switch on.
--                    Viewers cannot.
--    edit            admin, management, user — with the switch on.
--                    Viewers cannot (stricter than ACH, where any
--                    viewer can edit).
--    delete          admin only
--    anonymous       nothing at all
--
--  Data rules the database rejects outright:
--    a cheque without a cheque number, deposit date or amount;
--    Match other than Yes / No / Partial; Status other than
--    Not Posted / In Progress / Posted; splits that aren't a list.
--
--  "Uploaded by" and "created at" are stamped by the database from the
--  signed-in account and can never be changed afterwards.
--
--  Safe to run more than once. Run it in the Supabase SQL editor (ACH
--  project). Depends on the helper functions in policies.sql
--  (is_editor, is_admin).
-- ═══════════════════════════════════════════════════════════════════

begin;

-- ── 1. The access switch ─────────────────────────────────────────────
-- Starts OFF for everyone; turn it on per person in User Management.
-- Only admins can write to profiles (see policies.sql), so nobody can
-- switch it on for themselves.
alter table profiles add column if not exists can_view_cheques boolean not null default false;

create or replace function public.can_view_cheques()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from profiles p
    where p.id = auth.uid()
      and (p.role in ('admin','management') or coalesce(p.can_view_cheques, false))
  );
$$;
revoke all on function public.can_view_cheques() from public, anon;
grant execute on function public.can_view_cheques() to authenticated;


-- ── 2. The cheques ───────────────────────────────────────────────────
create table if not exists insurance_cheques (
  id                uuid primary key default gen_random_uuid(),
  deposit_date      date          not null,   -- when it was deposited / received
  cheque_number     text          not null,
  cheque_date       date,                     -- the date printed on the cheque
  bank_account      text,
  insurance_name    text,
  amount            numeric(12, 2) not null,
  from_location     text,                     -- "received by"
  location          text,                     -- "belongs to"
  splits            jsonb,                    -- [{location, amount, match, status, initials, notes}]
  match             text,
  status            text,
  initials          text,
  notes             text,
  transfer_complete boolean not null default false,
  transfer_initials text,
  uploaded_by       text,                     -- set by the trigger below, never by the browser
  created_at        timestamptz not null default now(),

  constraint chq_number_not_blank check (length(btrim(cheque_number)) > 0),
  constraint chq_match_valid      check (match  is null or match  in ('Yes','No','Partial')),
  constraint chq_status_valid     check (status is null or status in ('Not Posted','In Progress','Posted')),
  constraint chq_splits_is_list   check (splits is null or jsonb_typeof(splits) = 'array'),
  constraint chq_text_lengths     check (
    length(cheque_number) <= 64 and coalesce(length(notes), 0) <= 4000
    and coalesce(length(initials), 0) <= 20 and coalesce(length(insurance_name), 0) <= 200
  )
);

create index if not exists idx_cheques_deposit_date  on insurance_cheques (deposit_date desc);
create index if not exists idx_cheques_cheque_number on insurance_cheques (cheque_number);

-- Stamp who added it, from the login itself; keep it (and created_at)
-- fixed on every later edit, whatever the browser sends.
create or replace function public.insurance_cheques_stamp()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.uploaded_by := coalesce(auth.jwt() ->> 'email', new.uploaded_by);
    new.created_at  := now();
  else
    new.uploaded_by := old.uploaded_by;
    new.created_at  := old.created_at;
    new.id          := old.id;
  end if;
  return new;
end;
$$;

drop trigger if exists insurance_cheques_stamp on insurance_cheques;
create trigger insurance_cheques_stamp
  before insert or update on insurance_cheques
  for each row execute function public.insurance_cheques_stamp();

alter table insurance_cheques enable row level security;
alter table insurance_cheques force row level security;

-- No anonymous access of any kind (the anon key ships in the browser).
revoke all on insurance_cheques from anon;

drop policy if exists chq_select on insurance_cheques;
drop policy if exists chq_insert on insurance_cheques;
drop policy if exists chq_update on insurance_cheques;
drop policy if exists chq_delete on insurance_cheques;

create policy chq_select on insurance_cheques for select to authenticated
  using (can_view_cheques());
create policy chq_insert on insurance_cheques for insert to authenticated
  with check (can_view_cheques() and is_editor());
create policy chq_update on insurance_cheques for update to authenticated
  using (can_view_cheques() and is_editor())
  with check (can_view_cheques() and is_editor());
create policy chq_delete on insurance_cheques for delete to authenticated
  using (can_view_cheques() and is_admin());


-- ── 3. Attachments (a scan of the cheque, the EOB) ───────────────────
-- Metadata here; the files go in the existing 'ach-attachments' bucket
-- under cheque/{id}/…
create table if not exists insurance_cheque_attachments (
  id           uuid primary key default gen_random_uuid(),
  cheque_id    uuid not null references insurance_cheques (id) on delete cascade,
  file_name    text not null,
  file_path    text not null check (file_path like 'cheque/%'),
  file_size    bigint,
  mime_type    text,
  uploaded_by  text,
  created_at   timestamptz not null default now()
);

create index if not exists idx_chqa_cheque_id on insurance_cheque_attachments (cheque_id);

create or replace function public.insurance_cheque_attachments_stamp()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.uploaded_by := coalesce(auth.jwt() ->> 'email', new.uploaded_by);
  new.created_at  := now();
  return new;
end;
$$;

drop trigger if exists insurance_cheque_attachments_stamp on insurance_cheque_attachments;
create trigger insurance_cheque_attachments_stamp
  before insert on insurance_cheque_attachments
  for each row execute function public.insurance_cheque_attachments_stamp();

alter table insurance_cheque_attachments enable row level security;
alter table insurance_cheque_attachments force row level security;
revoke all on insurance_cheque_attachments from anon;

drop policy if exists chqa_select on insurance_cheque_attachments;
drop policy if exists chqa_insert on insurance_cheque_attachments;
drop policy if exists chqa_delete on insurance_cheque_attachments;

create policy chqa_select on insurance_cheque_attachments for select to authenticated
  using (can_view_cheques());
create policy chqa_insert on insurance_cheque_attachments for insert to authenticated
  with check (can_view_cheques() and is_editor());
create policy chqa_delete on insurance_cheque_attachments for delete to authenticated
  using (can_view_cheques() and is_editor());
-- No UPDATE policy: an attachment record can't be altered, only removed.


-- ── 4. The files themselves ──────────────────────────────────────────
-- ADD access to the cheque/ folder of the bucket for cheque users.
-- ACH and Zero Payments file rules are not touched.
drop policy if exists cheque_files_select on storage.objects;
drop policy if exists cheque_files_insert on storage.objects;
drop policy if exists cheque_files_delete on storage.objects;
create policy cheque_files_select on storage.objects for select to authenticated
  using (bucket_id = 'ach-attachments' and name like 'cheque/%' and public.can_view_cheques());
create policy cheque_files_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'ach-attachments' and name like 'cheque/%' and public.can_view_cheques() and public.is_editor());
create policy cheque_files_delete on storage.objects for delete to authenticated
  using (bucket_id = 'ach-attachments' and name like 'cheque/%' and public.can_view_cheques() and public.is_editor());

commit;


-- ═══════════════════════════════════════════════════════════════════
--  Checks — run after applying.
--
--  1) Every policy is for {authenticated} and none says `true`:
--     select tablename, policyname, cmd, roles::text, qual, with_check
--     from pg_policies
--     where tablename in ('insurance_cheques','insurance_cheque_attachments')
--     order by tablename, cmd;
--
--  2) RLS is on and forced:
--     select relname, relrowsecurity, relforcerowsecurity from pg_class
--     where relname in ('insurance_cheques','insurance_cheque_attachments');
--
--  3) Who has the switch:
--     select email, role, can_view_cheques from profiles order by email;
--
--  4) IMPORTANT — the bucket's OLDER rules. If an existing storage policy
--     lets any ACH user read every file in 'ach-attachments', an ACH user
--     could open a cheque scan if they knew its exact path. Look for a
--     policy on storage.objects that doesn't restrict `name`:
--     select policyname, cmd, qual, with_check from pg_policies
--     where schemaname = 'storage' order by policyname;
-- ═══════════════════════════════════════════════════════════════════
