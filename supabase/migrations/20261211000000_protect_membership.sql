-- ---------------------------------------------------------------------------
-- Users may edit their own profile, but not which organization they are in.
-- Without this, anyone holding the public anon key could move themselves into
-- another organization. Membership changes go through server code, which uses
-- the service role.
-- ---------------------------------------------------------------------------
create or replace function public.protect_profile_membership()
returns trigger
language plpgsql
set search_path = public
as $$
begin
    if new.organization_id is distinct from old.organization_id
       and current_user in ('anon', 'authenticated') then
        raise exception 'organization membership cannot be changed directly';
    end if;

    return new;
end;
$$;

drop trigger if exists protect_profile_membership on public.profiles;
create trigger protect_profile_membership
    before update on public.profiles
    for each row execute function public.protect_profile_membership();
