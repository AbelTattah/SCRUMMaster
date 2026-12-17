import { notificationRecipients, findProfileByEmail } from "@/lib/data/profiles";
import {
  markNotificationsEmailed,
  notificationsForUser,
  wasEmailed,
} from "@/lib/data/notifications";
import { countTodosCreatedSince } from "@/lib/data/todos";
import { subscriptionCount } from "@/lib/data/push";
import {
  alertHeading,
  notificationDigest,
  notificationKindHint,
  notificationUrl,
  todoNudge,
  todoNudgeEmail,
} from "@/lib/notifications";
import { pushConfigured, pushPendingAlerts, type PushPayload } from "@/lib/push";
import { emailEligible, unsubscribeUrl } from "@/lib/emailConsent";
import { mailTransport, sendMail } from "@/lib/mail";
import { createAdminClient } from "@/lib/supabase/admin";
import { dateKey, startOfToday } from "@/lib/time";
import type { NotificationItem, Profile } from "@/lib/types";

export interface DigestOptions {
  /** Only consider this account (profile id or email). */
  user?: string;
  /** Show what would be sent without sending or marking anything. */
  dryRun?: boolean;
}

export interface DigestResult {
  sent: number;
  skipped: number;
  failed: number;
  transport: string;
  lines: string[];
}

const NUDGE_ACTIVE_MS = 14 * 24 * 60 * 60 * 1000;

/** Kinds worth an email or a push — "coming up" stays in-app only. */
const ALERT_KINDS = new Set<NotificationItem["kind"]>([
  "overdue",
  "blocker",
  "reminder",
]);

/**
 * Send the notification digest.
 *
 * Every actionable item goes out over each channel the user has: the email
 * digest (when enabled) and a Web Push message to every subscribed device
 * (which is what reaches people with the app closed). An item is marked as
 * alerted once it reached someone — failed channels are retried on the next
 * run instead of being swallowed.
 */
