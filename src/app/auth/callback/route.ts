import { markEmailConfirmed } from "@/lib/emailConsent";
import { localRedirect } from "@/lib/localRedirect";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { safeNext } from "@/lib/utils";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const next = safeNext(url.searchParams.get("next"));

  if (code) {
    const supabase = await createServerSupabaseClient();
    const { data, error } = await supabase.auth.exchangeCodeForSession(code);

    if (!error) {
      // Google only hands out addresses it has verified.
      if (data?.user?.email && data.user.app_metadata?.provider === "google") {
        await markEmailConfirmed(data.user.id, data.user.email);
      }

      const response = localRedirect(next);
      // Guest mode wins over a real session, so signing in has to end it.
      response.cookies.delete("scrum-guest");
      return response;
    }
  }

  return localRedirect(
    `/login?error=${encodeURIComponent("That sign-in link is no longer valid. Please try again.")}`,
  );
}
