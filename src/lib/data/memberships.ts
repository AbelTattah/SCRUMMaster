import { createAdminClient } from "@/lib/supabase/admin";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import type { OrganizationSummary } from "@/lib/types";

/**
 * Team membership. A person can belong to several organizations; the one in
 * profiles.organization_id is the team they are working in right now.
 *
 * Reads use the signed-in session (teammates may read each other's
 * memberships). Writes use the service role, so callers must authorize first.
 */

export async function listMemberIds(organizationId: string): Promise<string[]> {
  const { data } = await (await createServerSupabaseClient())
    .from("organization_members")
    .select("user_id")
    .eq("organization_id", organizationId);

  return (data ?? []).map((row: { user_id: string }) => row.user_id);
}

export async function isMember(organizationId: string, userId: string): Promise<boolean> {
  const { data } = await (await createServerSupabaseClient())
    .from("organization_members")
    .select("user_id")
    .eq("organization_id", organizationId)
    .eq("user_id", userId)
    .maybeSingle<{ user_id: string }>();

  return Boolean(data);
}

/** Every team this person belongs to, oldest membership first. */
export async function listMyOrganizations(userId: string): Promise<OrganizationSummary[]> {
  const { data } = await (await createServerSupabaseClient())
    .from("organization_members")
    .select("joined_at, organization:organizations(id,name,owner_id)")
    .eq("user_id", userId)
    .order("joined_at", { ascending: true });

  return ((data ?? []) as unknown as { organization: OrganizationSummary | null }[])
    .map((row) => row.organization)
    .filter((organization): organization is OrganizationSummary => Boolean(organization));
}

export async function addMembership(
  organizationId: string,
  userId: string,
): Promise<{ error: string | null }> {
  const { error } = await createAdminClient()
    .from("organization_members")
    .insert({ organization_id: organizationId, user_id: userId });

  // 23505: already a member.
  return { error: error && error.code !== "23505" ? error.message : null };
}

/** The database also drops their key grant and moves their active team. */
export async function removeMembership(
  organizationId: string,
  userId: string,
): Promise<{ error: string | null }> {
  const { error } = await createAdminClient()
    .from("organization_members")
    .delete()
    .eq("organization_id", organizationId)
    .eq("user_id", userId);

  return { error: error?.message ?? null };
}
