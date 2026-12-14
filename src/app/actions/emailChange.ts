"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { getCurrentUser } from "@/lib/auth";
import { applyEmailChange } from "@/lib/emailChange";

/**
 * No sign-in is required: the signed token is the proof, and the link is often
 * opened on a device that has no session.
 */
export async function confirmEmailChange(formData: FormData): Promise<void> {
  const value = formData.get("token");
  const token = typeof value === "string" ? value : "";
  const { error } = await applyEmailChange(token);

  if (error) {
    redirect(`/email-change?token=${encodeURIComponent(token)}&error=${encodeURIComponent(error)}`);
  }

  revalidatePath("/", "layout");

  const page = (await getCurrentUser()) ? "/account" : "/login";

  redirect(`${page}?notice=${encodeURIComponent("Your email address was changed.")}`);
}
