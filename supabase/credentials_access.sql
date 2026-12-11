-- ═══════════════════════════════════════════════════════════════════════════
-- Credentials: a per-person switch (profiles.can_view_credentials)
--
-- Before: Credentials were Admin and Management only.
-- After:  Admin and Management still always have it. Anyone else gets it
--         only when an admin turns on their Credentials switch on the User
--         Management page:
--           · role "user"   → can view and edit
--           · role "viewer" → can view only
--         Deleting a provider stays Admin only. The daily reminder job is
--         unaffected (it runs with the server key).
--
-- Run once, top to bottom, in the Supabase SQL editor. Safe to re-run.
-- Only admins can write to profiles (see policies.sql), so nobody can turn
-- this switch on for themselves.
-- ═══════════════════════════════════════════════════════════════════════════

begin;

-- ── 1. The switch ──────────────────────────────────────────────────────────
alter table public.profiles add column if not exists can_view_credentials boolean not null default false;


-- ── 2. Who can see ─────────────────────────────────────────────────────────
create or replace function public.can_view_credentials()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles p
     where p.id = auth.uid()
       and (p.role in ('admin', 'management') or p.can_view_credentials = true)
  )
$$;
revoke all on function public.can_view_credentials() from public, anon;
grant execute on function public.can_view_credentials() to authenticated;


-- ── 3. Who can change ──────────────────────────────────────────────────────
create or replace function public.can_edit_credentials()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles p
     where p.id = auth.uid()
       and (p.role in ('admin', 'management') or (p.can_view_credentials = true and p.role = 'user'))
  )
$$;
revoke all on function public.can_edit_credentials() from public, anon;
grant execute on function public.can_edit_credentials() to authenticated;


-- ── 4. Rules on the table (select keeps can_view_credentials()) ────────────
drop policy if exists cred_insert on public.provider_credentials;
drop policy if exists cred_update on public.provider_credentials;

create policy cred_insert on public.provider_credentials
  for insert to authenticated with check (can_edit_credentials());

create policy cred_update on public.provider_credentials
  for update to authenticated
  using (can_edit_credentials()) with check (can_edit_credentials());

commit;


-- ── Checks (read-only) ─────────────────────────────────────────────────────
-- 1) The rules now in place:
--   select policyname, cmd, qual, with_check from pg_policies
--    where tablename = 'provider_credentials' order by cmd;
--
-- 2) Who has the switch on:
--   select email, role, can_view_credentials from profiles order by email;
