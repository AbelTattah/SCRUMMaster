"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { requireOnboardedUser } from "@/lib/auth";
import { isMember } from "@/lib/data/memberships";
import { parseEmails } from "@/lib/memberEmails";
import { addMemberToOrganization, removeMemberFromOrganization } from "@/lib/members";
import { sendEmailChangeLink } from "@/lib/emailChange";
import { createAdminClient, hasAdminKey } from "@/lib/supabase/admin";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  findProfileByEmail,
  setOrganization,
  updateProfile,
} from "@/lib/data/profiles";
import { createOrganization } from "@/lib/data/organizations";
import { isUuid } from "@/lib/utils";

const AVATAR_TYPES: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
};
const MAX_AVATAR_BYTES = 3 * 1024 * 1024;

function field(formData: FormData, name: string): string {
  const value = formData.get(name);

  return typeof value === "string" ? value : "";
}

function back(path: string, key: "notice" | "error", message: string): never {
  const separator = path.includes("?") ? "&" : "?";

  redirect(`${path}${separator}${key}=${encodeURIComponent(message)}`);
}

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 190;
}

export async function updateProfileAction(formData: FormData): Promise<void> {
  const current = await requireOnboardedUser();
  const name = field(formData, "name").trim();
  const email = field(formData, "email").trim().toLowerCase();

  if (name === "" || name.length > 60) {
    back("/account", "error", "Please enter your name (max 60 characters).");
  }

  if (!isValidEmail(email)) {
    back("/account", "error", "Please enter a valid email address.");
  }

  const currentEmail = current.email.toLowerCase();
  const emailChanged = email !== currentEmail;

  if (emailChanged) {
    if (!hasAdminKey()) {
      back("/account", "error", "Change your email on the Scrum Master website.");
    }

    const existing = await findProfileByEmail(email);

    if (existing && existing.id !== current.id) {
      back("/account", "error", "That email is already registered to another account.");
    }
  }

  const { error } = await updateProfile(current.id, { name });

  if (error) {
    back("/account", "error", error);
  }

  revalidatePath("/", "layout");

  if (!emailChanged) {
    back("/account", "notice", "Profile updated.");
  }

  // The new address is not stored until its owner opens this link.
  const result = await sendEmailChangeLink({ userId: current.id, from: currentEmail, to: email });

  if (!result.ok) {
    back("/account", "error", `The confirmation email could not be sent: ${result.error}`);
  }

  back(
    "/account",
    "notice",
    `Check your inbox: we sent a confirmation link to ${email}. Your email stays ${currentEmail} until you confirm it.`,
  );
}

export async function updateAvatar(formData: FormData): Promise<void> {
  const current = await requireOnboardedUser();
  const file = formData.get("avatar");

  if (!(file instanceof File) || file.size === 0) {
    back("/account", "error", "No file received.");
  }

  const extension = AVATAR_TYPES[file.type];

  if (!extension) {
    back("/account", "error", "Choose a JPEG, PNG, WebP or GIF image.");
  }

  if (file.size > MAX_AVATAR_BYTES) {
    back("/account", "error", "That image is larger than 3 MB.");
  }

  const admin = createAdminClient();
  const path = `${current.id}/${Date.now()}.${extension}`;
  const bytes = new Uint8Array(await file.arrayBuffer());

  const { error: uploadError } = await admin.storage.from("avatars").upload(path, bytes, {
    contentType: file.type,
    upsert: true,
  });

  if (uploadError) {
    back("/account", "error", `Could not upload that image: ${uploadError.message}`);
  }

  const { data } = admin.storage.from("avatars").getPublicUrl(path);

  const { error } = await updateProfile(current.id, { avatar_url: data.publicUrl });

  if (error) {
    back("/account", "error", error);
  }

  // Best-effort cleanup of the previous upload (the default avatar is not ours).
  const previous = current.profile.avatar_url;
  const marker = "/storage/v1/object/public/avatars/";

  if (previous?.includes(marker)) {
    const oldPath = previous.slice(previous.indexOf(marker) + marker.length);

    if (oldPath && oldPath !== path) {
      await admin.storage
        .from("avatars")
        .remove([decodeURIComponent(oldPath)])
        .catch(() => undefined);
    }
  }

  revalidatePath("/", "layout");
  back("/account", "notice", "Profile picture updated.");
}

export async function createOrganizationAction(formData: FormData): Promise<void> {
  const current = await requireOnboardedUser();
  const name = field(formData, "org_name").trim();

  if (name.length < 2 || name.length > 80) {
    back("/account", "error", "Please enter an organization name (2–80 characters).");
  }

  const { organization, error } = await createOrganization(name, current.id);

  if (!organization) {
    back("/account", "error", error ?? "Could not create that organization.");
  }

  const { error: profileError } = await setOrganization(current.id, organization.id);

  if (profileError) {
    back("/account", "error", profileError);
  }

  revalidatePath("/", "layout");
  back(
    "/account?tab=organization",
    "notice",
    "Organization created. You are now working in it; switch teams from the sidebar.",
  );
}

