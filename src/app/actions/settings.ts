"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { requireOnboardedUser } from "@/lib/auth";
import { updateNotificationPreferences } from "@/lib/data/profiles";
import { confirmUrl, emailConfirmed } from "@/lib/emailConsent";
import { sendMail } from "@/lib/mail";
import { confirmEmailEmail, testNotificationEmail } from "@/lib/emails";
import { siteUrl } from "@/lib/env";
import { NOTIFICATION_LEAD_OPTIONS, NOTIFICATION_DEFAULT_LEAD } from "@/lib/notifications";

function back(key: "notice" | "error", message: string): never {
  redirect(`/settings?${key}=${encodeURIComponent(message)}`);
}

export async function saveNotificationSettings(formData: FormData): Promise<void> {
  const current = await requireOnboardedUser();

  const browser = formData.get("notify_browser") === "1";
  const email = formData.get("notify_email") === "1";
  const lead = Number(formData.get("notify_lead_minutes") ?? NOTIFICATION_DEFAULT_LEAD);

  const leadMinutes = (NOTIFICATION_LEAD_OPTIONS as readonly number[]).includes(lead)
    ? lead
    : NOTIFICATION_DEFAULT_LEAD;

  const { error } = await updateNotificationPreferences(current.id, {
    notify_browser: browser,
    notify_email: email,
    notify_lead_minutes: leadMinutes,
  });

  if (error) {
    back("error", error);
  }

  revalidatePath("/", "layout");

  if (email && !emailConfirmed(current.profile)) {
    const result = await sendMail({
      to: current.profile.email,
      ...confirmEmailEmail({
        name: current.profile.name || "there",
        link: confirmUrl(current.id, current.profile.email),
      }),
      userId: current.id,
    });

    if (!result.ok) {
      back("error", `Saved, but the confirmation email could not be sent: ${result.error}`);
    }

    back("notice", "Saved. Click the link we just emailed you to start receiving reminders.");
  }

  back("notice", "Notification settings saved.");
}

export async function sendTestEmail(): Promise<void> {
  const current = await requireOnboardedUser();
  const name = current.profile.name || "there";

  const result = await sendMail({
    to: current.profile.email,
    ...testNotificationEmail({ name, link: siteUrl() }),
    userId: current.id,
  });

  if (!result.ok) {
    back("error", `Test email failed: ${result.error ?? "unknown mail error"}`);
  }

  back(
    "notice",
    `Test email sent to ${current.profile.email} (via the ${result.transport} transport).`,
  );
}
