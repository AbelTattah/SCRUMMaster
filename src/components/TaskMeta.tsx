"use client";

import { dueInfo, parseDetails, priorityLabel, repeatLabel } from "@/lib/taskModel";
import type { TeamTodo } from "@/lib/types";

type MetaTodo = Pick<TeamTodo, "priority" | "details" | "due_date" | "completed">;

/** Priority is always spelled out, so it never depends on colour alone. */
export function PriorityFlag({ value }: { value: number | null | undefined }) {
  const label = priorityLabel(value);

  return label ? (
    <span className={`flag flag--${value}`} title={`${label} priority`}>
      <span aria-hidden="true">⚑</span> {label}
    </span>
  ) : null;
}

export function DueChip({ todo, className = "" }: { todo: MetaTodo; className?: string }) {
  const due = dueInfo(todo.due_date, todo.completed);

  return due ? <span className={`due due--${due.tone} ${className}`}>{due.label}</span> : null;
}

/** Checklist progress, description marker and labels. */
export function TaskMeta({ todo, maxLabels = 2 }: { todo: MetaTodo; maxLabels?: number }) {
  const details = parseDetails(todo.details);
  const done = details.checklist.filter((item) => item.done).length;
  const hidden = details.labels.length - maxLabels;

  return (
    <>
      <PriorityFlag value={todo.priority} />

      {details.repeat ? (
        <span
          className="meta-count"
          title={`Repeats: ${repeatLabel(details.repeat)}`}
          aria-label={`Repeats: ${repeatLabel(details.repeat)}`}
        >
          ↻
        </span>
      ) : null}

      {details.checklist.length ? (
        <span className="meta-count" title="Checklist progress">
          ☑ {done}/{details.checklist.length}
        </span>
      ) : null}

      {details.description ? (
        <span className="meta-count" title="Has a description" aria-label="Has a description">
          ≡
        </span>
      ) : null}

      {details.attachments.length ? (
        <span className="meta-count" title="Attachments">
          📎 {details.attachments.length}
        </span>
      ) : null}

      {details.labels.slice(0, maxLabels).map((label) => (
        <span className="label-chip" key={label}>
          {label}
        </span>
      ))}
      {hidden > 0 ? <span className="label-chip">+{hidden}</span> : null}
    </>
  );
}
