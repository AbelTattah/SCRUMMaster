"use server";

/**
 * The offline-first sync endpoint.
 *
 * The client keeps an encrypted local mirror and an outbox; this action is
 * the outbox's drain. Payloads are full row state (ciphertext titles/blockers
 * plus plaintext scheduling metadata), which makes every push idempotent.
 * The server applies the same authorisation rules as the inline editors —
 * it just never reads the content it is storing.
 */
import { revalidatePath } from "next/cache";

import { requireOnboardedUser } from "@/lib/auth";
import { addXp } from "@/lib/data/gamification";
import {
  deleteTodo as deleteTodoRecord,
  findManagedTodo,
  insertTodoWithId,
  listTodosWithNames,
  listTeamTodos,
  updateTodoState,
} from "@/lib/data/todos";
import { isEncrypted } from "@/lib/crypto";
import { XP_TASK_COMPLETE } from "@/lib/gamification";
import { asPriority, isDateKey } from "@/lib/taskModel";
import { sanitizeTime } from "@/lib/time";
import { isMember } from "@/lib/data/memberships";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { isUuid } from "@/lib/utils";
import type { CurrentUser } from "@/lib/types";

export interface PushOp {
  kind: "upsert" | "delete";
  id: string;
  title?: string;
  start_time?: string | null;
  end_time?: string | null;
  assignee_id?: string | null;
  blocker?: string | null;
  completed?: boolean;
  sprint_id?: string | null;
  story_points?: number | null;
  due_date?: string | null;
  priority?: number | null;
  status?: "todo" | "in_progress" | null;
  details?: string | null;
  /** The task's team: its content is encrypted with that team's key. */
  organization_id?: string | null;
}

export interface PushResult {
  id: string;
  ok: boolean;
  error?: string;
}

const MAX_TITLE = 2000;
const MAX_BLOCKER = 2500;
const MAX_DETAILS = 40000;

/** Postgres returns "14:00:00"; the editors send "14:00". Accept both. */
function time(value: string | null | undefined): string | null {
  return sanitizeTime(value?.slice(0, 5) ?? null);
}

/**
 * The newer columns that differ from what is stored. Unchanged (or never set)
 * fields are left out, so syncing keeps working until the migration is applied.
 */
function changedExtras(op: PushOp, stored: Partial<PushOp> | null, canEdit: boolean) {
  const next: Pick<PushOp, "due_date" | "priority" | "status" | "details"> = {};

  if (canEdit && op.due_date !== undefined) {
    next.due_date = isDateKey(op.due_date) ? op.due_date : null;
  }
  if (canEdit && op.priority !== undefined) {
    next.priority = asPriority(op.priority);
  }
  // The assignee works the task: status and checklist are theirs too.
  if (op.status !== undefined) {
    next.status = op.status === "todo" || op.status === "in_progress" ? op.status : null;
  }
  if (op.details !== undefined) {
    next.details = op.details;
  }

  return Object.fromEntries(
    Object.entries(next).filter(
      ([key, value]) => value !== (stored?.[key as keyof typeof next] ?? null),
    ),
  ) as typeof next;
}

/** Same rule as the inline editor: only the owner can hand out assignments. */
async function resolveAssignee(
  current: CurrentUser,
  raw: string | null | undefined,
): Promise<string | null> {
  if (!raw || !isUuid(raw) || raw === current.id) {
    return null;
  }

  if (!current.isOwner || !current.organization) {
    return null;
  }

  try {
    return (await isMember(current.organization.id, raw)) ? raw : null;
  } catch {
    return null;
  }
}

function validateState(op: PushOp): string | null {
  const title = op.title ?? "";

  if (title.length === 0) {
    return "Please enter a todo title.";
  }

  // Plaintext (legacy) keeps the old1..200 contract; ciphertext carries the
  // "enc:v1:" envelope and is bounded by the relaxed column check.
  if (isEncrypted(title) ? title.length > MAX_TITLE : title.length > 200) {
    return "That title is too long.";
  }

  const blocker = op.blocker;

  if (
    blocker != null &&
    (isEncrypted(blocker) ? blocker.length > MAX_BLOCKER : blocker.length > 500)
  ) {
    return "That blocker note is too long.";
  }

  if (op.details != null && op.details.length > MAX_DETAILS) {
    return "That description or checklist is too long.";
  }

  return null;
}

/**
 * The team a task is written for: one the user belongs to, or none. The
 * client says which key it encrypted with; anything else falls back to the
 * active team, which is also what the database stamps.
 */
function teamFor(current: CurrentUser, raw: string | null | undefined): string | null {
  if (raw && (current.organizations ?? []).some((team) => team.id === raw)) {
    return raw;
  }

  return current.organization?.id ?? null;
}

/** Best effort: a missing bucket or file must not block deleting the task. */
async function removeTaskFiles(todoId: string): Promise<void> {
  try {
    const bucket = (await createServerSupabaseClient()).storage.from("attachments");
    const { data } = await bucket.list(todoId);

    if (data?.length) {
      await bucket.remove(data.map((file) => `${todoId}/${file.name}`));
    }
  } catch {
    // leave the files behind
  }
}

