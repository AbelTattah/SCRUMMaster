import type { Metadata } from "next";

import { RegisterForm } from "@/components/auth/RegisterForm";
import { RememberPlan } from "@/components/billing/RememberPlan";
import { OnboardingShell } from "@/components/OnboardingShell";
import { requireGuest } from "@/lib/auth";
import { PLANS, TRIAL_DAYS, billingEnabled, parsePlanChoice } from "@/lib/billing";
import { firstParam } from "@/lib/utils";

export const metadata: Metadata = { title: "Create account" };

export default async function RegisterPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireGuest();
  const params = await searchParams;
  const choice = billingEnabled()
    ? parsePlanChoice(firstParam(params.plan), firstParam(params.interval))
    : null;
  const notice = choice
    ? `${PLANS[choice.plan].name} plan selected. Your first ${TRIAL_DAYS} days are free, no card needed.`
    : firstParam(params.notice).trim();
  const error = firstParam(params.error).trim();

  return (
    <OnboardingShell step={0}>
      {choice ? <RememberPlan {...choice} /> : null}
      <RegisterForm notice={notice} initialError={error} />
    </OnboardingShell>
  );
}
