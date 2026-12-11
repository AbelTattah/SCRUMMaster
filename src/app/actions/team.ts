"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { requireOnboardedUser } from "@/lib/auth";
import { isMember } from "@/lib/data/memberships";
import { parseEmails } from "@/lib/memberEmails";
import { addMemberToOrganization, removeMemberFromOrganization } from "@/lib/members";
import { createAdminClient } from "@/lib/supabase/admin";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { isUuid } from "@/lib/utils";

function field(formData: FormData, name: string): string {
  const value = formData.get(name);

  return typeof value === "string" ? value : "";
}

function back(key: "notice" | "error", message: string): never {
  redirect(`/team?${key}=${encodeURIComponent(message)}`);
}

async function memberInOrganization(
  memberId: string,
  organizationId: string,
): Promise<{ name: string } | null> {
  if (!(await isMember(organizationId, memberId))) {
    return null;
  }

  const { data } = await (await createServerSupabaseClient())
    .from("profiles")
    .select("name")
    .eq("id", memberId)
    .maybeSingle<{ name: string }>();

  return data ?? null;
}

export async function addMember(formData: FormData): Promise<void> {
  const current = await requireOnboardedUser();

  if (!current.isOwner || !current.organization) {
    back("error", "Only the organization owner can add members.");
  }

  const { emails, invalid } = parseEmails(field(formData, "email"));

  if (invalid.length > 0) {
    back("error", `Invalid email address: ${invalid[0]}.`);
  }

  if (emails.length === 0) {
    back("error", "Enter at least one email address.");
  }

  const self = current.email.toLowerCase();
  const targets = emails.filter((email) => email !== self);

  if (targets.length === 0) {
    back("error", "You already own this organization.");
  }

  const added: string[] = [];
  const duplicates: string[] = [];
  const failed: string[] = [];

  for (const email of targets) {
    const result = await addMemberToOrganization(
      current.organization,
      current.profile.name,
      email,
    );

    switch (result.status) {
      case "invited":
        added.push(`${email} (invited)`);
        break;
      case "attached":
        added.push(
          result.emailSent
            ? result.name
            : `${result.name} (added; invite email could not be sent)`,
        );
        break;
      case "duplicate":
        duplicates.push(email);
        break;
      default:
        failed.push(`${email}: ${result.message}`);
    }
  }

  revalidatePath("/", "layout");

  const parts: string[] = [];
  if (added.length > 0) {
    parts.push(`Added ${added.length}: ${added.join(", ")}`);
  }
  if (duplicates.length > 0) {
    parts.push(`Already members: ${duplicates.join(", ")}`);
  }
  if (failed.length > 0) {
    parts.push(`Failed: ${failed.join("; ")}`);
  }

  back(failed.length > 0 ? "error" : "notice", parts.join(". "));
}

/**
 * Open another of your teams. The client reloads afterwards, so the app and
 * its encryption keys start over in the chosen team.
 */
export async function switchOrganization(organizationId: string): Promise<{ error: string | null }> {
  const current = await requireOnboardedUser();

  if (!isUuid(organizationId) || !(await isMember(organizationId, current.id))) {
    return { error: "You are not a member of that team." };
  }

  if (current.organization?.id === organizationId) {
    return { error: null };
  }

  // The database allows this only for a team the user belongs to.
  const { error } = await (await createServerSupabaseClient())
    .from("profiles")
    .update({ organization_id: organizationId })
    .eq("id", current.id);

  if (error) {
    return { error: "Could not switch teams. Try again." };
  }

  revalidatePath("/", "layout");
  return { error: null };
}

export async function removeMember(formData: FormData): Promise<void> {
  const current = await requireOnboardedUser();

  if (!current.isOwner || !current.organization) {
    back("error", "Only the organization owner can remove members.");
  }

  const memberId = field(formData, "member_id");

  if (!isUuid(memberId)) {
    back("error", "That member no longer exists.");
  }

  if (memberId === current.id) {
    back("error", "You cannot remove yourself from your own organization.");
  }

  const member = await memberInOrganization(memberId, current.organization.id);

  if (!member) {
    back("error", "That member is no longer in this organization.");
  }

  const { error } = await removeMemberFromOrganization(memberId, current.organization.id);

  revalidatePath("/", "layout");

  if (error) {
    back("error", error);
  }

  back("notice", `${member.name} was removed from the organization.`);
}
