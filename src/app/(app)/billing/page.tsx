import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { cancelSubscription } from "@/app/actions/billing";
import { ActivationStatus } from "@/components/billing/ActivationStatus";
import { PlanCards } from "@/components/billing/PlanCards";
import { GuestSignInRequired } from "@/components/GuestSignInRequired";
import { Button } from "@/components/ui/button";
import { getCurrentUser, requireOnboardedUser } from "@/lib/auth";
import {
  PLANS,
  billingEnabled,
  entitlement,
  parsePlanChoice,
  type Entitlement,
} from "@/lib/billing";
import { billingOwnerId, getBillingRow, getEntitlement } from "@/lib/data/billing";
import { firstParam } from "@/lib/utils";

export const metadata: Metadata = { title: "Billing" };

function day(value: string): string {
  return new Date(value).toLocaleDateString("en-GB", { dateStyle: "long" });
}

function describe(plan: Entitlement, cancelled: boolean): { name: string; detail: string } {
  if (plan.status === "paid" && plan.plan && plan.paidUntil) {
    return {
      name: PLANS[plan.plan].name,
      detail: cancelled
        ? `Cancelled. Your plan ends on ${day(plan.paidUntil)}.`
        : `Paid until ${day(plan.paidUntil)}.`,
    };
  }

  if (plan.status === "trial") {
    return {
      name: "Free trial",
      detail: `${plan.trialDaysLeft} ${plan.trialDaysLeft === 1 ? "day" : "days"} left with every team feature. Pick a plan to keep them.`,
    };
  }

  return { name: "Free", detail: "Your personal tasks are always free." };
}

export default async function BillingPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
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

  const params = await searchParams;
  const choice = parsePlanChoice(firstParam(params.plan), firstParam(params.interval));
  const returning = firstParam(params.checkout) === "success";
  const ownerId = billingOwnerId(current);

  // Show the plans even if the billing tables are missing, but take no money.
  const data = await Promise.all([getEntitlement(ownerId), getBillingRow(ownerId)]).catch(
    (error) => {
      console.error("[billing]", error);
      return null;
    },
  );
  const [plan, row] = data ?? [entitlement(null), null];
  const ready = data !== null;
  const manages = !current.organization || current.isOwner;
  const subscribed = Boolean(row?.paystack_subscription_code && !row.cancel_at_period_end);
  const summary = describe(plan, Boolean(row?.cancel_at_period_end));

  return (
    <div className="page">
      <header className="page-header">
        <div className="page-heading">
          <h1 className="greeting">Plans &amp; billing</h1>
          <p className="date-line">Manage your plan and payments.</p>
        </div>
      </header>

      {returning ? <ActivationStatus active={plan.status === "paid"} /> : null}

      {!ready ? (
        <p className="plan-notice" role="alert">
          Billing is not set up in the database yet, so payments are turned off.
        </p>
      ) : (
        <section className="panel plan-current">
          <div>
            <p className="hint-text">Current plan</p>
            <h2 className="plan-current-name">{summary.name}</h2>
            <p className="hint-text">{summary.detail}</p>
          </div>
          {subscribed && manages ? (
            <form action={cancelSubscription}>
              <Button type="submit" variant="outline">
                Cancel subscription
              </Button>
            </form>
          ) : null}
        </section>
      )}

      {!manages ? (
        <p className="hint-text">Your organization owner manages the plan for your team.</p>
      ) : (
        <>
          <PlanCards
            signedIn
            toggle
            initialInterval={choice?.interval}
            highlight={choice?.plan}
            checkout={{
              current: plan.status === "paid" ? plan.plan : plan.status === "free" ? "free" : null,
              subscribed,
              ready,
            }}
          />
          <p className="hint-text plan-footnote">
            Secure checkout by Paystack. Card plans renew automatically; mobile money pays for one
            month or year and does not renew.
          </p>
        </>
      )}
    </div>
  );
}
