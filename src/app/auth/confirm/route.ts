import { markEmailConfirmed } from "@/lib/emailConsent";
import { localRedirect } from "@/lib/localRedirect";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { safeNext } from "@/lib/utils";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const tokenHash = url.searchParams.get("token_hash");
  const type = url.searchParams.get("type");
  const next = safeNext(url.searchParams.get("next") ?? "/reset-password");

  if (tokenHash && type === "recovery") {
    const supabase = await createServerSupabaseClient();
    const { data, error } = await supabase.auth.verifyOtp({
      type: "recovery",
      token_hash: tokenHash,
    });

    if (!error) {
      // The link was emailed, so opening it proves the address.
      if (data?.user?.email) {
        await markEmailConfirmed(data.user.id, data.user.email);
      }

      return localRedirect(next);
    }
  }

  return localRedirect(
    `/login?error=${encodeURIComponent("That reset link is invalid or has expired. Request a new one.")}`,
  );
}
