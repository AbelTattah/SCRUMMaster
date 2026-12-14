/**
 * Pure task logic shared by the list, board, calendar and detail panel, so
 * every view agrees on what a task's status, priority and due date mean.
 */
import type { TeamTodo } from "@/lib/types";

/* ---------------------------------------------------------------- status */

export type StatusKey = "todo" | "progress" | "blocked" | "done";

export const STATUSES: { key: StatusKey; label: string }[] = [
  { key: "todo", label: "To do" },
  { key: "progress", label: "In progress" },
  { key: "blocked", label: "Blocked" },
  { key: "done", label: "Done" },
];

type StatusFields = Pick<TeamTodo, "completed" | "blocker" | "start_time" | "end_time" | "status">;

/** Underway: an explicit board choice wins, otherwise a schedule implies it. */
export function isActive(row: Pick<TeamTodo, "start_time" | "end_time" | "status">): boolean {
  return row.status ? row.status === "in_progress" : Boolean(row.start_time || row.end_time);
}

export function statusOf(row: StatusFields): StatusKey {
  if (row.completed) return "done";
  if (row.blocker) return "blocked";
  return isActive(row) ? "progress" : "todo";
}

/* -------------------------------------------------------------- priority */

export type Priority = 1 | 2 | 3 | 4;

export const PRIORITIES: { value: Priority; label: string }[] = [
  { value: 1, label: "Urgent" },
  { value: 2, label: "High" },
  { value: 3, label: "Medium" },
  { value: 4, label: "Low" },
];

export function priorityLabel(value: number | null | undefined): string | null {
  return PRIORITIES.find((item) => item.value === value)?.label ?? null;
}

export function asPriority(value: unknown): Priority | null {
  return value === 1 || value === 2 || value === 3 || value === 4 ? value : null;
}

/* ----------------------------------------------------------------- dates */

/** A Date as a local-calendar "YYYY-MM-DD" (never UTC-shifted). */
export function dateKey(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");

  return `${date.getFullYear()}-${month}-${day}`;
}

export function isDateKey(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;

  return dateKey(new Date(`${value}T00:00:00`)) === value;
}

export function addDays(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

export type DueTone = "overdue" | "today" | "soon" | "later" | "done";

export function dueInfo(
  due: string | null | undefined,
  completed: boolean,
  now: Date = new Date(),
): { label: string; tone: DueTone } | null {
  if (!isDateKey(due)) return null;

  const today = dateKey(now);
  const date = new Date(`${due}T00:00:00`);
  const short = date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  });

  if (completed) return { label: short, tone: "done" };
  if (due < today) return { label: `Overdue · ${short}`, tone: "overdue" };
  if (due === today) return { label: "Today", tone: "today" };
  if (due === dateKey(addDays(now, 1))) return { label: "Tomorrow", tone: "soon" };

  return { label: short, tone: "later" };
}

/** Six full weeks (Monday first) covering the month of `anchor`. */
export function monthGrid(anchor: Date): Date[] {
  const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
  const start = addDays(first, -((first.getDay() + 6) % 7));

  return Array.from({ length: 42 }, (_, index) => addDays(start, index));
}

/* --------------------------------------------------------------- details */

export interface ChecklistItem {
  id: string;
  text: string;
  done: boolean;
}

export interface Attachment {
  id: string;
  name: string;
  type: string;
  size: number;
}

export const MAX_ATTACHMENTS = 10;
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;

