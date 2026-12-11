import { createServerSupabaseClient } from "@/lib/supabase/server";

export interface MemberGrantStatus {
  /** The member's public key (public material — safe to show teammates). */
  pub: string | null;
  /** Nobody has granted them the organization key yet. */
  needsGrant: boolean;
}

/**
 * Which teammates still wait for the organization key. Only public keys and
 * whether a grant exists are read — never a key. Grants are normally handed
 * out automatically by any member's open app; the team page's "Activate"
 * button does it on the spot.
 */
export async function memberGrantStatus(
  organizationId: string,
  excludeId: string,
): Promise<Record<string, MemberGrantStatus>> {
  const supabase = await createServerSupabaseClient();
  const { data: profiles } = await supabase
    .from("profiles")
    .select("id")
    .eq("organization_id", organizationId)
    .neq("id", excludeId);
  const ids = (profiles ?? []).map((profile: { id: string }) => profile.id);

  if (ids.length === 0) {
    return {};
  }

  const [identities, grants] = await Promise.all([
    supabase.from("identity_keys").select("user_id,pub").in("user_id", ids),
    supabase.from("organization_key_grants").select("user_id").eq("organization_id", organizationId),
  ]);

  if (identities.error || grants.error) {
    return {}; // key tables not set up yet
  }

  const pubs = new Map((identities.data ?? []).map((row: { user_id: string; pub: string }) => [row.user_id, row.pub]));
  const granted = new Set((grants.data ?? []).map((row: { user_id: string }) => row.user_id));
  const status: Record<string, MemberGrantStatus> = {};

  for (const id of ids) {
    const pub = pubs.get(id) ?? null;

    status[id] = { pub, needsGrant: pub !== null && !granted.has(id) };
  }

  return status;
}
