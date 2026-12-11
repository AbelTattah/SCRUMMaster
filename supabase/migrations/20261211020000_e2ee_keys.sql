-- ---------------------------------------------------------------------------
-- End-to-end encrypted keys, unlocked by passkeys.
--
-- Every account has a key package { DEK, identity private key } that only
-- ever exists unencrypted on the user's own devices. The server stores locked
-- copies it cannot open:
--
-- identity_keys            each account's public key (plain, by design), so
--                          teammates can lock the organization key to it.
-- key_wraps                the key package locked by a passkey (WebAuthn PRF
--                          secret) or by a recovery key the user saved.
-- key_requests             a new device asking a signed-in device for the key;
--                          the answer is locked to the new device's public key.
-- organization_key_grants  the organization key locked to one member's public
--                          key. Any member who holds the key can grant it to
--                          newcomers, so nobody waits for the owner.
-- ---------------------------------------------------------------------------

-- Same organization (owners are members of their own organization).
create or replace function public.is_org_member(org uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
    select exists (
        select 1 from public.profiles p
        where p.id = auth.uid() and p.organization_id = org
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
        from public.profiles me
        join public.profiles them on them.organization_id = me.organization_id
        where me.id = auth.uid() and them.id = other and me.organization_id is not null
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
        select 1 from public.profiles p where p.id = member and p.organization_id = org
    );
$$;

-- ------------------------------------------------------------ identity_keys

create table if not exists public.identity_keys (
    user_id uuid primary key references auth.users (id) on delete cascade,
    pub text not null check (char_length(pub) <= 128),
    updated_at timestamptz not null default now()
);

alter table public.identity_keys enable row level security;

drop policy if exists "identity keys are readable by self and org peers" on public.identity_keys;
create policy "identity keys are readable by self and org peers"
    on public.identity_keys for select to authenticated
    using (user_id = auth.uid() or public.shares_org_with(user_id));

drop policy if exists "identity keys are insertable by their owner" on public.identity_keys;
create policy "identity keys are insertable by their owner"
    on public.identity_keys for insert to authenticated
    with check (user_id = auth.uid());

-- Only used when the user starts over with new keys.
drop policy if exists "identity keys are updatable by their owner" on public.identity_keys;
create policy "identity keys are updatable by their owner"
    on public.identity_keys for update to authenticated
    using (user_id = auth.uid())
    with check (user_id = auth.uid());

-- ---------------------------------------------------------------- key_wraps

create table if not exists public.key_wraps (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
    kind text not null check (kind in ('passkey', 'recovery')),
    label text not null default '' check (char_length(label) <= 80),
    credential_id text check (char_length(credential_id) <= 512),
    prf_salt text check (char_length(prf_salt) <= 64),
    pub text not null check (char_length(pub) <= 128),
    wrapped text not null check (char_length(wrapped) <= 4096),
    created_at timestamptz not null default now(),
    check (kind <> 'passkey' or (credential_id is not null and prf_salt is not null))
);

create index if not exists key_wraps_user_id on public.key_wraps (user_id);

alter table public.key_wraps enable row level security;

drop policy if exists "key wraps are readable by their owner" on public.key_wraps;
create policy "key wraps are readable by their owner"
    on public.key_wraps for select to authenticated
    using (user_id = auth.uid());

drop policy if exists "key wraps are insertable by their owner" on public.key_wraps;
create policy "key wraps are insertable by their owner"
    on public.key_wraps for insert to authenticated
    with check (user_id = auth.uid());

drop policy if exists "key wraps are removable by their owner" on public.key_wraps;
create policy "key wraps are removable by their owner"
    on public.key_wraps for delete to authenticated
    using (user_id = auth.uid());

-- ------------------------------------------------------------- key_requests

create table if not exists public.key_requests (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
    device_pub text not null check (char_length(device_pub) <= 128),
    label text not null default '' check (char_length(label) <= 80),
    sealed text check (char_length(sealed) <= 4096),
    created_at timestamptz not null default now()
);

create index if not exists key_requests_user_id on public.key_requests (user_id);

alter table public.key_requests enable row level security;

drop policy if exists "key requests belong to their owner" on public.key_requests;
create policy "key requests belong to their owner"
    on public.key_requests for all to authenticated
    using (user_id = auth.uid())
    with check (user_id = auth.uid());

-- -------------------------------------------------- organization_key_grants

create table if not exists public.organization_key_grants (
    organization_id uuid not null references public.organizations (id) on delete cascade,
    user_id uuid not null references auth.users (id) on delete cascade,
    grant_blob text not null check (char_length(grant_blob) <= 2048),
    granted_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
    created_at timestamptz not null default now(),
    primary key (organization_id, user_id)
);

alter table public.organization_key_grants enable row level security;

-- Grants are ciphertext addressed to one member; the organization can see
-- who already has one (that is how members know whom to grant).
drop policy if exists "organization key grants are readable by members" on public.organization_key_grants;
create policy "organization key grants are readable by members"
    on public.organization_key_grants for select to authenticated
    using (public.is_org_member(organization_id));

-- Any member grants other members; only the owner grants themself (that is
-- how the very first organization key is stored). No updates: a replaced
-- grant could swap in a different key.
drop policy if exists "organization key grants are given by members" on public.organization_key_grants;
create policy "organization key grants are given by members"
    on public.organization_key_grants for insert to authenticated
    with check (
        granted_by = auth.uid()
        and public.is_org_member(organization_id)
        and (
            (
                user_id = auth.uid()
                and exists (
                    select 1 from public.organizations o
                    where o.id = organization_id and o.owner_id = auth.uid()
                )
            )
            or (user_id <> auth.uid() and public.in_org(user_id, organization_id))
        )
    );

-- A member who starts over with new keys drops their own (now unreadable)
-- grant so a teammate can grant them again.
drop policy if exists "own organization key grants are removable" on public.organization_key_grants;
create policy "own organization key grants are removable"
    on public.organization_key_grants for delete to authenticated
    using (user_id = auth.uid());

-- Leaving (or being removed from) an organization drops the member's grant,
-- so they are no longer handed the key on new devices. (A device that
-- already opened the key keeps what it decrypted; that is inherent to a
-- shared key.)
create or replace function public.drop_org_key_grant_on_leave()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
    if old.organization_id is not null and new.organization_id is distinct from old.organization_id then
        delete from public.organization_key_grants
        where user_id = new.id and organization_id = old.organization_id;
    end if;
    return new;
end;
$$;

drop trigger if exists profiles_drop_org_key_grant on public.profiles;
create trigger profiles_drop_org_key_grant
    after update of organization_id on public.profiles
    for each row execute function public.drop_org_key_grant_on_leave();