export function formatBytes(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${Math.round(size / 1024)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

export interface TaskDetails {
  description: string;
  checklist: ChecklistItem[];
  labels: string[];
  attachments: Attachment[];
  /** How often the task comes back once it is done. */
  repeat?: Repeat;
  /** Day of the month a monthly or yearly series aims for (short months clamp). */
  repeatDay?: number;
  /** The next task in the series, once this one has been completed. */
  spawned?: string;
}

export type Repeat = "daily" | "weekdays" | "weekly" | "fortnightly" | "monthly" | "yearly";

export const REPEATS: { value: Repeat; label: string }[] = [
  { value: "daily", label: "Daily" },
  { value: "weekdays", label: "Every weekday" },
  { value: "weekly", label: "Weekly" },
  { value: "fortnightly", label: "Every 2 weeks" },
  { value: "monthly", label: "Monthly" },
  { value: "yearly", label: "Yearly" },
];

export function repeatLabel(value: Repeat | undefined): string | null {
  return REPEATS.find((item) => item.value === value)?.label ?? null;
}

/**
 * When the next task of a series is due: the first date on the schedule that
 * is after both the finished task's due date and today, so finishing late
 * does not leave a queue of overdue copies.
 */
export function nextDueDate(
  due: string | null | undefined,
  repeat: Repeat,
  today: string,
  day?: number,
): string {
  const start = new Date(`${isDateKey(due) ? due : today}T00:00:00`);
  const after = isDateKey(due) && due > today ? due : today;
  const anchor = day ?? start.getDate();
  let date = start;

  for (let step = 1; ; step += 1) {
    if (repeat === "monthly" || repeat === "yearly") {
      const months = repeat === "monthly" ? step : step * 12;
      const length = new Date(start.getFullYear(), start.getMonth() + months + 1, 0).getDate();
      date = new Date(start.getFullYear(), start.getMonth() + months, Math.min(anchor, length));
    } else {
      date = addDays(date, repeat === "weekly" ? 7 : repeat === "fortnightly" ? 14 : 1);
      if (repeat === "weekdays" && (date.getDay() === 0 || date.getDay() === 6)) continue;
    }

    if (dateKey(date) > after) return dateKey(date);
  }
}

export const MAX_DESCRIPTION = 4000;
export const MAX_CHECKLIST = 50;
export const MAX_ITEM = 200;
export const MAX_LABELS = 10;
export const MAX_LABEL = 24;

export function emptyDetails(): TaskDetails {
  return { description: "", checklist: [], labels: [], attachments: [] };
}

export function normalizeLabels(labels: unknown[]): string[] {
  const seen = new Set<string>();

  for (const raw of labels) {
    if (typeof raw !== "string") continue;
    const label = raw.trim().replace(/^#/, "").slice(0, MAX_LABEL).toLowerCase();
    if (label) seen.add(label);
  }

  return [...seen].slice(0, MAX_LABELS);
}

/** Tolerant reader: bad or missing data becomes an empty details object. */
export function parseDetails(value: string | null | undefined): TaskDetails {
  if (!value) return emptyDetails();

  try {
    const data = JSON.parse(value) as Partial<TaskDetails>;
    const checklist = Array.isArray(data.checklist) ? data.checklist : [];

    const repeat = REPEATS.find((item) => item.value === data.repeat)?.value;
    const day = data.repeatDay;

    return {
      ...(repeat ? { repeat } : {}),
      ...(repeat && typeof day === "number" && day >= 1 && day <= 31 ? { repeatDay: day } : {}),
      ...(typeof data.spawned === "string" ? { spawned: data.spawned } : {}),
      description:
        typeof data.description === "string" ? data.description.slice(0, MAX_DESCRIPTION) : "",
      checklist: checklist
        .filter((item) => item && typeof item.text === "string" && typeof item.id === "string")
        .slice(0, MAX_CHECKLIST)
        .map((item) => ({ id: item.id, text: item.text.slice(0, MAX_ITEM), done: item.done === true })),
      labels: normalizeLabels(Array.isArray(data.labels) ? data.labels : []),
      attachments: (Array.isArray(data.attachments) ? data.attachments : [])
        .filter((item) => item && typeof item.id === "string" && typeof item.name === "string")
        .slice(0, MAX_ATTACHMENTS)
        .map((item) => ({
          id: item.id,
          name: item.name.slice(0, 200),
          type: typeof item.type === "string" ? item.type : "",
          size: Number(item.size) || 0,
        })),
    };
  } catch {
    return emptyDetails();
  }
}

/** null when there is nothing worth storing. */
export function serializeDetails(details: TaskDetails): string | null {
  const { description, checklist, labels, attachments } = details;

  if (
    !description.trim() &&
    !checklist.length &&
    !labels.length &&
    !attachments.length &&
    !details.repeat &&
    !details.spawned
  ) {
    return null;
  }

  return JSON.stringify(details);
}

/* ------------------------------------------------------------- quick add */

export interface QuickAdd {
  title: string;
  priority: Priority | null;
  due_date: string | null;
  labels: string[];
}

const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

function quickDate(word: string, now: Date): string | null {
  if (word === "today") return dateKey(now);
  if (word === "tomorrow") return dateKey(addDays(now, 1));
  if (word === "nextweek") return dateKey(addDays(now, 7));

  const weekday = WEEKDAYS.indexOf(word.slice(0, 3));

  if (weekday >= 0 && /^(sun|mon|tue|wed|thu|fri|sat)([a-z]*day)?$/.test(word)) {
    // The next such day — never today.
    return dateKey(addDays(now, ((weekday - now.getDay() + 6) % 7) + 1));
  }

  return isDateKey(word) ? word : null;
}

/**
 * "Fix login !high ^fri #bug" → title, priority, due date and labels. Only
 * explicitly marked words are taken, so ordinary titles are never rewritten.
 */
export function parseQuickAdd(input: string, now: Date = new Date()): QuickAdd {
  let priority: Priority | null = null;
  let due: string | null = null;
  const labels: string[] = [];
  const words: string[] = [];

  for (const word of input.trim().split(/\s+/)) {
    const lower = word.toLowerCase();

    if (lower.startsWith("!")) {
      const match = PRIORITIES.find((item) => item.label.toLowerCase() === lower.slice(1));
      if (match) {
        priority = match.value;
        continue;
      }
    }

    if (lower.startsWith("^")) {
      const date = quickDate(lower.slice(1), now);
      if (date) {
        due = date;
        continue;
      }
    }

    // A label starts with a letter, so "#123" stays in the title.
    if (/^#[a-z][\w-]*$/i.test(word)) {
      labels.push(word);
      continue;
    }

    words.push(word);
  }

  return { title: words.join(" "), priority, due_date: due, labels: normalizeLabels(labels) };
}

/* ------------------------------------------------------- filter and sort */

export type SortKey = "created" | "due" | "priority" | "title";

export interface Controls {
  priority: Priority | null;
  /** A member id, or "" for anyone. */
  assignee: string;
  label: string;
  sort: SortKey;
}

export const DEFAULT_CONTROLS: Controls = { priority: null, assignee: "", label: "", sort: "created" };

export function applyControls(rows: TeamTodo[], controls: Controls): TeamTodo[] {
  const out = rows.filter((row) => {
    if (controls.priority && row.priority !== controls.priority) return false;
    if (controls.assignee && (row.assignee_id ?? row.user_id) !== controls.assignee) return false;
    if (controls.label && !parseDetails(row.details).labels.includes(controls.label)) return false;
    return true;
  });

  const byCreated = (a: TeamTodo, b: TeamTodo) => a.created_at.localeCompare(b.created_at);

  return out.sort((a, b) => {
    if (controls.sort === "due") {
      // Undated work goes last.
      return (a.due_date ?? "9999").localeCompare(b.due_date ?? "9999") || byCreated(a, b);
    }
    if (controls.sort === "priority") {
      return (a.priority ?? 5) - (b.priority ?? 5) || byCreated(a, b);
    }
    if (controls.sort === "title") {
      return a.title.localeCompare(b.title);
    }
    return byCreated(a, b);
  });
}

/* ------------------------------------------------------------------- csv */

function csvCell(value: unknown): string {
  let text = value == null ? "" : String(value);

  // Spreadsheets execute cells that look like formulas.
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;

  return `"${text.replace(/"/g, '""')}"`;
}

export function toCsv(rows: TeamTodo[]): string {
  const header = [
    "Title", "Status", "Priority", "Due date", "Start", "End",
    "Assignee", "Labels", "Story points", "Blocker", "Description", "Created",
  ];

  const lines = rows.map((row) => {
    const details = parseDetails(row.details);

    return [
      row.title,
      STATUSES.find((item) => item.key === statusOf(row))?.label,
      priorityLabel(row.priority),
      row.due_date,
      row.start_time?.slice(0, 5),
      row.end_time?.slice(0, 5),
      row.assignee_name,
      details.labels.join(", "),
      row.story_points,
      row.blocker,
      details.description,
      row.created_at,
    ];
  });

  return [header, ...lines].map((line) => line.map(csvCell).join(",")).join("\r\n");
}
