"use client";

/** Task changes shared by every view, each with feedback and an Undo. */
import { toast } from "@/components/Toaster";
import { createTodoLocal, deleteTodoLocal, patchTodoLocal, undoDeleteLocal } from "@/lib/sync";
import {
  dueInfo,
  parseDetails,
  priorityLabel,
  serializeDetails,
  STATUSES,
  statusOf,
  type StatusKey,
} from "@/lib/taskModel";
import type { TeamTodo } from "@/lib/types";

type Patch = Parameters<typeof patchTodoLocal>[1];

function snapshot(todos: TeamTodo[], patch: Patch): { id: string; previous: Patch }[] {
  return todos.map((todo) => {
    const previous: Record<string, unknown> = {};

    for (const key of Object.keys(patch)) {
      previous[key] = todo[key as keyof TeamTodo] ?? null;
    }

    // Finishing clears the blocker, so undoing has to bring it back.
    if (patch.completed) previous.blocker = todo.blocker;

    return { id: todo.id, previous: previous as Patch };
  });
}

/** Apply one patch to many tasks, then offer to put everything back. */
export async function updateTasks(todos: TeamTodo[], patch: Patch, message: string): Promise<void> {
  const before = snapshot(todos, patch);

  for (const todo of todos) {
    const result = await patchTodoLocal(todo.id, patch);

    if (result.error) {
      toast(result.error);
      return;
    }
  }

  toast(message, () => {
    void (async () => {
      for (const { id, previous } of before) {
        await patchTodoLocal(id, previous);
      }
    })();
  });
}

/**
 * Move a task to a board column. "blocked" needs a reason, so it is not
 * handled here — the caller opens the detail panel instead.
 */
export function moveToStatus(todo: TeamTodo, status: Exclude<StatusKey, "blocked">): void {
  if (statusOf(todo) === status) return;

  const patch: Patch =
    status === "done"
      ? { completed: true }
      : {
          completed: false,
          blocker: null,
          status: status === "progress" ? "in_progress" : "todo",
        };

  const label = STATUSES.find((item) => item.key === status)!.label;

  void updateTasks([todo], patch, `Moved to ${label}`);
}

export function setDueDate(todo: TeamTodo, due: string | null): void {
  if ((todo.due_date ?? null) === due) return;

  void updateTasks(
    [todo],
    { due_date: due },
    due ? `Due ${dueInfo(due, false)?.label ?? due}` : "Due date removed",
  );
}

export function setPriority(todo: TeamTodo, priority: number | null): void {
  void updateTasks(
    [todo],
    { priority },
    priority ? `Priority set to ${priorityLabel(priority)}` : "Priority cleared",
  );
}

export async function deleteTasks(todos: TeamTodo[]): Promise<void> {
  for (const todo of todos) {
    await deleteTodoLocal(todo.id);
  }

  toast(todos.length === 1 ? "Task deleted" : `${todos.length} tasks deleted`, () => {
    for (const todo of todos) {
      void undoDeleteLocal(todo.id);
    }
  });
}

export async function duplicateTask(todo: TeamTodo): Promise<void> {
  const result = await createTodoLocal({
    title: `${todo.title.slice(0, 192)} (copy)`,
    // Files belong to the original task and are not copied.
    details: serializeDetails({
      ...parseDetails(todo.details),
      attachments: [],
      spawned: undefined,
    }),
    due_date: todo.due_date,
    priority: todo.priority,
    sprint_id: todo.sprint_id,
  });

  toast(result.error ?? "Task duplicated");
}
