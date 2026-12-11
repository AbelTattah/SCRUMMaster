/**
 * Account, team and billing emails: subject, plain text and branded HTML.
 * The task digest and planning nudge live in notifications.ts.
 */
import { renderEmail } from "@/lib/emailLayout";

export interface EmailBody {
  subject: string;
  text: string;
  html: string;
}

export function passwordResetEmail(options: { name: string; link: string }): EmailBody {
  const { name, link } = options;

  return {
    subject: "Reset your Scrum Master password",
    text:
      `Hello ${name},\n\n` +
      "We received a request to reset your Scrum Master password.\n\n" +
      `Open this link to choose a new password:\n${link}\n\n` +
      "If you did not ask for this, you can ignore the email.\n\nScrum Master",
    html: renderEmail({
      preheader: "Choose a new password for your account.",
      heading: "Reset your password",
      greeting: `Hello ${name},`,
      paragraphs: ["We received a request to reset your Scrum Master password."],
      action: { label: "Choose a new password", url: link },
      showActionUrl: true,
      note: "If you did not ask for this, you can ignore the email.",
    }),
  };
}

export function inviteEmail(options: {
  name: string;
  organizationName: string;
  ownerName: string;
  existingAccount: boolean;
  link: string;
}): EmailBody {
  const { name, organizationName, ownerName, existingAccount, link } = options;
  const headline = existingAccount
    ? `${ownerName} added you to the ${organizationName} organization.`
    : `${ownerName} created your Scrum Master account in the ${organizationName} organization.`;

  return {
    subject: `You've been added to ${organizationName} on Scrum Master`,
    text:
      `Hello ${name},\n\n` +
      `${headline}\n\n` +
      `Open this link to set your password and join the team:\n${link}\n\n` +
      "If you did not expect this, you can ignore this email.\n\nScrum Master",
    html: renderEmail({
      preheader: headline,
      heading: `Join ${organizationName}`,
      greeting: `Hello ${name},`,
      paragraphs: [headline, "Set your password to join the team."],
      action: { label: "Set your password and join", url: link },
      showActionUrl: true,
      note: "If you did not expect this, you can ignore this email.",
    }),
  };
}

export function testNotificationEmail(options: { name: string; link: string }): EmailBody {
  const { name, link } = options;
  const message =
    "Email delivery is working. Reminders, overdue tasks and tasks coming up later today will arrive here when they need your attention.";

  return {
    subject: "Scrum Master test notification",
    text:
      `Hello ${name},\n\n` +
      "This is a test notification from Scrum Master.\n\n" +
      `${message}\n\n` +
      "Scrum Master",
    html: renderEmail({
      preheader: "Email delivery is working.",
      heading: "Your notifications are working",
      greeting: `Hello ${name},`,
      paragraphs: ["This is a test notification from Scrum Master.", message],
      action: { label: "Open Scrum Master", url: link },
      showSettingsLink: true,
    }),
  };
}

export function trialEndingEmail(options: { link: string }): EmailBody {
  const { link } = options;
  const ending = "Your free trial of Scrum Master's team features ends in two days or less.";
  const fallback = "If you do nothing, you move to the Free plan. Nothing is deleted.";

  return {
    subject: "Your Scrum Master trial is ending",
    text: `${ending}\n\nTo keep them, choose a plan: ${link}\n\n${fallback}`,
    html: renderEmail({
      preheader: "Choose a plan to keep your team features.",
      heading: "Your trial is ending",
      paragraphs: [ending, "To keep them, choose a plan."],
      action: { label: "Choose a plan", url: link },
      note: fallback,
    }),
  };
}

/**
 * A support request is delivered to the team, with the sender as reply-to so a
 * normal "Reply" in the inbox reaches them. The body is plain text on purpose:
 * users paste error messages and logs, which must not be interpreted as HTML.
 */
export function supportRequestEmail(options: {
  name: string;
  email: string;
  topic: string;
  subject: string;
  message: string;
  userId: string | null;
}): EmailBody {
  const { name, email, topic, subject, message, userId } = options;

  return {
    subject: `[Support] ${subject}`,
    text:
      `From: ${name} <${email}>\n` +
      `Topic: ${topic}\n` +
      `Signed-in user: ${userId ?? "not signed in"}\n\n` +
      `${message}\n\nScrum Master`,
    html: renderEmail({
      preheader: `New support request: ${subject}`,
      heading: "New support request",
      paragraphs: [
        `From: ${name} (${email})`,
        `Topic: ${topic}`,
        `Signed-in user: ${userId ?? "not signed in"}`,
        `Subject: ${subject}`,
        message,
      ],
      note: "Reply to this email to answer the sender.",
    }),
  };
}
