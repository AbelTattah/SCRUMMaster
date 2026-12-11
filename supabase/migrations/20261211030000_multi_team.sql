-- ---------------------------------------------------------------------------
-- One person, several teams.
--
-- Membership used to be profiles.organization_id, so an account could be in
-- one organization only: adding someone who owned or belonged to another one
-- failed. Membership now lives in organization_members, and
-- profiles.organization_id is only the team the person is working in right
-- now (their "active" team). It always points at one of their memberships.
--
-- Tasks remember their team in todos.organization_id, so a task keeps being
-- encrypted with its own team's key whichever team its editor has open.
-- ---------------------------------------------------------------------------

create table if not exists public.organization_members (
    organization_id uuid not null references public.organizations (id) on delete cascade,
    user_id uuid not null references public.profiles (id) on delete cascade,
    -- Scrum accountability within this team (a person can be Product Owner
    -- in one team and Developer in another).
    scrum_role text check (scrum_role in ('product_owner', 'scrum_master', 'developer')),
    joined_at timestamptz not null default now(),
    primary key (organization_id, user_id)
);

create index if not exists organization_members_user_id on public.organization_members (user_id);

-- Everyone who is in an organization today, owners included.
insert into public.organization_members (organization_id, user_id, scrum_role)
    select organization_id, id, scrum_role
    from public.profiles
    where organization_id is not null
    on conflict do nothing;

insert into public.organization_members (organization_id, user_id)
    select id, owner_id from public.organizations
    on conflict do nothing;

-- ---------------------------------------------------------------------------
-- Membership helpers (security definer: policies on profiles must not read
-- profiles through RLS again).
-- ---------------------------------------------------------------------------
create or replace function public.is_org_member(org uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
    select exists (
        select 1 from public.organization_members m
        where m.organization_id = org and m.user_id = auth.uid()
    ) or exists (
        select 1 from public.organizations o
        where o.id = org and o.owner_id = auth.uid()
    );
$$;

create or replace function public.shares_org_with(other uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
    select exists (
        select 1
        from public.organization_members me
        join public.organization_members them on them.organization_id = me.organization_id
        where me.user_id = auth.uid() and them.user_id = other
    );
$$;

create or replace function public.in_org(member uuid, org uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
    select exists (
        select 1 from public.organization_members m
        where m.user_id = member and m.organization_id = org
    );
$$;

alter table public.organization_members enable row level security;

-- Teammates see who is on their teams. Only server code (service role)
-- adds or removes members.
drop policy if exists "memberships are readable by teammates" on public.organization_members;
create policy "memberships are readable by teammates"
    on public.organization_members for select to authenticated
    using (user_id = auth.uid() or public.is_org_member(organization_id));

drop policy if exists "profiles are readable by self or org peers" on public.profiles;
create policy "profiles are readable by self or org peers"
    on public.profiles for select
    using (id = auth.uid() or public.shares_org_with(id));

drop policy if exists "organizations are readable by owner or members" on public.organizations;
create policy "organizations are readable by owner or members"
    on public.organizations for select
    using (owner_id = auth.uid() or public.is_org_member(id));

drop policy if exists "nexus_streams belong to their organization" on public.nexus_streams;
create policy "nexus_streams belong to their organization"
    on public.nexus_streams for all
    using (public.is_org_member(organization_id))
    with check (public.is_org_member(organization_id));

-- An owner is a member of the organization they create.
create or replace function public.add_owner_membership()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
    insert into public.organization_members (organization_id, user_id)
    values (new.id, new.owner_id)
    on conflict do nothing;
    return new;
end;
$$;

drop trigger if exists organizations_add_owner_membership on public.organizations;
create trigger organizations_add_owner_membership
    after insert on public.organizations
    for each row execute function public.add_owner_membership();

-- ---------------------------------------------------------------------------
-- The active team: users may switch it themselves, but only to a team they
-- belong to (or to none). Joining still goes through server code.
-- ---------------------------------------------------------------------------
create or replace function public.protect_profile_membership()
returns trigger
language plpgsql
set search_path = public
as $$
begin
    if new.organization_id is distinct from old.organization_id
       and new.organization_id is not null
       and current_user in ('anon', 'authenticated')
       and not public.in_org(new.id, new.organization_id) then
        raise exception 'you are not a member of that organization';
    end if;

    return new;
end;
$$;

-- Leaving a team: drop its key grant (so new devices are not handed the key)
-- and move the person's active team to another of theirs, or to none.
create or replace function public.after_membership_removed()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
    delete from public.organization_key_grants
    where user_id = old.user_id and organization_id = old.organization_id;

    update public.profiles
    set organization_id = (
        select m.organization_id
        from public.organization_members m
        where m.user_id = old.user_id
        order by m.joined_at
        limit 1
    )
    where id = old.user_id and organization_id = old.organization_id;

    return old;
end;
$$;

drop trigger if exists organization_members_after_delete on public.organization_members;
create trigger organization_members_after_delete
    after delete on public.organization_members
    for each row execute function public.after_membership_removed();

-- Switching teams changes profiles.organization_id and must keep the grant.
drop trigger if exists profiles_drop_org_key_grant on public.profiles;
drop function if exists public.drop_org_key_grant_on_leave();

-- ---------------------------------------------------------------------------
-- Each task belongs to the team it was written in (null: personal).
-- ---------------------------------------------------------------------------
alter table public.todos
    add column if not exists organization_id uuid references public.organizations (id) on delete set null;

create index if not exists todos_organization_id on public.todos (organization_id);

-- Until now every task of a member was encrypted with their team's key.
update public.todos t
set organization_id = p.organization_id
from public.profiles p
where p.id = t.user_id and t.organization_id is null and p.organization_id is not null;

create or replace function public.stamp_todo_organization()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
    if tg_op = 'INSERT' then
        if new.organization_id is null then
            select organization_id into new.organization_id
            from public.profiles where id = new.user_id;
        elsif not public.in_org(new.user_id, new.organization_id) then
            raise exception 'the task creator is not a member of that organization';
        end if;
    elsif new.organization_id is distinct from old.organization_id then
        -- A personal task can join one of its creator's teams; a team task
        -- never moves, or its content would be locked to the wrong key.
        if old.organization_id is not null
           or not public.in_org(new.user_id, new.organization_id) then
            raise exception 'a task cannot move to another organization';
        end if;
    end if;

    return new;
end;
$$;

drop trigger if exists todos_stamp_organization on public.todos;
create trigger todos_stamp_organization
    before insert or update of organization_id on public.todos
    for each row execute function public.stamp_todo_organization();

-- Task files: creator, assignee, or the owner of the task's team.
create or replace function public.can_access_task_files(object_name text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
    select exists (
        select 1
        from public.todos t
        where t.id::text = split_part(object_name, '/', 1)
          and (
              t.user_id = auth.uid()
              or t.assignee_id = auth.uid()
              or exists (
                  select 1
                  from public.organizations o
                  where o.id = t.organization_id and o.owner_id = auth.uid()
              )
          )
    );
$$;