export async function associateMember(formData: FormData): Promise<void> {
  const current = await requireOnboardedUser();

  if (!current.organization || !current.isOwner) {
    back("/account?tab=organization", "error", "Only the organization account can manage members.");
  }

  const { emails, invalid } = parseEmails(field(formData, "email"));

  if (invalid.length > 0) {
    back("/account?tab=organization", "error", `Invalid email address: ${invalid[0]}.`);
  }

  if (emails.length === 0) {
    back("/account?tab=organization", "error", "Enter at least one email address.");
  }

  const added: string[] = [];
  const skipped: string[] = [];
  const failed: string[] = [];

  for (const email of emails) {
    if (email === current.email.toLowerCase()) {
      skipped.push(`${email} (your own account)`);
      continue;
    }

    const member = await findProfileByEmail(email);

    if (!member) {
      failed.push(`${email}: no account uses that email yet — ask them to sign up first`);
      continue;
    }

    if (member.id === current.id) {
      skipped.push(`${member.name} (your own account)`);
      continue;
    }

    // People can be on several teams, so being in another one is fine.
    const result = await addMemberToOrganization(
      current.organization,
      current.profile.name,
      member.email,
    );

    if (result.status === "duplicate") {
      skipped.push(`${member.name} (already in your organization)`);
      continue;
    }

    if (result.status === "error") {
      failed.push(`${member.name}: ${result.message}`);
      continue;
    }

    added.push(member.name);
  }

  revalidatePath("/", "layout");

  const parts: string[] = [];
  if (added.length > 0) {
    parts.push(`Added ${added.length}: ${added.join(", ")}`);
  }
  if (skipped.length > 0) {
    parts.push(`Skipped: ${skipped.join(", ")}`);
  }
  if (failed.length > 0) {
    parts.push(`Failed: ${failed.join("; ")}`);
  }

  back(
    "/account?tab=organization",
    failed.length > 0 ? "error" : "notice",
    parts.join(". "),
  );
}

export async function removeMember(formData: FormData): Promise<void> {
  const current = await requireOnboardedUser();

  if (!current.organization || !current.isOwner) {
    back("/account?tab=organization", "error", "Only the organization account can manage members.");
  }

  const memberId = field(formData, "user_id");

  if (!isUuid(memberId)) {
    back("/account?tab=organization", "error", "That account is not a member of your organization.");
  }

  if (memberId === current.id) {
    back("/account?tab=organization", "error", "You cannot remove your own account.");
  }

  const { data: profile } = await (await createServerSupabaseClient())
    .from("profiles")
    .select("id,name")
    .eq("id", memberId)
    .maybeSingle<{ id: string; name: string }>();

  if (!profile || !(await isMember(current.organization.id, profile.id))) {
    back("/account?tab=organization", "error", "That account is not a member of your organization.");
  }

  const { error } = await removeMemberFromOrganization(profile.id, current.organization.id);

  if (error) {
    back("/account?tab=organization", "error", error);
  }

  revalidatePath("/", "layout");
  back(
    "/account?tab=organization",
    "notice",
    `${profile.name} was removed from ${current.organization.name}.`,
  );
}

export async function leaveOrganization(): Promise<void> {
  const current = await requireOnboardedUser();

  if (!current.organization) {
    back("/account?tab=organization", "error", "You are not part of an organization.");
  }

  if (current.isOwner) {
    back(
      "/account?tab=organization",
      "error",
      "The organization account cannot leave its own organization.",
    );
  }

  // Their active team moves to another of theirs, if any.
  const { error } = await removeMemberFromOrganization(current.id, current.organization.id);

  if (error) {
    back("/account?tab=organization", "error", error);
  }

  revalidatePath("/", "layout");
  back("/account?tab=organization", "notice", `You left ${current.organization.name}.`);
}

/**
 * Definition of Done: the shared checklist the team agrees on. One line per
 * item, so it stays readable in the editor and in the exported reports.
 */
export async function updateDefinitionOfDone(formData: FormData): Promise<void> {
  const current = await requireOnboardedUser();

  if (!current.organization || !current.isOwner) {
    back("/account?tab=organization", "error", "Only the organization account can change the Definition of Done.");
  }

  const raw = field(formData, "definition_of_done");
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 30);

  const { error } = await createAdminClient()
    .from("organizations")
    .update({ definition_of_done: lines.join("\n") })
    .eq("id", current.organization.id);

  if (error) {
    back("/account?tab=organization", "error", error.message ?? "Could not save the checklist.");
  }

  revalidatePath("/", "layout");
  back("/account?tab=organization", "notice", "Definition of Done updated.");
}

/** Assign a Scrum accountability to a member. */
export async function updateScrumRole(formData: FormData): Promise<void> {
  const current = await requireOnboardedUser();

  if (!current.organization || !current.isOwner) {
    back("/account?tab=organization", "error", "Only the organization account can assign roles.");
  }

  const memberId = field(formData, "user_id");
  const role = field(formData, "scrum_role");

  if (!isUuid(memberId)) {
    back("/account?tab=organization", "error", "That account is not a member of your organization.");
  }

  const value =
    role === "product_owner" || role === "scrum_master" || role === "developer"
      ? role
      : null;

  const { error } = await createAdminClient()
    .from("organization_members")
    .update({ scrum_role: value })
    .eq("user_id", memberId)
    .eq("organization_id", current.organization.id);

  if (error) {
    back("/account?tab=organization", "error", error.message ?? "Could not update the role.");
  }

  revalidatePath("/", "layout");
  back("/account?tab=organization", "notice", "Role updated.");
}
