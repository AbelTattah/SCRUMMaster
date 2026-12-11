"use client";

import { Crown } from "lucide-react";
import Link from "next/link";
import { createContext, useContext, type ReactNode } from "react";

import { PLANS, type Entitlement, type PlanId } from "@/lib/billing";

export interface PlanState {
  /** False when this deployment sells nothing; no plan UI is shown then. */
  billing: boolean;
  /** "unknown" when the plan could not be read: offer upgrades, lock nothing. */
  status: Entitlement["status"] | "unknown";
  plan: PlanId | null;
  trialDaysLeft: number;
  /** Whether this person pays, rather than their organization owner. */
  manages: boolean;
  guest: boolean;
}

const NO_BILLING: PlanState = {
  billing: false,
  status: "unrestricted",
  plan: null,
  trialDaysLeft: 0,
  manages: false,
  guest: false,
};

const Context = createContext<PlanState>(NO_BILLING);

export function PlanProvider({ value, children }: { value: PlanState; children: ReactNode }) {
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function usePlan(): PlanState & { locked: boolean } {
  const state = useContext(Context);

  return { ...state, locked: state.billing && state.status === "free" };
}

/** Where every upgrade leads: the plans page inside the app. */
export const UPGRADE_HREF = "/billing";

/** Header button: shows the paid plan, or invites an upgrade. */
export function PremiumButton() {
  const { billing, status, plan, trialDaysLeft, manages } = usePlan();

  if (!billing || status === "unrestricted") {
    return null;
  }

  if (status === "paid" && plan) {
    const label = `${PLANS[plan].name} plan`;

    return manages ? (
      <Link className="premium-pill premium-pill--paid" href={UPGRADE_HREF} title={label}>
        <Crown aria-hidden="true" />
        <span>{PLANS[plan].name}</span>
      </Link>
    ) : (
      <span className="premium-pill premium-pill--paid" title={label}>
        <Crown aria-hidden="true" />
        <span>{PLANS[plan].name}</span>
      </span>
    );
  }

  return (
    <Link className="premium-pill" href={UPGRADE_HREF}>
      <Crown aria-hidden="true" />
      <span>{status === "trial" ? `Trial: ${trialDaysLeft}d` : "Upgrade"}</span>
    </Link>
  );
}

/** Small crown beside a menu item that needs a paid plan. */
export function PremiumMark() {
  return usePlan().locked ? (
    <Crown className="premium-mark" role="img" aria-label="Needs a paid plan" />
  ) : null;
}
