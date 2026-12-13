-- AegisUI: in-app feedback from signed-in members.
-- Members may ADD their own row and nothing else: no reading, changing or
-- deleting from the site. Read feedback in the dashboard (Table Editor > feedback).
-- A copy goes to aegisui.support@gmail.com through Resend, using the key in
-- Supabase Vault ('resend_api_key'), the same way as sign-up notices.

create table if not exists public.feedback (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  rating smallint not null,
  kind text,
  message text,
  page text not null,
  created_at timestamptz not null default now(),
  constraint feedback_rating_range check (rating between 1 and 5),
  constraint feedback_kind_known check (kind is null or kind in ('feature', 'bug', 'design', 'other')),
  constraint feedback_message_len check (message is null or char_length(message) <= 2000),
  constraint feedback_page_len check (char_length(page) <= 60)
);

alter table public.feedback enable row level security;

revoke all on table public.feedback from anon, authenticated;
grant insert (rating, kind, message, page) on table public.feedback to authenticated;

drop policy if exists "Members add their own feedback" on public.feedback;
create policy "Members add their own feedback"
  on public.feedback for insert
  to authenticated
  with check (user_id = auth.uid());

create or replace function public.notify_new_feedback()
returns trigger
language plpgsql
security definer
set search_path = public, extensions, vault
as $$
declare
  api_key text;
  who text;
begin
  select decrypted_secret into api_key from vault.decrypted_secrets where name = 'resend_api_key' limit 1;
  if api_key is null then return new; end if;
  select email into who from auth.users where id = new.user_id;
  perform net.http_post(
    url     := 'https://api.resend.com/emails',
    headers := jsonb_build_object('Authorization', 'Bearer ' || api_key, 'Content-Type', 'application/json'),
    body    := jsonb_build_object(
                 'from',    'AegisUI <onboarding@resend.dev>',
                 'to',      jsonb_build_array('aegisui.support@gmail.com'),
                 'subject', 'AegisUI feedback: ' || new.rating || '/5' || coalesce(' · ' || new.kind, ''),
                 'text',    'Rating: ' || new.rating || '/5' || chr(10)
                            || 'Type: ' || coalesce(new.kind, '-') || chr(10)
                            || 'Page: ' || new.page || chr(10)
                            || 'From: ' || coalesce(who, new.user_id::text) || chr(10)
                            || 'Time (UTC): ' || to_char(new.created_at at time zone 'utc', 'YYYY-MM-DD HH24:MI') || chr(10) || chr(10)
                            || coalesce(new.message, '(no note)')
               )
  );
  return new;
exception when others then
  return new;  -- an email failure must never block feedback
end;
$$;

revoke all on function public.notify_new_feedback() from public, anon, authenticated;

drop trigger if exists feedback_notify on public.feedback;
create trigger feedback_notify
  after insert on public.feedback
  for each row execute function public.notify_new_feedback();
