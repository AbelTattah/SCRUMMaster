"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { requireOnboardedUser } from "@/lib/auth";
import { PLANS, billingEnabled, isInterval, isPlanId } from "@/lib/billing";
import { countMembers, getBillingRow } from "@/lib/data/billing";
import { siteUrl } from "@/lib/env";
import { disableSubscription, initializeCheckout, type PaymentMethod } from "@/lib/paystack";
import { createAdminClient } from "@/lib/supabase/admin";
import type { CurrentUser } from "@/lib/types";

function back(key: "notice" | "error", message: string): never {
  redirect(`/billing?${key}=${encodeURIComponent(message)}`);
}

/** Why this person cannot manage billing, or null when they can. */
function billingProblem(current: CurrentUser): string | null {
  if (!billingEnabled()) {
    return "Billing is not turned on.";
  }

  if (current.organization && !current.isOwner) {
    return "Your organization owner manages billing.";
  }

  return null;
}

async function requireBillingOwner(): Promise<CurrentUser> {
  const current = await requireOnboardedUser();
  const problem = billingProblem(current);

  if (problem) {
    back("error", problem);
  }

  return current;
}

/** An access code for Paystack's popup, or a message to show instead. */
export type CheckoutResult = { accessCode: string } | { error: string };

export async function startCheckout(choice: {
  plan: unknown;
  interval: unknown;
  method: unknown;
}): Promise<CheckoutResult> {
  const current = await requireOnboardedUser();
  const problem = billingProblem(current);
  const { plan, interval } = choice;
  const method: PaymentMethod = choice.method === "mobile_money" ? "mobile_money" : "card";

  if (problem) {
    return { error: problem };
  }

  if (!isPlanId(plan) || !isInterval(interval)) {
    return { error: "Choose a plan." };
  }

  if (
    current.organization &&
    (await countMembers(current.organization.id)) > PLANS[plan].memberLimit
  ) {
    return { error: `Your team is larger than the ${PLANS[plan].name} plan allows.` };
  }

  const row = await getBillingRow(current.id);

  // Two live card subscriptions would charge the buyer twice.
  if (method === "card" && row?.paystack_subscription_code && !row.cancel_at_period_end) {
    return { error: "Cancel your current subscription before starting a new one." };
  }

  try {
    const accessCode = await initializeCheckout({
      email: current.email,
      userId: current.id,
      plan,
      interval,
      method,
      callbackUrl: `${siteUrl()}/billing?checkout=success`,
    });

    return { accessCode };
  } catch (error) {
    console.error("[billing] checkout failed", error);
    return { error: "Could not start the payment. Please try again." };
  }
}

export async function cancelSubscription(): Promise<void> {
  const current = await requireBillingOwner();
  const row = await getBillingRow(current.id);

  if (!row?.paystack_subscription_code) {
    back("error", "There is no subscription to cancel.");
  }

  try {
    await disableSubscription(row.paystack_subscription_code);
  } catch (error) {
    console.error("[billing] cancel failed", error);
    back("error", "Could not cancel the subscription. Please try again.");
  }

  await createAdminClient()
    .from("billing")
    .update({ cancel_at_period_end: true })
    .eq("user_id", current.id);

  revalidatePath("/billing");
  back("notice", "Subscription cancelled. You keep your plan until the period ends.");
}
