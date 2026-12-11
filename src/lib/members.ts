import { randomBytes } from "node:crypto";

import { sendMail } from "@/lib/mail";
import { inviteEmail } from "@/lib/emails";
import { siteUrl } from "@/lib/env";
import { memberSlotError } from "@/lib/data/billing";
import { addMembership, removeMembership } from "@/lib/data/memberships";
import { findProfileByEmail, updateProfile } from "@/lib/data/profiles";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Organization } from "@/lib/types";

export type AttachResult =
  | { status: "invited"; name: string }
  | { status: "attached"; name: string; emailSent: boolean }
  | { status: "duplicate"; name: string }
  | { status: "error"; message: string };

/**
 * Add a person to an organization by email.
 *
 * People can belong to several teams, so an existing account simply gains a
 * membership; it becomes their active team only if they had none. Unknown
 * emails get a brand-new account whose recovery link doubles as the "set
 * your password" invite, so the owner never has to invent a password.
 */
export async function addMemberToOrganization(
  organization: Pick<Organization, "id" | "name" | "owner_id">,
  ownerName: string,
  rawEmail: string,
): Promise<AttachResult> {
  const email = rawEmail.trim().toLowerCase();
  const admin = createAdminClient();

  const existing = await findProfileByEmail(email);

  if (existing) {
    const { data: membership } = await admin
      .from("organization_members")
      .select("user_id")
      .eq("organization_id", organization.id)
      .eq("user_id", existing.id)
      .maybeSingle<{ user_id: string }>();

    if (membership) {
      return { status: "duplicate", name: existing.name };
    }
  }

  const blocked = await memberSlotError(organization);

  if (blocked) {
    return { status: "error", message: blocked };
  }

  if (existing) {
    const { error } = await addMembership(organization.id, existing.id);

    if (error) {
      return { status: "error", message: error };
    }

    // Their first team becomes the one they work in; someone already working
    // in another team keeps it open and switches when they choose.
    if (!existing.organization_id || !existing.onboarding_complete) {
      const { error: activeError } = await updateProfile(existing.id, {
        organization_id: existing.organization_id ?? organization.id,
        onboarding_complete: true,
      });

      if (activeError) {
        return { status: "error", message: activeError };
      }
    }

    const emailSent = await sendInviteEmail({
      to: email,
      userId: existing.id,
      name: existing.name,
      organizationName: organization.name,
      ownerName,
      existingAccount: true,
    });

    return { status: "attached", name: existing.name, emailSent };
  }

  const displayName = email.split("@")[0].slice(0, 60) || "New member";
  const tempPassword = randomBytes(18).toString("base64url");

  const { data: created, error } = await admin.auth.admin.createUser({
    email,
    password: tempPassword,
    email_confirm: true,
    user_metadata: { name: displayName },
  });

  if (error || !created.user) {
    return {
      status: "error",
      message: error?.message ?? "Could not create that account.",
    };
  }

  // The auth trigger created the profile; attach it and skip the account-type
  // step — the owner already chose for them.
  const { error: memberError } = await addMembership(organization.id, created.user.id);

  if (memberError) {
    return { status: "error", message: memberError };
  }

  const { error: attachError } = await admin
    .from("profiles")
    .update({
      organization_id: organization.id,
      onboarding_complete: true,
      invited_at: new Date().toISOString(),
    })
    .eq("id", created.user.id);

  if (attachError) {
    return { status: "error", message: attachError.message };
  }

  const emailSent = await sendInviteEmail({
    to: email,
    userId: created.user.id,
    name: displayName,
    organizationName: organization.name,
    ownerName,
    existingAccount: false,
  });

  return emailSent
    ? { status: "invited", name: displayName }
    : { status: "attached", name: displayName, emailSent: false };
}

/**
 * Take a member off one team: their tasks stay theirs, and that team's tasks
 * assigned to them go back to unassigned. Their other teams are untouched.
 */
export async function removeMemberFromOrganization(
  memberId: string,
  organizationId: string,
): Promise<{ error: string | null }> {
  const { error } = await removeMembership(organizationId, memberId);

  if (error) {
    return { error };
  }

  await createAdminClient()
    .from("todos")
    .update({ assignee_id: null })
    .eq("assignee_id", memberId)
    .eq("organization_id", organizationId)
    .neq("user_id", memberId);

  return { error: null };
}

async function sendInviteEmail(options: {
  to: string;
  userId: string;
  name: string;
  organizationName: string;
  ownerName: string;
  existingAccount: boolean;
}): Promise<boolean> {
  const resetLink = await buildRecoveryLink(options.to);

  if (!resetLink) {
    return false;
  }

  const result = await sendMail({
    to: options.to,
    ...inviteEmail({
      name: options.name.split(" ")[0] || "there",
      organizationName: options.organizationName,
      ownerName: options.ownerName,
      existingAccount: options.existingAccount,
      link: resetLink,
    }),
    userId: options.userId,
  });

  return result.ok;
}

/** A recovery link that signs the invitee straight into the password form. */
async function buildRecoveryLink(email: string): Promise<string | null> {
  const { data, error } = await createAdminClient().auth.admin.generateLink({
    type: "recovery",
    email,
    options: { redirectTo: `${siteUrl()}/reset-password` },
  });

  const tokenHash = data?.properties?.hashed_token;

  if (error || !tokenHash) {
    return null;
  }

  return `${siteUrl()}/auth/confirm?token_hash=${encodeURIComponent(tokenHash)}&type=recovery&next=%2Freset-password`;
}
