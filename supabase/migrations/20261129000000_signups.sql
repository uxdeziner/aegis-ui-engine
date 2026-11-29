-- AegisUI: early-access sign-ups from the landing page.
-- Visitors (the browser's public key) may ADD a row and nothing else:
-- no reading, changing or deleting, so nobody can pull the list from the site.
-- Read the list in the Supabase dashboard (Table Editor > signups > Export to CSV).

create table if not exists public.signups (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  role text,
  source text not null default 'landing',
  created_at timestamptz not null default now(),
  constraint signups_email_format check (char_length(email) <= 254 and email ~* '^[^@\s]+@[^@\s]+\.[^@\s]{2,}$'),
  constraint signups_role_known check (role is null or role in ('designer', 'frontend', 'design-engineer', 'lead', 'other')),
  constraint signups_source_known check (source in ('landing'))
);

-- One row per address, whatever the capitals.
create unique index if not exists signups_email_unique on public.signups (lower(email));

alter table public.signups enable row level security;

-- Start from nothing, then allow inserting the three visitor fields only.
revoke all on table public.signups from anon, authenticated;
grant insert (email, role, source) on table public.signups to anon, authenticated;

drop policy if exists "Visitors can join the list" on public.signups;
create policy "Visitors can join the list"
  on public.signups for insert
  to anon, authenticated
  with check (true);
