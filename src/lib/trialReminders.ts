import { billingEnabled } from "@/lib/billing";
import { siteUrl } from "@/lib/env";
import { sendMail } from "@/lib/mail";
import { createAdminClient } from "@/lib/supabase/admin";

const TWO_DAYS = 2 * 86_400_000;

/**
 * Email people whose trial ends within two days, once. Run from the daily job.
 * Invited members are skipped: their organization owner is the one who pays.
 */
export async function sendTrialReminders(now: Date = new Date()): Promise<number> {
  if (!billingEnabled()) {
    return 0;
  }

  const admin = createAdminClient();
  const { data: ending, error } = await admin
    .from("billing")
    .select("user_id")
    .is("paid_until", null)
    .is("trial_reminder_sent_at", null)
    .gt("trial_ends_at", now.toISOString())
    .lte("trial_ends_at", new Date(now.getTime() + TWO_DAYS).toISOString());

  if (error) {
    throw new Error(error.message);
  }

  let sent = 0;

  for (const { user_id } of ending ?? []) {
    const { data: profile } = await admin
      .from("profiles")
      .select("email,organization_id")
      .eq("id", user_id)
      .maybeSingle<{ email: string; organization_id: string | null }>();

    if (!profile) {
      continue;
    }

    if (profile.organization_id) {
      const { data: organization } = await admin
        .from("organizations")
        .select("owner_id")
        .eq("id", profile.organization_id)
        .maybeSingle<{ owner_id: string }>();

      if (organization && organization.owner_id !== user_id) {
        continue;
      }
    }

    const link = `${siteUrl()}/billing`;
    const text =
      "Your free trial of Scrum Master's team features ends in two days or less.\n\n" +
      `To keep them, choose a plan: ${link}\n\n` +
      "If you do nothing, you move to the Free plan. Nothing is deleted.";
    const result = await sendMail({
      to: profile.email,
      subject: "Your Scrum Master trial is ending",
      text,
      html:
        "<p>Your free trial of Scrum Master&#039;s team features ends in two days or less.</p>" +
        `<p><a href="${link}">Choose a plan</a> to keep them.</p>` +
        "<p>If you do nothing, you move to the Free plan. Nothing is deleted.</p>",
      userId: user_id,
    });

    if (result.ok) {
      await admin
        .from("billing")
        .update({ trial_reminder_sent_at: now.toISOString() })
        .eq("user_id", user_id);
      sent += 1;
    }
  }

  return sent;
}
