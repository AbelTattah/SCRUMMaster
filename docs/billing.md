# Billing (hosted service only)

Self-hosting? Skip this page. Billing is off by default and every feature is
available.

## What it does

- Sign-up starts a 7-day trial of team features. No card.
- After that the account is Free: personal tasks stay unlimited; team members,
  sprints, Scrum events and Nexus need a plan. Nothing is deleted.
- Members are covered by their organization owner's plan.

| Plan | Monthly | Yearly | People |
|------|---------|--------|--------|
| Team | GHS 120 | GHS 1,200 | up to 5 |
| Business | GHS 300 | GHS 3,000 | up to 15 |

Prices live in `src/lib/billing.ts`.

## Setting it up

1. Apply the migrations `20261211000000_protect_membership.sql` and
   `20261211010000_billing.sql`.
2. In Paystack, enable Subscriptions and create four plans in GHS with the
   amounts above. Start in test mode.
3. Set these on your server:

   ```
   BILLING_ENABLED=1
   PAYSTACK_SECRET_KEY=
   PAYSTACK_PLAN_TEAM_MONTHLY=
   PAYSTACK_PLAN_TEAM_YEARLY=
   PAYSTACK_PLAN_BUSINESS_MONTHLY=
   PAYSTACK_PLAN_BUSINESS_YEARLY=
   ```

4. In Paystack, set the webhook URL to
   `https://your-domain/api/billing/webhook`.
5. Test a card subscription, a mobile money payment and a cancellation.
6. Update the terms and privacy pages with prices, renewal, cancellation and
   refunds.

## Launch day

The database enforces plans only after you switch it on. Run this once in the
Supabase SQL editor. It also gives everyone who already has an account 30 days.

```sql
update public.billing
set trial_ends_at = greatest(trial_ends_at, now() + interval '30 days');

update public.billing_settings set enforced = true;
```

To switch enforcement off again, set `enforced = false` and remove
`BILLING_ENABLED`.
