"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { requireOnboardedUser } from "@/lib/auth";
import { PLANS, billingEnabled, isInterval, isPlanId } from "@/lib/billing";
import { countMembers, getBillingRow } from "@/lib/data/billing";
import { siteUrl } from "@/lib/env";
import { disableSubscription, initializeCheckout } from "@/lib/paystack";
import { createAdminClient } from "@/lib/supabase/admin";

function back(key: "notice" | "error", message: string): never {
  redirect(`/billing?${key}=${encodeURIComponent(message)}`);
}

async function requireBillingOwner() {
  const current = await requireOnboardedUser();

  if (!billingEnabled()) {
    back("error", "Billing is not turned on.");
  }

  if (current.organization && !current.isOwner) {
    back("error", "Your organization owner manages billing.");
  }

  return current;
}

export async function startCheckout(formData: FormData): Promise<void> {
  const current = await requireBillingOwner();
  const plan = formData.get("plan");
  const interval = formData.get("interval");
  const method = formData.get("method") === "mobile_money" ? "mobile_money" : "card";

  if (!isPlanId(plan) || !isInterval(interval)) {
    back("error", "Choose a plan.");
  }

  if (
    current.organization &&
    (await countMembers(current.organization.id)) > PLANS[plan].memberLimit
  ) {
    back("error", `Your team is larger than the ${PLANS[plan].name} plan allows.`);
  }

  const row = await getBillingRow(current.id);

  // Two live card subscriptions would charge the buyer twice.
  if (method === "card" && row?.paystack_subscription_code && !row.cancel_at_period_end) {
    back("error", "Cancel your current subscription before starting a new one.");
  }

  let url: string;

  try {
    url = await initializeCheckout({
      email: current.email,
      userId: current.id,
      plan,
      interval,
      method,
      callbackUrl: `${siteUrl()}/billing?notice=${encodeURIComponent(
        "Thanks! Your plan updates as soon as the payment is confirmed.",
      )}`,
    });
  } catch (error) {
    console.error("[billing] checkout failed", error);
    back("error", "Could not start the payment. Please try again.");
  }

  redirect(url);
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
