import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  PLANS,
  billingEnabled,
  entitlement,
  parsePlanChoice,
  planHref,
  type BillingRow,
} from "@/lib/billing";
import { purchaseFromCharge, validSignature } from "@/lib/paystack";

const rpc = vi.fn(async () => ({ data: true, error: null }));

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ rpc }) }));

const NOW = new Date("2026-12-11T12:00:00Z");
const days = (n: number) => new Date(NOW.getTime() + n * 86_400_000).toISOString();
const USER = "1a0f66de-43fa-459d-9192-6ea3780d051c";

function row(values: Partial<BillingRow>): BillingRow {
  return {
    user_id: USER,
    trial_ends_at: days(-1),
    plan: null,
    paid_until: null,
    paystack_customer_code: null,
    paystack_subscription_code: null,
    cancel_at_period_end: false,
    ...values,
  };
}

describe("entitlement", () => {
  it("gives team features during the trial", () => {
    const result = entitlement(row({ trial_ends_at: days(6.5) }), NOW);

    expect(result).toMatchObject({ status: "trial", canUseTeam: true, trialDaysLeft: 7 });
  });

  it("drops to free when the trial ends", () => {
    expect(entitlement(row({}), NOW)).toMatchObject({
      status: "free",
      canUseTeam: false,
      memberLimit: 1,
    });
    expect(entitlement(null, NOW).canUseTeam).toBe(false);
  });

  it("uses the paid plan's member limit", () => {
    const result = entitlement(row({ plan: "business", paid_until: days(20) }), NOW);

    expect(result).toMatchObject({ status: "paid", memberLimit: PLANS.business.memberLimit });
  });

  it("allows a short grace period, then lapses", () => {
    expect(entitlement(row({ plan: "team", paid_until: days(-2) }), NOW).status).toBe("paid");
    expect(entitlement(row({ plan: "team", paid_until: days(-4) }), NOW).status).toBe("free");
  });
});

describe("billingEnabled", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("is off unless asked for, so self-hosting is unrestricted", () => {
    vi.stubEnv("BILLING_ENABLED", "");
    expect(billingEnabled()).toBe(false);
    vi.stubEnv("BILLING_ENABLED", "1");
    expect(billingEnabled()).toBe(true);
  });
});

const charge = {
  reference: "ref_1",
  amount: 12_000,
  currency: "GHS",
  metadata: { user_id: USER, plan: "team", interval: "monthly" },
};

describe("purchaseFromCharge", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("reads a one-off payment from its metadata", () => {
    expect(purchaseFromCharge(charge)).toEqual({ plan: "team", interval: "monthly" });
  });

  it("reads metadata that comes back as a string", () => {
    expect(purchaseFromCharge({ ...charge, metadata: JSON.stringify(charge.metadata) })).toEqual({
      plan: "team",
      interval: "monthly",
    });
    expect(purchaseFromCharge({ ...charge, metadata: "not json" })).toBeNull();
  });

  it("rejects a short amount or another currency", () => {
    expect(purchaseFromCharge({ ...charge, amount: 100 })).toBeNull();
    expect(purchaseFromCharge({ ...charge, currency: "NGN" })).toBeNull();
    expect(
      purchaseFromCharge({ ...charge, metadata: { plan: "business", interval: "yearly" } }),
    ).toBeNull();
  });

  it("reads a renewal from the Paystack plan code", () => {
    vi.stubEnv("PAYSTACK_PLAN_BUSINESS_YEARLY", "PLN_by");

    expect(
      purchaseFromCharge({ amount: 300_000, currency: "GHS", plan: { plan_code: "PLN_by" } }),
    ).toEqual({ plan: "business", interval: "yearly" });
  });
});

describe("webhook", () => {
  const secret = "test-secret";
  const sign = (body: string) => createHmac("sha512", secret).update(body).digest("hex");

  beforeEach(() => {
    rpc.mockClear();
    vi.stubEnv("PAYSTACK_SECRET_KEY", secret);
  });
  afterEach(() => vi.unstubAllEnvs());

  async function post(body: string, signature: string) {
    const { POST } = await import("@/app/api/billing/webhook/route");

    return POST(
      new Request("http://localhost/api/billing/webhook", {
        method: "POST",
        body,
        headers: { "x-paystack-signature": signature },
      }),
    );
  }

  it("checks signatures", () => {
    expect(validSignature("{}", sign("{}"), secret)).toBe(true);
    expect(validSignature("{ }", sign("{}"), secret)).toBe(false);
    expect(validSignature("{}", null, secret)).toBe(false);
  });

  it("ignores a forged request", async () => {
    const body = JSON.stringify({ event: "charge.success", data: charge });

    expect((await post(body, "forged")).status).toBe(401);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("records a signed payment under its reference", async () => {
    const body = JSON.stringify({ event: "charge.success", data: charge });

    expect((await post(body, sign(body))).status).toBe(200);
    expect(rpc).toHaveBeenCalledWith(
      "apply_payment",
      expect.objectContaining({ p_reference: "ref_1", p_user_id: USER, p_months: 1 }),
    );
  });

  it("grants nothing for an underpayment", async () => {
    const body = JSON.stringify({ event: "charge.success", data: { ...charge, amount: 1 } });

    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect((await post(body, sign(body))).status).toBe(200);
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("plan choice", () => {
  it("reads the cookie and URL forms, ignoring junk", () => {
    expect(parsePlanChoice("team.yearly")).toEqual({ plan: "team", interval: "yearly" });
    expect(parsePlanChoice("business", "bogus")).toEqual({ plan: "business", interval: "monthly" });
    expect(parsePlanChoice("free")).toBeNull();
    expect(parsePlanChoice(undefined)).toBeNull();
  });

  it("sends visitors to sign up and members to billing", () => {
    expect(planHref("team", "yearly", false)).toBe("/register?plan=team&interval=yearly");
    expect(planHref("team", "monthly", true)).toBe("/billing?plan=team&interval=monthly");
    expect(planHref("free", "monthly", false)).toBe("/register");
  });
});
