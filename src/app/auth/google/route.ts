import { NextResponse } from "next/server";

import { siteUrl } from "@/lib/env";
import { localRedirect } from "@/lib/localRedirect";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export async function GET() {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: {
      redirectTo: `${siteUrl()}/auth/callback`,
    },
  });

  if (error || !data.url) {
    return localRedirect(
      `/login?error=${encodeURIComponent("Google sign-in is not available right now.")}`,
    );
  }

  return NextResponse.redirect(data.url);
}
