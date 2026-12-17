import { readUnsubscribeToken } from "@/lib/emailConsent";
import { emailPage } from "@/lib/emailPage";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

function token(request: Request): string {
  return new URL(request.url).searchParams.get("t") ?? "";
}

const invalid = () =>
  emailPage("This link didn't work", "Sign in and turn email notifications off in Settings.", undefined, 400);

export async function GET(request: Request) {
  return readUnsubscribeToken(token(request))
    ? emailPage("Stop reminder emails?", "You will still get password resets and other account messages.", "Unsubscribe")
    : invalid();
}

/** The button above, and the one-click unsubscribe mail apps send (RFC 8058). */
export async function POST(request: Request) {
  const claim = readUnsubscribeToken(token(request));

  if (!claim) {
    return invalid();
  }

  const { error } = await createAdminClient()
    .from("profiles")
    .update({ notify_email: false })
    .eq("id", claim.userId);

  return error
    ? emailPage("Something went wrong", "Please try the link again in a minute.", undefined, 500)
    : emailPage("You're unsubscribed", "No more reminder emails. You can turn them back on in Settings.");
}
