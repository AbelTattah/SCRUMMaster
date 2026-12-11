import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import { supabaseServiceRoleKey, supabaseUrl } from "@/lib/env";

let admin: SupabaseClient | null = null;

/** False in the desktop app, which ships without the service-role key. */
export function hasAdminKey(): boolean {
  return Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY);
}

/**
 * Service-role client. It bypasses row level security, so every caller must
 * first establish the signed-in user and scope each query to that user.
 */
export function createAdminClient(): SupabaseClient {
  if (!admin) {
    admin = createClient(supabaseUrl(), supabaseServiceRoleKey(), {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    });
  }

  return admin;
}
