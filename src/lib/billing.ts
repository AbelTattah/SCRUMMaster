/**
 * Plans and entitlements for the hosted service. Pure code, safe to import
 * anywhere. Billing is off unless BILLING_ENABLED is set, so self-hosted
 * installs have every feature.
 */

export const CURRENCY = "GHS";
export const TRIAL_DAYS = 7;
/** Extra days after a period ends, so a late renewal does not lock anyone out. */
export const GRACE_DAYS = 3;

export type PlanId = "team" | "business";
export type Interval = "monthly" | "yearly";

/** Prices are in pesewas (GHS × 100). memberLimit includes the owner. */
export const PLANS: Record<
  PlanId,
  { name: string; memberLimit: number; price: Record<Interval, number> }
> = {
  team: { name: "Team", memberLimit: 5, price: { monthly: 12_000, yearly: 120_000 } },
  business: { name: "Business", memberLimit: 15, price: { monthly: 30_000, yearly: 300_000 } },
};

export const MONTHS: Record<Interval, number> = { monthly: 1, yearly: 12 };

export const FREE_FEATURES = [
  "Unlimited personal tasks",
  "List, board and calendar views",
  "Attachments and end-to-end encryption",
  "Offline use and personal reports",
];

export const TEAM_FEATURES = [
  "Team members and task assignment",
  "Sprints and Scrum events",
  "Nexus boards",
  "Team reports",
];

export interface BillingRow {
  user_id: string;
  trial_ends_at: string;
  plan: PlanId | null;
  paid_until: string | null;
  paystack_customer_code: string | null;
  paystack_subscription_code: string | null;
  cancel_at_period_end: boolean;
}

export interface Entitlement {
  status: "unrestricted" | "paid" | "trial" | "free";
  plan: PlanId | null;
  canUseTeam: boolean;
  /** People allowed in the organization, owner included. */
  memberLimit: number;
  trialDaysLeft: number;
  paidUntil: string | null;
}

export const UNRESTRICTED: Entitlement = {
  status: "unrestricted",
  plan: null,
  canUseTeam: true,
  memberLimit: Number.POSITIVE_INFINITY,
  trialDaysLeft: 0,
  paidUntil: null,
};

const DAY = 86_400_000;

export function billingEnabled(): boolean {
  const value = process.env.BILLING_ENABLED;

  return value === "1" || value === "true";
}

export function isPlanId(value: unknown): value is PlanId {
  return value === "team" || value === "business";
}

export function isInterval(value: unknown): value is Interval {
  return value === "monthly" || value === "yearly";
}

export function entitlement(row: BillingRow | null, now: Date = new Date()): Entitlement {
  const paidUntil = row?.paid_until ?? null;

  if (row?.plan && paidUntil && Date.parse(paidUntil) + GRACE_DAYS * DAY > now.getTime()) {
    return {
      status: "paid",
      plan: row.plan,
      canUseTeam: true,
      memberLimit: PLANS[row.plan].memberLimit,
      trialDaysLeft: 0,
      paidUntil,
    };
  }

  const trialLeft = row ? Date.parse(row.trial_ends_at) - now.getTime() : 0;

  if (trialLeft > 0) {
    return {
      status: "trial",
      plan: null,
      canUseTeam: true,
      memberLimit: PLANS.team.memberLimit,
      trialDaysLeft: Math.ceil(trialLeft / DAY),
      paidUntil,
    };
  }

  return {
    status: "free",
    plan: null,
    canUseTeam: false,
    memberLimit: 1,
    trialDaysLeft: 0,
    paidUntil,
  };
}

export function formatPrice(pesewas: number): string {
  return `${CURRENCY} ${(pesewas / 100).toLocaleString("en-GH")}`;
}

export type CardId = "free" | PlanId;

/** The three cards shown wherever plans are offered. */
export const PLAN_CARDS: {
  id: CardId;
  name: string;
  caption: string;
  features: string[];
  popular?: boolean;
}[] = [
  { id: "free", name: "Free", caption: "For one person", features: FREE_FEATURES },
  {
    id: "team",
    name: PLANS.team.name,
    caption: `Up to ${PLANS.team.memberLimit} people`,
    features: ["Everything in Free", ...TEAM_FEATURES],
    popular: true,
  },
  {
    id: "business",
    name: PLANS.business.name,
    caption: `Up to ${PLANS.business.memberLimit} people`,
    features: [
      "Everything in Team",
      `Room for ${PLANS.business.memberLimit} people`,
      "Suits several teams working on one product",
    ],
  },
];

export interface PlanChoice {
  plan: PlanId;
  interval: Interval;
}

/** Remembers the plan someone picked while they sign up or sign in. */
export const PLAN_COOKIE = "scrum-plan";

/** Read a "team.yearly" cookie value, or a plan and interval from a URL. */
export function parsePlanChoice(plan: unknown, interval?: unknown): PlanChoice | null {
  if (typeof plan === "string" && interval === undefined) {
    [plan, interval] = plan.split(".");
  }

  if (!isPlanId(plan)) {
    return null;
  }

  return { plan, interval: isInterval(interval) ? interval : "monthly" };
}

/** Where a plan button leads, depending on whether the visitor has an account. */
export function planHref(id: CardId, interval: Interval, signedIn: boolean): string {
  if (id === "free") {
    return signedIn ? "/" : "/register";
  }

  return `${signedIn ? "/billing" : "/register"}?plan=${id}&interval=${interval}`;
}
