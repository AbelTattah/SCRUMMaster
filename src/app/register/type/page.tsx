import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { signOut } from "@/app/actions/auth";
import { OnboardingShell } from "@/components/OnboardingShell";
import { RegisterTypeForm } from "@/components/RegisterTypeForm";
import { getCurrentUser } from "@/lib/auth";
import { PLAN_COOKIE, parsePlanChoice } from "@/lib/billing";

export const metadata: Metadata = { title: "Account type" };

export default async function RegisterTypePage() {
  const current = await getCurrentUser();

  if (!current) {
    redirect(`/login?error=${encodeURIComponent("Sign in to finish creating your account.")}`);
  }

  if (current.profile.onboarding_complete) {
    redirect("/");
  }

  // Someone who picked a paid plan is setting up a team.
  const wantsTeam = Boolean(parsePlanChoice((await cookies()).get(PLAN_COOKIE)?.value));

  return (
    <OnboardingShell
      step={1}
      aside={
        <form action={signOut} className="onb-restart">
          <button type="submit">Start over</button>
        </form>
      }
    >
      <RegisterTypeForm defaultType={wantsTeam ? "organization" : "personal"} />
    </OnboardingShell>
  );
}
