-- ═══════════════════════════════════════════════════════════════════════════
-- Provider Credentials — what each doctor and hygienist holds and when it
-- expires (license, CDS, DEA, malpractice, CPR, sedation, specialty).
--
-- Run top to bottom in the Supabase SQL editor. Every statement is guarded,
-- so it is safe to re-run.
--
-- Deliberately NOT stored: Social Security numbers and dates of birth. The
-- source workbook ("Doctors Master List") has them; an expiry tracker does
-- not need them, and they must not sit in this database.
--
-- Access: Admin/Owner and Management only (read and edit). Delete: Admin only.
-- ═══════════════════════════════════════════════════════════════════════════


-- ── 1. Access helper ───────────────────────────────────────────────────────
create or replace function public.can_view_credentials()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles p
     where p.id = auth.uid() and p.role in ('admin', 'management')
  )
$$;


-- ── 2. Table ───────────────────────────────────────────────────────────────
create table if not exists public.provider_credentials (
  id                  uuid primary key default gen_random_uuid(),

  name                text not null,                 -- "Last, First"
  role                text not null default 'Doctor' check (role in ('Doctor', 'Hygienist')),
  specialty           text,                          -- Endo, OS, Ortho, Perio …
  offices             text,                          -- "Romeoville, Montgomery"
  dentrix_id          text,                          -- e.g. DCG0, when known
  status              text not null default 'active' check (status in ('active', 'inactive')),
  start_date          date,
  inactive_date       date,
  npi                 text,

  license_no          text,
  license_exp         date,
  cds_no              text,                          -- controlled substance
  cds_exp             date,
  dea_no              text,
  dea_exp             date,
  malpractice_carrier text,
  malpractice_exp     date,
  cpr_exp             date,
  sedation_no         text,
  sedation_exp        date,
  specialty_no        text,
  specialty_exp       date,

  notes               text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  updated_by          text
);

create index if not exists provider_credentials_status_idx on public.provider_credentials (status, role);


-- ── 3. Keep updated_at honest ──────────────────────────────────────────────
create or replace function public.touch_provider_credentials()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists provider_credentials_touch on public.provider_credentials;
create trigger provider_credentials_touch
  before update on public.provider_credentials
  for each row execute function public.touch_provider_credentials();


-- ── 4. Row level security ──────────────────────────────────────────────────
alter table public.provider_credentials enable row level security;

drop policy if exists cred_select on public.provider_credentials;
drop policy if exists cred_insert on public.provider_credentials;
drop policy if exists cred_update on public.provider_credentials;
drop policy if exists cred_delete on public.provider_credentials;

create policy cred_select on public.provider_credentials
  for select to authenticated using (can_view_credentials());

create policy cred_insert on public.provider_credentials
  for insert to authenticated with check (can_view_credentials());

create policy cred_update on public.provider_credentials
  for update to authenticated
  using (can_view_credentials()) with check (can_view_credentials());

create policy cred_delete on public.provider_credentials
  for delete to authenticated using (is_admin());


-- ── 5. Reminders already sent ──────────────────────────────────────────────
-- One row per credential per expiry date, written by the daily reminder job
-- (server side, service key) after Make.com accepts it. A credential is
-- reminded once; renewing it (a new expiry date) makes it eligible again.
create table if not exists public.credential_reminders (
  id             uuid primary key default gen_random_uuid(),
  credential_id  uuid not null references public.provider_credentials(id) on delete cascade,
  credential     text not null,                    -- license, cds, dea, malpractice, cpr, sedation, specialty
  expires        date not null,
  sent_at        timestamptz not null default now(),
  unique (credential_id, credential, expires)
);

alter table public.credential_reminders enable row level security;
drop policy if exists cred_rem_select on public.credential_reminders;
create policy cred_rem_select on public.credential_reminders
  for select to authenticated using (can_view_credentials());
-- No insert/update/delete policies: only the server job (service key) writes.


-- ── 6. Sanity check (optional, read-only) ──────────────────────────────────
-- select count(*), status, role from public.provider_credentials group by 2, 3;


-- ── 7. Provider email (added later; safe to re-run) ────────────────────────
-- Where the 30-day reminder for this provider is sent (Make.com uses it).
alter table public.provider_credentials add column if not exists email text;
