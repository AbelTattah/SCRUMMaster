import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { cancelSubscription, startCheckout } from "@/app/actions/billing";
import { GuestSignInRequired } from "@/components/GuestSignInRequired";
import { Button } from "@/components/ui/button";
import { getCurrentUser, requireOnboardedUser } from "@/lib/auth";
import {
  PLANS,
  TEAM_FEATURES,
  billingEnabled,
  formatPrice,
  type Entitlement,
  type PlanId,
} from "@/lib/billing";
import { billingOwnerId, getBillingRow, getEntitlement } from "@/lib/data/billing";

export const metadata: Metadata = { title: "Billing" };

function day(value: string): string {
  return new Date(value).toLocaleDateString("en-GB", { dateStyle: "long" });
}

function summary(plan: Entitlement, cancelled: boolean): string {
  if (plan.status === "paid" && plan.plan && plan.paidUntil) {
    const verb = cancelled ? "ends" : "paid until";

    return `${PLANS[plan.plan].name} plan, ${verb} ${day(plan.paidUntil)}.`;
  }

  if (plan.status === "trial") {
    return `Free trial: ${plan.trialDaysLeft} ${plan.trialDaysLeft === 1 ? "day" : "days"} left.`;
  }

  return "Free plan. Your personal tasks are always free.";
}

export default async function BillingPage() {
  if (!(await getCurrentUser()) && (await cookies()).get("scrum-guest")?.value === "1") {
    return (
      <GuestSignInRequired
        title="Billing"
        description="Guest mode is free and stays on this device. Sign in to manage a plan."
      />
    );
  }

  const current = await requireOnboardedUser();

  if (!billingEnabled()) {
    redirect("/account");
  }

  const ownerId = billingOwnerId(current);
  const [plan, row] = await Promise.all([getEntitlement(ownerId), getBillingRow(ownerId)]);
  const manages = !current.organization || current.isOwner;
  const subscribed = Boolean(row?.paystack_subscription_code && !row.cancel_at_period_end);

  return (
    <div className="page">
      <header className="page-header">
        <div className="page-heading">
          <h1 className="greeting">Billing</h1>
          <p className="date-line">{summary(plan, Boolean(row?.cancel_at_period_end))}</p>
        </div>
      </header>

      {!manages ? (
        <p className="hint-text">Your organization owner manages the plan for your team.</p>
      ) : (
        <>
          <div className="plan-grid">
            {(Object.keys(PLANS) as PlanId[]).map((id) => (
              <section key={id} className="panel plan-card">
                <h2 className="card-title">{PLANS[id].name}</h2>
                <p className="plan-price">
                  {formatPrice(PLANS[id].price.monthly)} <span>a month</span>
                </p>
                <p className="hint-text">
                  or {formatPrice(PLANS[id].price.yearly)} a year (2 months free)
                </p>
                <ul className="plan-features">
                  <li>Up to {PLANS[id].memberLimit} people</li>
                  {TEAM_FEATURES.map((feature) => (
                    <li key={feature}>{feature}</li>
                  ))}
                </ul>

                <form action={startCheckout} className="plan-form">
                  <input type="hidden" name="plan" value={id} />
                  <fieldset className="plan-interval">
                    <legend className="sr-only">How often to pay</legend>
                    <label>
                      <input type="radio" name="interval" value="monthly" defaultChecked /> Monthly
                    </label>
                    <label>
                      <input type="radio" name="interval" value="yearly" /> Yearly
                    </label>
                  </fieldset>
                  <Button type="submit" name="method" value="card" disabled={subscribed}>
                    Subscribe by card
                  </Button>
                  <Button type="submit" name="method" value="mobile_money" variant="outline">
                    Pay once with mobile money
                  </Button>
                </form>
              </section>
            ))}
          </div>

          <p className="hint-text">
            Card subscriptions renew automatically. Mobile money pays for one month or year and
            does not renew.
          </p>

          {subscribed ? (
            <form action={cancelSubscription}>
              <Button type="submit" variant="outline">
                Cancel subscription
              </Button>
            </form>
          ) : null}
        </>
      )}
    </div>
  );
}
