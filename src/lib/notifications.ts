import type { NotificationItem, NotificationKind, Profile, Todo } from "@/lib/types";
import { renderEmail, senderLine, type EmailSummaryRow, type EmailTone } from "@/lib/emailLayout";
import { siteUrl } from "@/lib/env";
import { dateKey, formatDayShort, formatMinutes, formatTime, normalizeTime, nowMinutes } from "@/lib/time";

/** Lead-time choices offered on the settings page (minutes). */
export const NOTIFICATION_LEAD_OPTIONS = [5, 10, 15, 30, 60, 120] as const;

export const NOTIFICATION_DEFAULT_LEAD = 30;

export function notificationLeadMinutes(profile: Pick<Profile, "notify_lead_minutes"> | null): number {
  const value = Number(profile?.notify_lead_minutes ?? NOTIFICATION_DEFAULT_LEAD);

  return (NOTIFICATION_LEAD_OPTIONS as readonly number[]).includes(value)
    ? value
    : NOTIFICATION_DEFAULT_LEAD;
}

export interface BuildOptions {
  /** Minutes since midnight in the app timezone. */
  now?: number;
  /** "YYYY-MM-DD" in the app timezone. */
  today?: string;
}

/**
 * Turn the user's open todos into the notification list.
 *
 * Each todo produces at most one item — the most urgent state wins:
 *   blocker   a blocker was recorded on the task (needs help)
 *   overdue   still open after its due date, or its end time today
 *   reminder  starting within the lead window, or under way
 *   upcoming  later today, or due today with no time
 *
 * Times belong to the due date, so a task due on a later day says nothing
 * unless it is blocked. Without a due date, times mean today.
 */
export function buildNotifications(
  todos: Pick<
    Todo,
    "id" | "title" | "completed" | "start_time" | "end_time" | "blocker" | "due_date"
  >[],
  leadMinutes: number,
  options: BuildOptions = {},
): Omit<NotificationItem, "read" | "emailed">[] {
  const now = options.now ?? nowMinutes();
  const lead = Math.max(0, leadMinutes);
  const today = options.today ?? dateKey();
  const items: Omit<NotificationItem, "read" | "emailed">[] = [];

  for (const todo of todos) {
    if (todo.completed) {
      continue;
    }

    const title = todo.title;
    const startTime = normalizeTime(todo.start_time);
    const endTime = normalizeTime(todo.end_time);

    // A blocked task is the loudest thing on the list: it needs a person.
    // The blocker text is ciphertext — it rides along in `blocker` and the
    // client decorator turns it into "Blocked — …" after decrypting.
    if (todo.blocker) {
      items.push({
        key: `todo:${todo.id}:blocker`,
        kind: "blocker",
        todo_id: todo.id,
        title,
        detail: "Blocked",
        blocker: todo.blocker,
        start_time: startTime,
        end_time: endTime,
        sort: -1,
      });
      continue;
    }

    const due = todo.due_date ?? null;

    if (due && due > today) {
      continue;
    }

    // Rescheduling a task must be able to raise it again.
    const keyFor = (kind: NotificationKind) =>
      due ? `todo:${todo.id}:${kind}:${due}` : `todo:${todo.id}:${kind}`;

    if (due && due < today) {
      items.push({
        key: keyFor("overdue"),
        kind: "overdue",
        todo_id: todo.id,
        title,
        detail: `Was due ${formatDayShort(due)}`,
        start_time: startTime,
        end_time: endTime,
        sort: -1,
      });
      continue;
    }

    const start = startTime ? toMinutes(startTime) : null;
    const end = endTime ? toMinutes(endTime) : null;

    if (end !== null && end < now) {
      items.push({
        key: keyFor("overdue"),
        kind: "overdue",
        todo_id: todo.id,
        title,
        detail: `Was due at ${formatTime(endTime!)}`,
        start_time: startTime,
        end_time: endTime,
        sort: end,
      });
      continue;
    }

    if (start === null) {
      if (due) {
        items.push({
          key: keyFor("upcoming"),
          kind: "upcoming",
          todo_id: todo.id,
          title,
          detail: "Due today",
          start_time: startTime,
          end_time: endTime,
          sort: 24 * 60,
        });
      }
      continue;
    }

    if (start <= now + lead) {
      const detail =
        start > now
          ? `Starts in ${formatMinutes(start - now)}`
          : endTime
            ? `Happening now — until ${formatTime(endTime)}`
            : `Started at ${formatTime(startTime!)}`;

      items.push({
        key: keyFor("reminder"),
        kind: "reminder",
        todo_id: todo.id,
        title,
        detail,
        start_time: startTime,
        end_time: endTime,
        sort: start,
      });
      continue;
    }

    items.push({
      key: keyFor("upcoming"),
      kind: "upcoming",
      todo_id: todo.id,
      title,
      detail: `Starts at ${formatTime(startTime!)}`,
      start_time: startTime,
      end_time: endTime,
      sort: start,
    });
  }

  const rank: Record<NotificationKind, number> = {
    overdue: 0,
    blocker: 1,
    reminder: 2,
    upcoming: 3,
    nudge: 4,
  };

  return items.sort((a, b) => rank[a.kind] - rank[b.kind] || a.sort - b.sort);
}

