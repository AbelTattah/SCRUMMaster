import {
  UNRESTRICTED,
  billingEnabled,
  entitlement,
  type BillingRow,
  type Entitlement,
} from "@/lib/billing";
import { createAdminClient, hasAdminKey } from "@/lib/supabase/admin";
import type { CurrentUser, Organization } from "@/lib/types";

/** Whose subscription covers this user: their organization owner's, or their own. */
export function billingOwnerId(current: Pick<CurrentUser, "id" | "organization">): string {
  return current.organization?.owner_id ?? current.id;
}

/** Service role: a member may not read their owner's row directly. */
export async function getBillingRow(userId: string): Promise<BillingRow | null> {
  const { data, error } = await createAdminClient()
    .from("billing")
    .select("*")
    .eq("user_id", userId)
    .maybeSingle<BillingRow>();

  if (error) {
    throw new Error(`Could not read billing: ${error.message}`);
  }

  return data ?? null;
}

export async function getEntitlement(ownerId: string): Promise<Entitlement> {
  if (!billingEnabled() || !hasAdminKey()) {
    return UNRESTRICTED;
  }

  return entitlement(await getBillingRow(ownerId));
}

export async function canUseTeam(
  current: Pick<CurrentUser, "id" | "organization">,
): Promise<boolean> {
  return (await getEntitlement(billingOwnerId(current))).canUseTeam;
}

export async function countMembers(organizationId: string): Promise<number> {
  const { count, error } = await createAdminClient()
    .from("organization_members")
    .select("user_id", { count: "exact", head: true })
    .eq("organization_id", organizationId);

  if (error) {
    throw new Error(`Could not count members: ${error.message}`);
  }

  return count ?? 0;
}

/** Why one more person cannot join this organization, or null if they can. */
export async function memberSlotError(
  organization: Pick<Organization, "id" | "owner_id">,
): Promise<string | null> {
  const plan = await getEntitlement(organization.owner_id);

  if (plan.status === "unrestricted") {
    return null;
  }

  if (!plan.canUseTeam) {
    return "Adding team members needs a paid plan. Choose one on the Billing page.";
  }

  if ((await countMembers(organization.id)) >= plan.memberLimit) {
    return `Your plan allows ${plan.memberLimit} people. Upgrade on the Billing page to add more.`;
  }

  return null;
}
