-- ---------------------------------------------------------------------------
-- Billing for the hosted service: a 7-day trial, then Free unless paid.
--
-- Nothing is restricted until billing is switched on (see docs/billing.md), so
-- self-hosted installs keep every feature.
-- ---------------------------------------------------------------------------

create table if not exists public.billing_settings (
    id boolean primary key default true check (id),
    enforced boolean not null default false
);
insert into public.billing_settings (id) values (true) on conflict (id) do nothing;

-- Kept apart from profiles because users can edit their own profile row.
create table if not exists public.billing (
    user_id uuid primary key references public.profiles (id) on delete cascade,
    trial_ends_at timestamptz not null default now() + interval '7 days',
    plan text check (plan in ('team', 'business')),
    paid_until timestamptz,
    paystack_customer_code text,
    paystack_subscription_code text,
    cancel_at_period_end boolean not null default false,
    trial_reminder_sent_at timestamptz,
    created_at timestamptz not null default now()
);

create index if not exists billing_customer_code on public.billing (paystack_customer_code);

-- One row per processed payment, so a repeated webhook changes nothing.
create table if not exists public.billing_events (
    reference text primary key,
    user_id uuid references public.profiles (id) on delete set null,
    plan text not null,
    months integer not null,
    amount bigint not null,
    created_at timestamptz not null default now()
);

alter table public.billing_settings enable row level security;
alter table public.billing enable row level security;
alter table public.billing_events enable row level security;

-- Users may read their own billing row. Only the service role can write.
drop policy if exists "billing is readable by its owner" on public.billing;
create policy "billing is readable by its owner"
    on public.billing for select
    using (user_id = auth.uid());

-- ---------------------------------------------------------------------------
-- Every new profile starts a trial.
-- ---------------------------------------------------------------------------
create or replace function public.start_trial()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
    insert into public.billing (user_id) values (new.id) on conflict (user_id) do nothing;
    return new;
end;
$$;

drop trigger if exists on_profile_start_trial on public.profiles;
create trigger on_profile_start_trial
    after insert on public.profiles
    for each row execute function public.start_trial();

insert into public.billing (user_id)
    select id from public.profiles
    on conflict (user_id) do nothing;

-- ---------------------------------------------------------------------------
-- May the signed-in user use team features? Members follow their organization
-- owner. The 3-day grace matches GRACE_DAYS in src/lib/billing.ts.
-- ---------------------------------------------------------------------------
create or replace function public.has_team_plan()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
    select
        not coalesce((select enforced from public.billing_settings), false)
        or exists (
            select 1
            from public.profiles p
            left join public.organizations o on o.id = p.organization_id
            join public.billing b on b.user_id = coalesce(o.owner_id, p.id)
            where p.id = auth.uid()
              and (
                  b.trial_ends_at > now()
                  or (b.plan is not null and b.paid_until > now() - interval '3 days')
              )
        );
$$;

-- Restrictive policies apply on top of the ownership policies. Reading and
-- deleting stay open, so nobody loses access to what they already made.
do $$
declare
    t text;
begin
    foreach t in array array['sprints', 'sprint_reviews', 'daily_scrum', 'nexus_streams'] loop
        execute format('drop policy if exists "team plan required to add" on public.%I', t);
        execute format(
            'create policy "team plan required to add" on public.%I as restrictive for insert with check (public.has_team_plan())', t);
        execute format('drop policy if exists "team plan required to change" on public.%I', t);
        execute format(
            'create policy "team plan required to change" on public.%I as restrictive for update using (public.has_team_plan())', t);
    end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- Record a payment and extend access in one transaction. Returns false when
-- the reference was already processed.
-- ---------------------------------------------------------------------------
create or replace function public.apply_payment(
    p_reference text,
    p_user_id uuid,
    p_plan text,
    p_months integer,
    p_amount bigint,
    p_customer_code text
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
    insert into public.billing_events (reference, user_id, plan, months, amount)
    values (p_reference, p_user_id, p_plan, p_months, p_amount)
    on conflict (reference) do nothing;

    if not found then
        return false;
    end if;

    insert into public.billing (user_id) values (p_user_id) on conflict (user_id) do nothing;

    -- Time left on a trial or an earlier payment is kept.
    update public.billing
    set plan = p_plan,
        paid_until = greatest(coalesce(paid_until, now()), trial_ends_at, now())
                     + make_interval(months => p_months),
        paystack_customer_code = coalesce(p_customer_code, paystack_customer_code),
        cancel_at_period_end = false
    where user_id = p_user_id;

    return true;
end;
$$;

revoke all on function public.apply_payment(text, uuid, text, integer, bigint, text)
    from public, anon, authenticated;
grant execute on function public.apply_payment(text, uuid, text, integer, bigint, text)
    to service_role;