function toMinutes(time: string): number {
  const [hour, minute] = time.split(":").map(Number);

  return hour * 60 + minute;
}

export function notificationKindLabel(kind: NotificationKind): string {
  return kind === "overdue"
    ? "Overdue"
    : kind === "blocker"
      ? "Blocked"
      : kind === "reminder"
        ? "Reminders"
        : kind === "nudge"
          ? "Planning"
          : "Coming up";
}

export function notificationKindHint(kind: NotificationKind): string {
  return kind === "overdue"
    ? "Still open and past their end time."
    : kind === "blocker"
      ? "Tasks waiting on someone or something."
      : kind === "reminder"
        ? "Starting soon or happening right now."
        : kind === "nudge"
          ? "A reminder to plan your day when nothing has been added yet."
          : "Scheduled for later today.";
}

/** "Coming up" is listed on the screen but would be noise as an OS alert. */
export function alertableNotifications(items: NotificationItem[]): NotificationItem[] {
  return items.filter(
    (item) =>
      !item.read &&
      (item.kind === "overdue" ||
        item.kind === "blocker" ||
        item.kind === "reminder" ||
        item.kind === "nudge"),
  );
}

/** Header line for an OS/desktop alert. */
export function alertHeading(kind: NotificationKind): string {
  return kind === "overdue"
    ? "Overdue task"
    : kind === "blocker"
      ? "Blocked task"
      : kind === "reminder"
        ? "Starting soon"
        : kind === "nudge"
          ? "Plan your day"
          : "Scrum Master";
}

/** Where an alert's click should land. */
export function notificationUrl(item: Pick<NotificationItem, "kind" | "todo_id">): string {
  if (item.kind === "nudge") {
    return "/?add=1"; // straight into the inline composer
  }

  if (item.kind === "blocker") {
    return "/notifications";
  }

  return item.todo_id ? `/?edit=${encodeURIComponent(item.todo_id)}` : "/notifications";
}

/** Hours (application timezone) when the planning nudge may fire. */
const NUDGE_FROM_HOUR = 9;
const NUDGE_TO_HOUR = 21; // exclusive
const NUDGE_BUCKET_HOURS = 3;

/**
 * The proactive "you haven't added any todos today" nudge.
 *
 * Returns null outside9:00–21:00 app time; otherwise an item keyed by
 * date + three-hour bucket, so the alert feed re-raises it once per bucket
 * while the condition holds and stops the moment it no longer does. The
 * caller supplies the "nothing added yet" check (it needs the database).
 */
export function todoNudge(now: Date = new Date()): Omit<NotificationItem, "read" | "emailed"> | null {
  const hour = Math.floor(nowMinutes(now) / 60);

  if (hour < NUDGE_FROM_HOUR || hour >= NUDGE_TO_HOUR) {
    return null;
  }

  const bucket = Math.floor(hour / NUDGE_BUCKET_HOURS);

  return {
    key: `nudge:${dateKey(now)}:${bucket}`,
    kind: "nudge",
    todo_id: "",
    title: "No todos yet today",
    detail: "Add your first task for today.",
    start_time: null,
    end_time: null,
    sort: -1,
  };
}