export async function runDigest(options: DigestOptions = {}): Promise<DigestResult> {
  const transport = mailTransport();
  // No one is signed in here. Every query below is limited to one account.
  const db = createAdminClient();

  let recipients = await notificationRecipients();

  if (options.user) {
    if (options.user.includes("@")) {
      const profile = await findProfileByEmail(options.user);

      recipients = profile ? [profile] : [];
    } else {
      recipients = recipients.filter((profile) => profile.id === options.user);
    }
  }

  if (recipients.length === 0) {
    return {
      sent: 0,
      skipped: 0,
      failed: 0,
      transport,
      lines: ["No accounts to notify."],
    };
  }

  let sent = 0;
  let skipped = 0;
  let failed = 0;
  const lines: string[] = [];

  for (const user of recipients) {
    const label = `${user.name} <${user.email}>`;

    const items = await notificationsForUser(user, db);
    const pending = items.filter((item) => !item.emailed && ALERT_KINDS.has(item.kind));

    if (pending.length === 0) {
      // Nothing actionable — but if the day is still empty, the digest itself
      // becomes the reminder to plan it (periodic nudge, see todoNudge).
      const nudge = todoNudge();
      // The in-app nudge repeats every few hours; email and push go once a day.
      const nudgeKey = `nudge:${dateKey()}`;

      if (
        nudge &&
        !(await wasEmailed(user.id, nudgeKey, db)) &&
        (await countTodosCreatedSince(user.id, startOfToday(), db)) === 0
      ) {
        // Nudging someone who has stopped using the app only earns spam reports.
        const active =
          (await countTodosCreatedSince(user.id, new Date(Date.now() - NUDGE_ACTIVE_MS), db)) > 0;
        const emailNudge = active && emailEligible(user);
        const unsubscribe = unsubscribeUrl(user.id);
        const digest = todoNudgeEmail(user, unsubscribe);
        const payload: PushPayload = {
          title: "Plan your day",
          body: `${nudge.title} — ${nudge.detail}`,
          url: "/?add=1",
          tag: nudge.key,
        };

        if (options.dryRun) {
          let mentioned = false;

          if (emailNudge) {
            lines.push(`  would nudge  ${label} — ${digest.subject}`);
            mentioned = true;
          }

          if (pushConfigured() && user.notify_browser) {
            const devices = await subscriptionCount(user.id);

            if (devices > 0) {
              lines.push(`  would push   ${label} — ${devices} device(s): ${payload.title}`);
              mentioned = true;
            }
          }

          if (mentioned) {
            sent += 1;
          } else {
            lines.push(`  skip  ${label} — no delivery channel for the nudge`);
            skipped += 1;
          }

          continue;
        }

        const failures: string[] = [];
        let delivered = false;

        if (emailNudge) {
          const result = await sendMail({
            to: user.email,
            subject: digest.subject,
            text: digest.text,
            html: digest.html,
            userId: user.id,
            unsubscribeUrl: unsubscribe,
          });

          if (result.ok) {
            lines.push(`  nudge  ${label} — ${digest.subject}`);
            delivered = true;
          } else {
            failures.push(`email: ${result.error ?? "unknown mail error"}`);
          }
        }

        if (pushConfigured() && user.notify_browser) {
          const outcome = await pushPendingAlerts(user, payload);

          if (outcome === "sent") {
            lines.push(`  push   ${label} — ${payload.title}`);
            delivered = true;
          } else if (outcome === "failed") {
            failures.push("push: send failed");
          }
          // "none" — no subscribed devices; not a failure.
        }

        if (delivered) {
          await markNotificationsEmailed(user.id, [nudgeKey], db);
          sent += 1;
          continue;
        }

        if (failures.length > 0) {
          lines.push(`  FAIL  ${label} — ${failures.join("; ")}`);
          failed += 1;
          continue;
        }

        lines.push(`  skip  ${label} — no delivery channel for the nudge`);
        skipped += 1;
        continue;
      }

      lines.push(`  skip  ${label} — nothing new needs attention`);
      skipped += 1;
      continue;
    }

    const unsubscribe = unsubscribeUrl(user.id);
    const digest = notificationDigest(items, user, unsubscribe);
    const payload = buildPushPayload(pending);

    if (options.dryRun) {
      let mentioned = false;

      if (emailEligible(user)) {
        lines.push(`  would send  ${label} — ${digest.subject}`);

        // Counts only — task titles are encrypted and unreadable server-side.
        const kinds = new Map<string, number>();

        for (const item of pending) {
          kinds.set(item.kind, (kinds.get(item.kind) ?? 0) + 1);
        }

        for (const [kind, count] of kinds) {
          lines.push(`      • ${count} × ${kind}`);
        }

        mentioned = true;
      }

      if (pushConfigured() && user.notify_browser) {
        const devices = await subscriptionCount(user.id);

        if (devices > 0) {
          lines.push(`  would push  ${label} — ${devices} device(s): ${payload.title}`);
          mentioned = true;
        }
      }

      if (mentioned) {
        sent += 1;
      } else {
        lines.push(`  skip  ${label} — no delivery channel (email off, no push devices)`);
        skipped += 1;
      }

      continue;
    }

    const failures: string[] = [];
    let delivered = false;

    if (emailEligible(user)) {
      const result = await sendMail({
        to: user.email,
        subject: digest.subject,
        text: digest.text,
        html: digest.html,
        userId: user.id,
        unsubscribeUrl: unsubscribe,
      });

      if (result.ok) {
        lines.push(`  sent  ${label} — ${digest.subject}`);
        delivered = true;
      } else {
        failures.push(`email: ${result.error ?? "unknown mail error"}`);
      }
    }

    if (pushConfigured() && user.notify_browser) {
      const outcome = await pushPendingAlerts(user, payload);

      if (outcome === "sent") {
        lines.push(`  push   ${label} — ${payload.title}`);
        delivered = true;
      } else if (outcome === "failed") {
        failures.push("push: send failed");
      }
      // "none" — this user has no subscribed devices; not a failure.
    }

    if (delivered) {
      await markNotificationsEmailed(
        user.id,
        pending.map((item) => item.key),
        db,
      );

      if (failures.length > 0) {
        lines.push(`  note  ${label} — delivered, but ${failures.join("; ")}`);
      }

      sent += 1;
      continue;
    }

    if (failures.length > 0) {
      // Leave the items pending so the next run retries them.
      lines.push(`  FAIL  ${label} — ${failures.join("; ")}`);
      failed += 1;
      continue;
    }

    // Nothing is configured to deliver on: mark anyway so the counters stay
    // honest — the in-app feed remains the channel of record.
    await markNotificationsEmailed(
      user.id,
      pending.map((item) => item.key),
      db,
    );
    lines.push(`  skip  ${label} — no delivery channel (email off, no push devices)`);
    skipped += 1;
  }

  return { sent, skipped, failed, transport, lines };
}

/**
 * One push message per digest run — counts only: the payload crosses the
 * server, which cannot read encrypted task titles.
 */
function buildPushPayload(pending: NotificationItem[]): PushPayload {
  const first = pending[0];

  if (pending.length === 1) {
    return {
      title: alertHeading(first.kind),
      body: `${notificationKindHint(first.kind)} Open Scrum Master to review.`,
      url: notificationUrl(first),
      tag: first.key,
    };
  }

  return {
    title: `${pending.length} items need your attention`,
    body: "Open Scrum Master to review them.",
    url: "/notifications",
  };
}
