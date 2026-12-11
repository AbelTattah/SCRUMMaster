import { MONTHS } from "@/lib/billing";
import { chargeMetadata, purchaseFromCharge, type ChargeData } from "@/lib/paystack";
import { createAdminClient } from "@/lib/supabase/admin";
import { isUuid } from "@/lib/utils";

export interface PaystackEvent {
  event?: string;
  data?: ChargeData & { subscription_code?: string };
}

/**
 * Apply a verified Paystack webhook. Throwing makes the route answer with an
 * error, and Paystack then retries.
 */
export async function handlePaystackEvent({ event, data }: PaystackEvent): Promise<void> {
  if (!data) {
    return;
  }

  if (event === "charge.success") {
    const bought = purchaseFromCharge(data);
    const userId = chargeMetadata(data).userId ?? (await userForCustomer(data));

    if (!bought || !data.reference || !userId || !isUuid(userId)) {
      // Retrying cannot fix this, so log it for a human and accept the event.
      console.error("[billing] unmatched charge", data.reference);
      return;
    }

    const { error } = await createAdminClient().rpc("apply_payment", {
      p_reference: data.reference,
      p_user_id: userId,
      p_plan: bought.plan,
      p_months: MONTHS[bought.interval],
      p_amount: data.amount,
      p_customer_code: data.customer?.customer_code ?? null,
    });

    if (error) {
      throw new Error(error.message);
    }

    return;
  }

  if (event === "subscription.create" && data.subscription_code) {
    const userId = await userForCustomer(data);

    if (!userId) {
      throw new Error("No account matches this subscription yet.");
    }

    const { error } = await createAdminClient()
      .from("billing")
      .update({
        paystack_subscription_code: data.subscription_code,
        paystack_customer_code: data.customer?.customer_code ?? null,
        cancel_at_period_end: false,
      })
      .eq("user_id", userId);

    if (error) {
      throw new Error(error.message);
    }

    return;
  }

  if (
    (event === "subscription.not_renew" || event === "subscription.disable") &&
    data.subscription_code
  ) {
    const { error } = await createAdminClient()
      .from("billing")
      .update({ cancel_at_period_end: true })
      .eq("paystack_subscription_code", data.subscription_code);

    if (error) {
      throw new Error(error.message);
    }
  }
}

/** Find the account by Paystack customer code, falling back to the email. */
async function userForCustomer(data: ChargeData): Promise<string | null> {
  const admin = createAdminClient();
  const code = data.customer?.customer_code;

  if (code) {
    const { data: row } = await admin
      .from("billing")
      .select("user_id")
      .eq("paystack_customer_code", code)
      .limit(1)
      .maybeSingle<{ user_id: string }>();

    if (row) {
      return row.user_id;
    }
  }

  const email = data.customer?.email?.toLowerCase();

  if (!email) {
    return null;
  }

  const { data: profile } = await admin
    .from("profiles")
    .select("id")
    .eq("email", email)
    .maybeSingle<{ id: string }>();

  return profile?.id ?? null;
}