/** The plain-text twin of the footer in emailLayout.ts. */
function footer(unsubscribeUrl?: string): string {
  return `${unsubscribeUrl ? `Unsubscribe: ${unsubscribeUrl}\n` : ""}${senderLine()}\n`;
}

const DIGEST_TONES: Record<string, EmailTone> = {
  overdue: "danger",
  blocker: "warning",
  reminder: "accent",
  upcoming: "neutral",
};

/**
 * The daily digest email.
 *
 * Task content is encrypted end-to-end — the server cannot read titles —
 * so the digest carries counts by kind and a link into the app, never task
 * text. (The in-app feed and OS alerts decrypt and show the real titles.)
 */
export function notificationDigest(
  items: NotificationItem[],
  profile: Pick<Profile, "name">,
  unsubscribeUrl?: string,
): { subject: string; text: string; html: string } {
  const name = profile.name || "there";
  const counts: Record<string, number> = { overdue: 0, blocker: 0, reminder: 0, upcoming: 0 };

  for (const item of items) {
    if (item.kind in counts) {
      counts[item.kind] += 1;
    }
  }

  const actionable = counts.overdue + counts.blocker + counts.reminder;

  const subject =
    actionable === 0
      ? "Scrum Master — your day at a glance"
      : actionable === 1
        ? "Scrum Master — 1 item needs your attention"
        : `Scrum Master — ${actionable} items need your attention`;

  const intro =
    actionable === 0
      ? "Here is your day at a glance:"
      : "Here is what needs your attention today:";

  const url = siteUrl();

  let text = `Hello ${name},\n\n${intro}\n\n`;
  const summary: EmailSummaryRow[] = [];

  for (const kind of ["overdue", "blocker", "reminder", "upcoming"] as NotificationKind[]) {
    const count = counts[kind];

    if (!count) {
      continue;
    }

    const label = notificationKindLabel(kind);
    const hint = notificationKindHint(kind);
    const unit = count === 1 ? "task" : "tasks";

    text += `${label.toUpperCase()} — ${hint}\n  ${count} ${unit}\n\n`;
    summary.push({ count, label, hint, tone: DIGEST_TONES[kind] });
  }

  text += `Open Scrum Master to see them:\n${url}\n\n`;
  text += "Change these emails in Scrum Master → Settings.\n" + footer(unsubscribeUrl);

  const html = renderEmail({
    preheader:
      summary.map((row) => `${row.label}: ${row.count}`).join(" · ") || "Your day at a glance.",
    heading: actionable === 0 ? "Your day at a glance" : "What needs your attention",
    greeting: `Hello ${name},`,
    paragraphs: [intro],
    summary,
    action: { label: "Open Scrum Master", url },
    note: "Task names are end-to-end encrypted, so they only appear inside the app.",
    showSettingsLink: true,
    unsubscribeUrl,
  });

  return { subject, text, html };
}

/** Email for the digest's share of the planning nudge (idle day). */
export function todoNudgeEmail(
  profile: Pick<Profile, "name">,
  unsubscribeUrl?: string,
): {
  subject: string;
  text: string;
  html: string;
} {
  const name = profile.name || "there";
  const url = `${siteUrl()}/?add=1`;
  const subject = "Scrum Master — plan your day";
  const text =
    `Hello ${name},\n\n` +
    `You haven't added any todos yet today. Add your first task and start crossing things off:\n${url}\n\n` +
    "Change these emails in Scrum Master → Settings.\n" +
    footer(unsubscribeUrl);
  const html = renderEmail({
    preheader: "Add your first task and start crossing things off.",
    heading: "Plan your day",
    greeting: `Hello ${name},`,
    paragraphs: ["You haven't added any todos yet today. Add your first task and start crossing things off."],
    action: { label: "Add a todo", url },
    showSettingsLink: true,
    unsubscribeUrl,
  });

  return { subject, text, html };
}
