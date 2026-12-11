import { createHmac, timingSafeEqual } from "node:crypto";

import {
  CURRENCY,
  PLANS,
  isInterval,
  isPlanId,
  type Interval,
  type PlanId,
} from "@/lib/billing";
import { requireEnv } from "@/lib/env";

const API = "https://api.paystack.co";

export type PaymentMethod = "card" | "mobile_money";

/** The Paystack plan code for a card subscription, from the environment. */
export function planCode(plan: PlanId, interval: Interval): string | undefined {
  return process.env[`PAYSTACK_PLAN_${plan}_${interval}`.toUpperCase()] || undefined;
}

export function planForCode(code: string): { plan: PlanId; interval: Interval } | null {
  for (const plan of Object.keys(PLANS) as PlanId[]) {
    for (const interval of ["monthly", "yearly"] as const) {
      if (planCode(plan, interval) === code) {
        return { plan, interval };
      }
    }
  }

  return null;
}

/** Paystack signs the raw request body with the secret key (HMAC SHA-512). */
export function validSignature(body: string, signature: string | null, secret: string): boolean {
  if (!signature) {
    return false;
  }

  const expected = Buffer.from(createHmac("sha512", secret).update(body).digest("hex"));
  const given = Buffer.from(signature);

  return given.length === expected.length && timingSafeEqual(given, expected);
}

export interface ChargeData {
  reference?: string;
  amount?: number;
  currency?: string;
  metadata?: unknown;
  customer?: { customer_code?: string; email?: string };
  plan?: unknown;
}

export function chargeMetadata(data: ChargeData): { userId?: string; plan?: unknown; interval?: unknown } {
  let meta = data.metadata;

  // Paystack can echo metadata back as a JSON string.
  if (typeof meta === "string") {
    try {
      meta = JSON.parse(meta);
    } catch {
      return {};
    }
  }

  if (!meta || typeof meta !== "object") {
    return {};
  }

  const record = meta as Record<string, unknown>;

  return {
    userId: typeof record.user_id === "string" ? record.user_id : undefined,
    plan: record.plan,
    interval: record.interval,
  };
}

/**
 * What a successful charge bought. Returns null unless the currency matches and
 * the amount covers the price, so a cheaper payment never unlocks a plan.
 */
export function purchaseFromCharge(data: ChargeData): { plan: PlanId; interval: Interval } | null {
  // Renewals carry the Paystack plan; one-off payments carry our metadata.
  const planField = data.plan as { plan_code?: unknown } | string | null | undefined;
  const code = typeof planField === "string" ? planField : planField?.plan_code;
  let bought = typeof code === "string" && code ? planForCode(code) : null;

  if (!bought) {
    const { plan, interval } = chargeMetadata(data);

    bought = isPlanId(plan) && isInterval(interval) ? { plan, interval } : null;
  }

  if (!bought || data.currency !== CURRENCY) {
    return null;
  }

  return (data.amount ?? 0) >= PLANS[bought.plan].price[bought.interval] ? bought : null;
}

async function paystack<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${requireEnv("PAYSTACK_SECRET_KEY")}`,
      "Content-Type": "application/json",
    },
    cache: "no-store",
  });
  const body = (await response.json()) as { status?: boolean; message?: string; data?: T };

  if (!response.ok || !body.status) {
    throw new Error(body.message || `Paystack request failed (${response.status})`);
  }

  return body.data as T;
}

/**
 * Start a checkout and return its access code, which the browser hands to
 * Paystack's popup. The amount, plan and channels are fixed here, on the server.
 */
export async function initializeCheckout(options: {
  email: string;
  userId: string;
  plan: PlanId;
  interval: Interval;
  method: PaymentMethod;
  callbackUrl: string;
}): Promise<string> {
  const { plan, interval, method } = options;
  let subscription: string | undefined;

  if (method === "card") {
    subscription = planCode(plan, interval);

    if (!subscription) {
      throw new Error(`No Paystack plan code is set for ${plan} ${interval}.`);
    }
  }

  const data = await paystack<{ access_code: string }>("/transaction/initialize", {
    method: "POST",
    body: JSON.stringify({
      email: options.email,
      amount: PLANS[plan].price[interval],
      currency: CURRENCY,
      channels: [method],
      plan: subscription,
      callback_url: options.callbackUrl,
      metadata: { user_id: options.userId, plan, interval },
    }),
  });

  return data.access_code;
}

export async function disableSubscription(code: string): Promise<void> {
  const subscription = await paystack<{ email_token: string }>(
    `/subscription/${encodeURIComponent(code)}`,
  );

  await paystack("/subscription/disable", {
    method: "POST",
    body: JSON.stringify({ code, token: subscription.email_token }),
  });
}
