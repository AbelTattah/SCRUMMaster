-- ---------------------------------------------------------------------------
-- profiles.email always mirrors the verified address in auth.users.
--
-- Users may edit their own profile, but not their email: without this, anyone
-- holding the public anon key could store an address they never proved they
-- own. Server code changes it with the service role after the new address has
-- been confirmed.
-- ---------------------------------------------------------------------------
create or replace function public.protect_profile_email()
returns trigger
language plpgsql
set search_path = public
as $$
begin
    if new.email is distinct from old.email
       and current_user in ('anon', 'authenticated') then
        raise exception 'email cannot be changed directly';
    end if;

    return new;
end;
$$;

drop trigger if exists protect_profile_email on public.profiles;
create trigger protect_profile_email
    before update on public.profiles
    for each row execute function public.protect_profile_email();

-- Follow every change to the auth email, however it was made.
create or replace function public.sync_profile_email()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
    update public.profiles
       set email = lower(coalesce(new.email, ''))
     where id = new.id;

    return new;
end;
$$;

drop trigger if exists on_auth_user_email_changed on auth.users;
create trigger on_auth_user_email_changed
    after update of email on auth.users
    for each row
    when (new.email is distinct from old.email)
    execute function public.sync_profile_email();

-- Repair rows that already differ. They are parked on a placeholder first so
-- that two accounts holding each other's address cannot collide on the unique
-- index.
update public.profiles p
   set email = p.id::text || '@resync.invalid'
  from auth.users u
 where u.id = p.id
   and u.email is not null
   and lower(p.email) <> lower(u.email);

update public.profiles p
   set email = lower(u.email)
  from auth.users u
 where u.id = p.id
   and p.email = p.id::text || '@resync.invalid';