async function applyOp(current: CurrentUser, op: PushOp): Promise<PushResult> {
  if (!isUuid(op.id)) {
    return { id: op.id, ok: false, error: "Invalid task id." };
  }

  if (op.kind === "delete") {
    const managed = await findManagedTodo(op.id, current);

    // Already gone (a retried outbox entry) — success.
    if (!managed) {
      return { id: op.id, ok: true };
    }

    if (managed.role === "assignee") {
      return { id: op.id, ok: false, error: "Only the person who created a task can delete it." };
    }

    // Files first: storage access is checked against the task row. Only the
    // creator can delete the row, so only then are the files removed.
    if (managed.role === "creator") {
      await removeTaskFiles(op.id);
    }

    await deleteTodoRecord(op.id);
    return { id: op.id, ok: true };
  }

  const problem = validateState(op);

  if (problem) {
    return { id: op.id, ok: false, error: problem };
  }

  const managed = await findManagedTodo(op.id, current);

  if (managed) {
    const canEdit = managed.role === "creator" || managed.role === "owner";
    const title = canEdit ? op.title! : managed.todo.title;
    const start = canEdit ? time(op.start_time) : managed.todo.start_time;
    const end = canEdit ? time(op.end_time) : managed.todo.end_time;
    const assignee = canEdit
      ? await resolveAssignee(current, op.assignee_id)
      : managed.todo.assignee_id;

    // Completing or blocking is the assignee's call too (parity with the
    // inline editors); finishing a task clears whatever was blocking it.
    const completed = op.completed ?? managed.todo.completed;
    // `null` means "cleared", so only a missing field keeps the stored note.
    const blocker = completed ? null : op.blocker !== undefined ? op.blocker : managed.todo.blocker;
    const justCompleted = !managed.todo.completed && completed;

    // A personal task edited inside a team joins it (it is now encrypted
    // with that team's key); a team task never moves.
    const storedTeam = (managed.todo as { organization_id?: string | null }).organization_id ?? null;
    const adopt = storedTeam === null && op.organization_id ? teamFor(current, op.organization_id) : null;

    const { error } = await updateTodoState(op.id, {
      ...(adopt && managed.role === "creator" ? { organization_id: adopt } : {}),
      title,
      start_time: start,
      end_time: end,
      assignee_id: assignee,
      blocker,
      completed,
      sprint_id: op.sprint_id !== undefined ? op.sprint_id : managed.todo.sprint_id,
      story_points: op.story_points !== undefined ? op.story_points : managed.todo.story_points,
      ...changedExtras(op, managed.todo, canEdit),
    });

    if (error) {
      return { id: op.id, ok: false, error };
    }

    if (justCompleted) {
      // The work belongs to the assignee when there is one.
      await addXp(managed.todo.assignee_id ?? managed.todo.user_id, XP_TASK_COMPLETE);
    }

    return { id: op.id, ok: true };
  }

  // New task: only the signed-in user can be its creator.
  const state = {
    title: op.title!,
    start_time: time(op.start_time),
    end_time: time(op.end_time),
    assignee_id: await resolveAssignee(current, op.assignee_id),
    blocker: op.completed ? null : (op.blocker ?? null),
    completed: op.completed ?? false,
    sprint_id: op.sprint_id ?? null,
    story_points: op.story_points ?? null,
    ...changedExtras(op, null, true),
  };

  const { error } = await insertTodoWithId(current.id, op.id, {
    ...state,
    organization_id: teamFor(current, op.organization_id),
  });

  if (error) {
    return { id: op.id, ok: false, error };
  }

  if (state.completed) {
    await addXp(state.assignee_id ?? current.id, XP_TASK_COMPLETE);
  }

  return { id: op.id, ok: true };
}

/** Drain a batch of outbox entries. Per-op results; partial failure is fine. */
export async function pushTodos(ops: PushOp[]): Promise<PushResult[]> {
  const current = await requireOnboardedUser();
  const results: PushResult[] = [];
  let changed = false;

  for (const op of ops.slice(0, 100)) {
    try {
      const result = await applyOp(current, op);
      results.push(result);
      changed = changed || result.ok;
    } catch {
      results.push({ id: op.id, ok: false, error: "Unexpected server error." });
    }
  }

  if (changed) {
    revalidatePath("/", "layout");
  }

  return results;
}

/** Pull every todo visible to the signed-in user (home + assigned). */
export async function loadTodosSync(): Promise<Awaited<ReturnType<typeof listTodosWithNames>>> {
  const current = await requireOnboardedUser();

  return listTodosWithNames(current.id);
}

/** Pull the whole organization's todos (owner only — the team board). */
export async function loadTeamTodosSync(): Promise<Awaited<ReturnType<typeof listTodosWithNames>>> {
  const current = await requireOnboardedUser();

  if (!current.isOwner || !current.organization) {
    return [];
  }

  const { todos } = await listTeamTodos(current.organization.id);

  return todos;
}
