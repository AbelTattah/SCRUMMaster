-- ---------------------------------------------------------------------------
-- Email consent, bounces and complaints.
--
-- Reminders go only to an address its owner has confirmed
-- (profiles.email_confirmed_for), new accounts start with email off, and
-- addresses that bounce or report spam are never written to again.
-- ---------------------------------------------------------------------------
alter table public.profiles add column if not exists email_confirmed_for text;
alter table public.profiles alter column notify_email set default false;

create table if not exists public.email_suppressions (
    email      text primary key,
    reason     text not null check (reason in ('bounce', 'complaint', 'manual')),
    created_at timestamptz not null default now()
);
-- Service role only (no policies).
alter table public.email_suppressions enable row level security;

create index if not exists email_log_to_email on public.email_log (to_email, created_at desc);

-- Only server code may mark an address as confirmed.
create or replace function public.protect_email_confirmation()
returns trigger
language plpgsql
set search_path = public
as $$
begin
    if current_user in ('anon', 'authenticated')
       and new.email_confirmed_for is distinct from
           (case when tg_op = 'INSERT' then null else old.email_confirmed_for end) then
        raise exception 'email confirmation cannot be set directly';
    end if;

    return new;
end;
$$;

drop trigger if exists protect_email_confirmation on public.profiles;
create trigger protect_email_confirmation
    before insert or update on public.profiles
    for each row execute function public.protect_email_confirmation();

-- Accounts that signed in with Google have already proved their address.
update public.profiles p
   set email_confirmed_for = lower(p.email)
 where exists (
    select 1 from auth.identities i
     where i.user_id = p.id and i.provider = 'google'
       and lower(i.identity_data ->> 'email') = lower(p.email)
 );
