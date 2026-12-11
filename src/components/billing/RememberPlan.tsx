"use client";

import { useEffect } from "react";

import { PLAN_COOKIE, type PlanChoice } from "@/lib/billing";

/**
 * Keep the chosen plan through sign-up (including Google, which leaves the
 * site), so the account type step can default to a team.
 */
export function RememberPlan({ plan, interval }: PlanChoice) {
  useEffect(() => {
    document.cookie = `${PLAN_COOKIE}=${plan}.${interval}; path=/; max-age=3600; samesite=lax`;
  }, [plan, interval]);

  return null;
}
