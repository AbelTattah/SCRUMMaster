import { markEmailConfirmed, readConfirmToken } from "@/lib/emailConsent";
import { emailPage } from "@/lib/emailPage";

export const dynamic = "force-dynamic";

function claimFrom(request: Request) {
  return readConfirmToken(new URL(request.url).searchParams.get("t") ?? "");
}

const invalid = () =>
  emailPage(
    "This link has expired",
    "Open Settings and save your notification choices again to get a new one.",
    undefined,
    400,
  );

export async function GET(request: Request) {
  const claim = claimFrom(request);

  return claim
    ? emailPage("Confirm your email", `Send Scrum Master reminders to ${claim.email}?`, "Yes, send them")
    : invalid();
}

export async function POST(request: Request) {
  const claim = claimFrom(request);

  if (!claim) {
    return invalid();
  }

  await markEmailConfirmed(claim.userId, claim.email);

  return emailPage("Email confirmed", "Reminders will arrive here. Every one has an unsubscribe link.");
}
