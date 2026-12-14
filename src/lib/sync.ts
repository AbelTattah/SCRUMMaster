/**
 * Offline-first sync: the UI writes here, never to the network directly.
 *
 *   mutate → encrypt → local IndexedDB (instant, offline-safe) → outbox
 *   flush  → pushTodos (ciphertext) when a network is available
 *   pull   → server rows back into the mirror (server wins only where the
 *            device has no pending local change)
 *
 * Decryption happens only at the render boundary (decryptRows) — the local
 * store itself keeps ciphertext at rest.
 */
import { loadTeamTodosSync, loadTodosSync, pushTodos, type PushOp } from "@/app/actions/sync";
import { loadSprintsSync, createSprintAction, updateSprintStatusAction, assignTodoToSprintAction } from "@/app/actions/sprints";
import { toast } from "@/components/Toaster";
import { flushUploads } from "@/lib/attachments";
import { decryptField, encryptField, isEncrypted, keepUnreadable, UNREADABLE } from "@/lib/crypto";
import {
  allTodos,
  clearOps,
  enqueueOp,
  getMeta,
  getTodo,
  localdb,
  pendingOps,
  dropOp,
  putTodos,
  setMeta,
  type LocalTodo,
} from "@/lib/localdb";
import {
  activeTeam,
  contentKey,
  contentKeyWhenReady,
  grantPendingMembers,
  keyForTeam,
  keys,
  previousKeys,
  readingKeys,
  UNLOCK_EVENT,
} from "@/lib/keys";
import {
  asPriority,
  dateKey,
  isDateKey,
  nextDueDate,
  parseDetails,
  serializeDetails,
  type TaskDetails,
} from "@/lib/taskModel";
import type { TeamTodo, Sprint } from "@/lib/types";

export interface InlineResult {
  error: string | null;
  /** Set when a row was created — lets the composer scroll it into view. */
  id?: string | null;
}

export interface SyncViewer {
  id: string;
  name: string;
  isOwner: boolean;
  inOrg: boolean;
}

let viewer: SyncViewer | null = null;
let started = false;
let flushing = false;
const listeners = new Set<() => void>();

/* ------------------------------------------------------------ plumbing */

export function initSync(next: SyncViewer): void {
  viewer = next;
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);

  return () => listeners.delete(listener);
}

/** Re-render every list (say, once the keys of the user's other teams open). */
export function refreshViews(): void {
  notify();
}

function notify(): void {
  for (const listener of listeners) {
    listener();
  }
}

function emitSyncError(message: string): void {
  void setMeta("sync_error", message);
  window.dispatchEvent(new CustomEvent("Scrum Master:sync-error", { detail: message }));
}

/**
 * Guest mode renders the shell without the CryptoGate, so nothing seeds the
 * sync viewer before list components mount. Seed a local-only viewer lazily
 * on first use when the guest flag is present.
 */
function guestViewer(): boolean {
  // A real viewer already seeded by CryptoGate always wins (e.g. a stale
  // guest cookie must never downgrade a signed-in session).
  if (viewer) {
    return viewer.id === "guest";
  }

  if (
    typeof document !== "undefined" &&
    (document.cookie.includes("scrum-guest=1") ||
      (() => {
        try {
          return localStorage.getItem("scrum-guest") === "1";
        } catch {
          return false;
        }
      })())
  ) {
    initSync({ id: "guest", name: "Guest", isOwner: false, inOrg: false });
    return true;
  }

  return false;
}

async function viewerOrFail(): Promise<SyncViewer> {
  if (!viewer) {
    guestViewer();
  }

  if (!viewer) {
    throw new Error("Sync is not initialised.");
  }

  return viewer;
}

function nowIso(): string {
  return new Date().toISOString();
}

/* ------------------------------------------------------------ decryption */

/** Decrypt one stored task field (envelope → key → legacy passthrough). */
export async function decryptText(value: string | null | undefined): Promise<string> {
  if (!value) {
    return "";
  }

  if (!isEncrypted(value)) {
    return value; // legacy plaintext row
  }

  if (!keys()) {
    return UNREADABLE;
  }

  // The active team's key, the personal key (written while the account was
  // personal), the user's other teams' keys, then keys from before a
  // "start over" that the user opened again.
  for (const key of readingKeys()) {
    const plain = await decryptField(key, value);

    if (plain !== UNREADABLE) {
      return plain;
    }
  }

  return UNREADABLE;
}

/** Plaintext of a field only an older key can read (null otherwise). */
async function readableOnlyWithPrevious(value: string | null | undefined): Promise<string | null> {
  const older = previousKeys();

  if (!value || !isEncrypted(value) || older.length === 0) {
    return null;
  }

  for (const key of readingKeys()) {
    if (!older.includes(key) && (await decryptField(key, value)) !== UNREADABLE) {
      return null;
    }
  }

  for (const key of older) {
    const plain = await decryptField(key, value);

    if (plain !== UNREADABLE) {
      return plain;
    }
  }

  return null;
}

/** The mirror, decrypted — what every list renders. */
export async function decryptRows(rows: LocalTodo[]): Promise<TeamTodo[]> {  const out: TeamTodo[] = [];

  for (const row of rows) {
    out.push({
      id: row.id,
      user_id: row.user_id,
      title: await decryptText(row.title),
      completed: row.completed,
      start_time: row.start_time,
      end_time: row.end_time,
      assignee_id: row.assignee_id,
      sprint_id: row.sprint_id ?? null,
      story_points: row.story_points ?? null,
      blocker: row.blocker ? await decryptText(row.blocker) : null,
      due_date: row.due_date ?? null,
      priority: row.priority ?? null,
      status: row.status ?? null,
      details: row.details ? await decryptText(row.details) : null,
      legacy_id: row.legacy_id,
      created_at: row.created_at,
      owner_name: row.owner_name,
      owner_avatar: row.owner_avatar,
      assignee_name: row.assignee_name,
      assignee_avatar: row.assignee_avatar,
    });
  }

  return out;
}

/** Home list: rows this user can see (their own + assigned to them). */
export async function visibleHomeRows(): Promise<LocalTodo[]> {
  const me = await viewerOrFail();
  const rows = await allTodos();

  return rows.filter(
    (row) => !row.tombstone && (row.user_id === me.id || row.assignee_id === me.id),
  );
}

/** Team list: the ids the last team pull delivered (owner view). */
export async function visibleTeamRows(): Promise<LocalTodo[]> {
  const teamIds = (await getMeta<string[]>("team_ids")) ?? [];
  const wanted = new Set(teamIds);
  const rows = await allTodos();

  return rows.filter((row) => !row.tombstone && wanted.has(row.id));
}

/* ----------------------------------------------------------- local writes */

/**
 * The team a task's content is written for: its own team, or — for a
 * personal task edited inside a team — the active team, which it joins (as
 * it always did). Its key is that team's key.
 */
function teamOf(row: LocalTodo | undefined): string | null {
  return row?.organization_id ?? activeTeam();
}

function keyForRow(row: LocalTodo | undefined): CryptoKey | null {
  return keyForTeam(teamOf(row));
}

/** Why a row cannot be re-encrypted right now. */
function lockedMessage(row: LocalTodo | undefined): string {
  return contentKey() && row?.organization_id
    ? "This task belongs to another of your teams, and its key has not reached this device yet."
    : "The app is locked.";
}

async function applyUpsert(
  id: string,
  state: {
    organization_id?: string | null;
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
  },
  display?: { assignee_name?: string | null; assignee_avatar?: string | null },
): Promise<LocalTodo> {
  const me = await viewerOrFail();
  const existing = await getTodo(id);

  const row: LocalTodo = {
    id,
    user_id: existing?.user_id ?? me.id,
    // Set when the content is (re-)encrypted for a team; new tasks join the
    // active team.
    organization_id:
      state.organization_id !== undefined
        ? state.organization_id
        : existing
          ? (existing.organization_id ?? null)
          : activeTeam(),
    title: state.title ?? existing?.title ?? "",
    blocker: state.blocker !== undefined ? state.blocker : (existing?.blocker ?? null),
    completed: state.completed ?? existing?.completed ?? false,
    start_time: state.start_time !== undefined ? state.start_time : (existing?.start_time ?? null),
    end_time: state.end_time !== undefined ? state.end_time : (existing?.end_time ?? null),
    assignee_id: state.assignee_id !== undefined ? state.assignee_id : (existing?.assignee_id ?? null),
    sprint_id: state.sprint_id !== undefined ? state.sprint_id : (existing?.sprint_id ?? null),
    story_points: state.story_points !== undefined ? state.story_points : (existing?.story_points ?? null),
    due_date: state.due_date !== undefined ? state.due_date : (existing?.due_date ?? null),
    priority: state.priority !== undefined ? state.priority : (existing?.priority ?? null),
    status: state.status !== undefined ? state.status : (existing?.status ?? null),
    details: state.details !== undefined ? state.details : (existing?.details ?? null),
    legacy_id: existing?.legacy_id ?? null,
    created_at: existing?.created_at ?? nowIso(),
    owner_name: existing?.owner_name ?? me.name,
    owner_avatar: existing?.owner_avatar ?? null,
    assignee_name:
      display?.assignee_name !== undefined
        ? display.assignee_name
        : (existing?.assignee_name ?? null),
    assignee_avatar:
      display?.assignee_avatar !== undefined
        ? display.assignee_avatar
        : (existing?.assignee_avatar ?? null),
    scope: existing?.scope ?? "own",
    dirty: 1,
    tombstone: 0,
    local_updated: Date.now(),
  };

  await putTodos([row]);
  await enqueueOp({
    kind: "upsert",
    todo_id: id,
    created_at: Date.now(),
  });

  notify();

  return row;
}

function pushOpFor(row: LocalTodo): PushOp {
  return {
    kind: "upsert",
    id: row.id,
    title: row.title,
    start_time: row.start_time,
    end_time: row.end_time,
    assignee_id: row.assignee_id,
    blocker: row.blocker,
    completed: row.completed,
    sprint_id: row.sprint_id,
    story_points: row.story_points,
    due_date: row.due_date ?? null,
    priority: row.priority ?? null,
    status: row.status ?? null,
    details: row.details ?? null,
    organization_id: row.organization_id ?? null,
  };
}

/** Create a task: encrypt → mirror → outbox. Returns the new id at once. */
export async function createTodoLocal(draft: {
  title: string;
  start_time?: string | null;
  end_time?: string | null;
  assignee_id?: string | null;
  due_date?: string | null;
  priority?: number | null;
  status?: "todo" | "in_progress" | null;
  sprint_id?: string | null;
  /** Plaintext JSON; encrypted here. */
  details?: string | null;
}): Promise<InlineResult> {
  const title = draft.title.trim();

  if (title.length === 0 || title.length > 200) {
    return { error: "Please enter a todo title." };
  }

  const isGuest = guestViewer();
  const key = isGuest ? null : await contentKeyWhenReady();

  if (!key && !isGuest) {
    window.dispatchEvent(new CustomEvent(UNLOCK_EVENT));
    return { error: "Your tasks are still opening. Press Enter again in a moment." };
  }

  const id = crypto.randomUUID();
  const storedTitle = isGuest ? title : await encryptField(key!, title);

  await applyUpsert(
    id,
    {
      organization_id: isGuest ? null : activeTeam(),
      title: storedTitle,
      due_date: draft.due_date ?? null,
      priority: draft.priority ?? null,
      status: draft.status ?? null,
      details: draft.details ? (isGuest ? draft.details : await encryptField(key!, draft.details)) : null,
      start_time: draft.start_time ?? null,
      end_time: draft.end_time ?? null,
      assignee_id: draft.assignee_id ?? null,
      blocker: null,
      completed: false,
      sprint_id: draft.sprint_id ?? null,
    },
    { assignee_name: null, assignee_avatar: null },
  );

  if (!isGuest) {
    await flush();
  } else {
    notify();
  }

  return { error: null, id };
}

/**
 * A stable task id for a calendar entry, so importing it again is a no-op. It
 * includes the account: two people can hold the same meeting invitation.
 */
async function calendarTaskId(userId: string, uid: string): Promise<string> {
  const bytes = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${userId}:${uid}`)),
  ).slice(0, 16);

  bytes[6] = (bytes[6] & 0x0f) | 0x80; // version 8: hash-derived
  bytes[8] = (bytes[8] & 0x3f) | 0x80;

  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * Import tasks from a data-export JSON file or a calendar. They arrive as plain
 * rows; here they are encrypted with the current account's content key (or
 * kept plaintext for guests) before entering the local mirror, so the normal
 * offline/outbox pipeline syncs them exactly like any other task.
 *
 * Returns counts so the UI can report what actually happened.
 */
export async function importTodosLocal(rows: Array<Record<string, unknown>>): Promise<{
  imported: number;
  skipped: number;
  error: string | null;
}> {
  const key = contentKey();
  const isGuest = guestViewer();

  if (!key && !isGuest) {
    return { imported: 0, skipped: 0, error: "The app is locked - unlock it to import tasks." };
  }

  const seen = new Set<string>();
  let imported = 0;
  let skipped = 0;

  for (const raw of rows) {
    const title = typeof raw.title === "string" ? raw.title.trim() : "";

    // The same title on another date or time is a different task.
    const signature = JSON.stringify([title.toLowerCase(), raw.due_date, raw.start_time]);

    if (!title || title.length > 200 || seen.has(signature)) {
      skipped += 1;
      continue;
    }
    seen.add(signature);

    const blocker = typeof raw.blocker === "string" ? raw.blocker.trim().slice(0, 500) : "";
    const existingId =
      typeof raw.id === "string"
        ? raw.id
        : typeof raw.ics_uid === "string"
          ? await calendarTaskId((await viewerOrFail()).id, raw.ics_uid)
          : "";
    const duplicate = existingId ? Boolean(await getTodo(existingId)) : false;

    if (duplicate) {
      skipped += 1;
      continue;
    }

    const storedTitle = isGuest ? title : await encryptField(key!, title);
    const storedBlocker = blocker ? (isGuest ? blocker : await encryptField(key!, blocker)) : null;

    const start = typeof raw.start_time === "string" ? raw.start_time.slice(0, 5) : null;
    const end = typeof raw.end_time === "string" ? raw.end_time.slice(0, 5) : null;
    const sprintId = typeof raw.sprint_id === "string" ? raw.sprint_id : null;
    const storyPoints =
      typeof raw.story_points === "number" && Number.isFinite(raw.story_points)
        ? raw.story_points
        : null;
    const completed = raw.completed === true;
    const assigneeId = typeof raw.assignee_id === "string" ? raw.assignee_id : null;
    const createdAt = typeof raw.created_at === "string" ? raw.created_at : undefined;

    const id = existingId || crypto.randomUUID();
    // Exports carry no file bytes, so imported tasks start without attachments.
    const details = serializeDetails({
      ...parseDetails(typeof raw.details === "string" ? raw.details : null),
      attachments: [],
    });

    await applyUpsert(
      id,
      {
        organization_id: isGuest ? null : activeTeam(),
        title: storedTitle,
        blocker: storedBlocker,
        start_time: start,
        end_time: end,
        assignee_id: assigneeId,
        completed,
        sprint_id: sprintId,
        story_points: storyPoints,
        due_date: isDateKey(raw.due_date) ? raw.due_date : null,
        priority: asPriority(raw.priority),
        status: raw.status === "todo" || raw.status === "in_progress" ? raw.status : null,
        details: details && !isGuest ? await encryptField(key!, details) : details,
      },
      {
        assignee_name: typeof raw.assignee_name === "string" ? raw.assignee_name : null,
        assignee_avatar: typeof raw.assignee_avatar === "string" ? raw.assignee_avatar : null,
      },
    );

    // Preserve the original creation date for faithful ordering.
    if (createdAt) {
      await localdb.todos.update(id, { created_at: createdAt });
    }

    imported += 1;
  }

  if (!isGuest) {
    await flush();
  } else {
    notify();
  }

  return { imported, skipped, error: null };
}

/** Save a task's identity (title, times, assignee) from an inline editor. */
export async function saveTodoLocal(
  id: string,
  draft: {
    title: string;
    start_time?: string | null;
    end_time?: string | null;
    assignee_id?: string | null;
    assignee_name?: string | null;
    assignee_avatar?: string | null;
  },
): Promise<InlineResult> {
  const title = draft.title.trim();

  if (title.length === 0 || title.length > 200) {
    return { error: "Please enter a todo title." };
  }

  const isGuest = guestViewer();
  const existing = await getTodo(id);

  if (!existing) {
    return { error: "That todo no longer exists." };
  }

  const key = keyForRow(existing);

  if (!key && !isGuest) {
    return { error: lockedMessage(existing) };
  }

  const storedTitle =
    keepUnreadable(title, existing.title) ?? (isGuest ? title : await encryptField(key!, title));

  await applyUpsert(
    id,
    {
      ...(isGuest ? {} : { organization_id: teamOf(existing) }),
      title: storedTitle,
      start_time: draft.start_time !== undefined ? draft.start_time : existing.start_time,
      end_time: draft.end_time !== undefined ? draft.end_time : existing.end_time,
      assignee_id: draft.assignee_id !== undefined ? draft.assignee_id : existing.assignee_id,
      blocker: existing.blocker,
      completed: existing.completed,
    },
    {
      assignee_name:
        draft.assignee_name !== undefined ? draft.assignee_name : existing.assignee_name,
      assignee_avatar:
        draft.assignee_avatar !== undefined ? draft.assignee_avatar : existing.assignee_avatar,
    },
  );

  if (!isGuest) {
    await flush();
  } else {
    notify();
  }

  return { error: null, id };
}

/** Record (or clear) a blocker. */
export async function setBlockerLocal(id: string, blocker: string): Promise<InlineResult> {
  const note = blocker.trim().slice(0, 500);
  const existing = await getTodo(id);

  if (!existing) {
    return { error: "That todo no longer exists." };
  }

  const key = keyForRow(existing);
  const isGuest = guestViewer();

  if (!key && note && !isGuest) {
    return { error: lockedMessage(existing) };
  }

  const storedBlocker =
    keepUnreadable(note, existing.blocker) ?? (!note ? null : isGuest ? note : await encryptField(key!, note));

  await applyUpsert(id, {
    ...(isGuest || !note ? {} : { organization_id: teamOf(existing) }),
    title: existing.title,
    blocker: storedBlocker,
    completed: existing.completed,
    start_time: existing.start_time,
    end_time: existing.end_time,
    assignee_id: existing.assignee_id,
  });

  if (!isGuest) {
    await flush();
  } else {
    notify();
  }

  return { error: null };
}

/**
 * Keep a repeating series going. Completing a task creates the next one;
 * reopening it takes that one back, unless it has been completed since.
 */
async function rollRepeat(id: string): Promise<void> {
  const task = await getTodo(id);
  const isGuest = guestViewer();
  // The series stays in the task's team, under that team's key.
  const key = isGuest ? null : keyForRow(task);

  if (!task?.details || (!isGuest && !key)) {
    return;
  }

  const team = isGuest ? null : teamOf(task);

  const details = parseDetails(await decryptText(task.details));
  const next = details.spawned ? await getTodo(details.spawned) : undefined;

  if (!task.completed) {
    if (next && !next.tombstone && !next.completed) {
      await deleteTodoLocal(next.id);
    }
    return;
  }

  if (!details.repeat) {
    return;
  }

  if (next) {
    // Reopened and finished again before the removal was sent.
    if (next.tombstone) await undoDeleteLocal(next.id);
    return;
  }

  const store = async (value: TaskDetails) => {
    const plain = serializeDetails(value);

    return plain && !isGuest ? encryptField(key!, plain) : plain;
  };

  const title = await decryptText(task.title);

  if (title === UNREADABLE) {
    return;
  }

  const due = nextDueDate(task.due_date, details.repeat, dateKey(new Date()), details.repeatDay);
  const me = await viewerOrFail();
  const nextId = crypto.randomUUID();

  await applyUpsert(
    nextId,
    {
      organization_id: team,
      title: isGuest ? title : await encryptField(key!, title),
      blocker: null,
      completed: false,
      due_date: due,
      start_time: task.start_time,
      end_time: task.end_time,
      // Finishing someone else's task must not move the series to you.
      assignee_id: task.assignee_id ?? (task.user_id === me.id ? null : task.user_id),
      sprint_id: null,
      story_points: task.story_points,
      priority: task.priority ?? null,
      status: "todo",
      details: await store({
        ...details,
        spawned: undefined,
        repeatDay:
          details.repeat === "monthly" || details.repeat === "yearly"
            ? (details.repeatDay ?? Number((task.due_date ?? due).slice(8, 10)))
            : undefined,
        checklist: details.checklist.map((item) => ({ ...item, done: false })),
        // Files belong to the finished task.
        attachments: [],
      }),
    },
    { assignee_name: task.assignee_name, assignee_avatar: task.assignee_avatar },
  );
  await applyUpsert(id, {
    organization_id: team,
    details: await store({ ...details, spawned: nextId }),
  });
}

/** Tick a task off (or back on) — full-state so the push is idempotent. */
export async function toggleTodoLocal(id: string, completed: boolean): Promise<InlineResult> {
  const existing = await getTodo(id);

  if (!existing) {
    return { error: "That todo no longer exists." };
  }

  await applyUpsert(id, {
    title: existing.title,
    // Finishing a task clears its blocker — nothing is in the way anymore.
    blocker: completed ? null : existing.blocker,
    completed,
    start_time: existing.start_time,
    end_time: existing.end_time,
    assignee_id: existing.assignee_id,
  });
  if (completed !== existing.completed) await rollRepeat(id);
  await flush();

  return { error: null };
}

/**
 * Edit any subset of a task's fields. Text fields arrive as plaintext and are
 * encrypted here; omitted fields are left alone.
 */
export async function patchTodoLocal(
  id: string,
  patch: {
    title?: string;
    blocker?: string | null;
    details?: string | null;
    completed?: boolean;
    start_time?: string | null;
    end_time?: string | null;
    assignee_id?: string | null;
    sprint_id?: string | null;
    story_points?: number | null;
    due_date?: string | null;
    priority?: number | null;
    status?: "todo" | "in_progress" | null;
  },
  display?: { assignee_name?: string | null; assignee_avatar?: string | null },
): Promise<InlineResult> {
  const existing = await getTodo(id);

  if (!existing || existing.tombstone) {
    return { error: "That todo no longer exists." };
  }

  if (patch.title !== undefined && (!patch.title.trim() || patch.title.trim().length > 200)) {
    return { error: "Please enter a todo title." };
  }

  const key = keyForRow(existing);
  const isGuest = guestViewer();
  const next: Parameters<typeof applyUpsert>[1] = { ...patch };

  for (const field of ["title", "blocker", "details"] as const) {
    const value = patch[field]?.trim();

    if (value === undefined) {
      if (patch[field] === null && field !== "title") next[field] = null;
      continue;
    }

    const kept = keepUnreadable(value, existing[field]);

    if (kept) {
      if (field === "title") next.title = kept;
      else next[field] = kept;
      continue;
    }

    if (value && !key && !isGuest) {
      return { error: lockedMessage(existing) };
    }

    const stored = value ? (isGuest ? value : await encryptField(key!, value)) : null;

    if (stored && !isGuest) {
      next.organization_id = teamOf(existing);
    }

    if (field === "title") next.title = stored!;
    else next[field] = stored;
  }

  // Finishing a task clears whatever was in its way.
  if (patch.completed) next.blocker = null;

  await applyUpsert(id, next, display);
  if (patch.completed !== undefined && patch.completed !== existing.completed) {
    await rollRepeat(id);
  }
  void flush();

  return { error: null, id };
}

/** How long a delete can be undone before it is sent to the server. */
export const UNDO_MS = 6000;

/** Bring back a task deleted within the undo window. */
export async function undoDeleteLocal(id: string): Promise<void> {
  const existing = await getTodo(id);

  if (!existing) {
    return;
  }

  await localdb.todos.update(id, { tombstone: 0, dirty: 1, local_updated: Date.now() });
  await enqueueOp({ kind: "upsert", todo_id: id, created_at: Date.now() });
  notify();
  void flush();
}

/** Delete a task locally; the tombstone goes away when the server confirms. */
export async function deleteTodoLocal(id: string): Promise<InlineResult> {
  const existing = await getTodo(id);

  if (!existing) {
    return { error: null };
  }

  await localdb.todos.update(id, { tombstone: 1, dirty: 1, local_updated: Date.now() });
  await enqueueOp({ kind: "delete", todo_id: id, created_at: Date.now() });
  notify();
  window.setTimeout(() => void flush(), UNDO_MS + 100);

  return { error: null };
}

/* --------------------------------------------------------------- pulling */

function toLocal(
  incoming: TeamTodo,
  scope: "own" | "team",
  previous?: LocalTodo,
): LocalTodo {
  return {
    id: incoming.id,
    user_id: incoming.user_id,
    organization_id:
      incoming.organization_id !== undefined
        ? incoming.organization_id
        : (previous?.organization_id ?? null),
    title: incoming.title,
    blocker: incoming.blocker,
    completed: incoming.completed,
    start_time: incoming.start_time,
    end_time: incoming.end_time,
    assignee_id: incoming.assignee_id,
    sprint_id: incoming.sprint_id ?? null,
    story_points: incoming.story_points ?? null,
    // `undefined` = the server has no such column yet: keep what we have.
    due_date: incoming.due_date !== undefined ? incoming.due_date : (previous?.due_date ?? null),
    priority: incoming.priority !== undefined ? incoming.priority : (previous?.priority ?? null),
    status: incoming.status !== undefined ? incoming.status : (previous?.status ?? null),
    details: incoming.details !== undefined ? incoming.details : (previous?.details ?? null),
    legacy_id: incoming.legacy_id ?? null,
    created_at: incoming.created_at,
    owner_name: incoming.owner_name,
    owner_avatar: incoming.owner_avatar,
    assignee_name: incoming.assignee_name,
    assignee_avatar: incoming.assignee_avatar,
    scope: previous?.scope ?? scope,
    // A device with pending writes keeps its own version until it pushes.
    dirty: previous?.dirty ?? 0,
    tombstone: previous?.tombstone ?? 0,
    local_updated: previous?.local_updated ?? 0,
  };
}

async function mergeIncoming(
  incoming: TeamTodo[],
  scope: "own" | "team",
  wasMember: (row: LocalTodo) => boolean,
  pullStartedAt: number,
): Promise<void> {
  const existing = new Map((await allTodos()).map((row) => [row.id, row]));
  const incomingIds = new Set(incoming.map((row) => row.id));
  const keep: LocalTodo[] = [];

  for (const row of incoming) {
    const previous = existing.get(row.id);

    if (previous?.dirty || previous?.tombstone) {
      continue; // local changes win until they are pushed
    }

    // A pull that started before a local write can carry pre-write server
    // data — applying it would revert the change the user just made (the
    // task "coming back" after it was checked). Local writes that began
    // after this pull started always win.
    if (previous && previous.local_updated > pullStartedAt) {
      continue;
    }

    keep.push(toLocal(row, scope, previous));
  }

  await putTodos(keep);

  // Rows this pull is responsible for that the server no longer serves are
  // deleted locally - but only when the device has nothing pending and no
  // fresh local write. Rows from the other scope (home vs team) are left alone.
  // Safety: never wipe the whole local mirror from a single empty pull (could
  // be a transient auth/RLS/network hiccup) - preserve local data instead.
  const gone = incoming.length === 0
    ? []
    : [...existing.values()].filter(
        (row) =>
          wasMember(row) &&
          !incomingIds.has(row.id) &&
          !row.dirty &&
          !row.tombstone &&
          !(row.local_updated > pullStartedAt),
      );

  if (gone.length > 0) {
    await localdb.todos.bulkDelete(gone.map((row) => row.id));
  }

  notify();
}

/** Refresh the home mirror from the server. No-op while offline. */
export async function pullOwn(): Promise<void> {
  // Guest mode is local-only: a server call here would redirect the guest
  // straight to the sign-in screen.
  if (guestViewer()) {
    return;
  }

  // Captured before the fetch: any local write that starts while the pull is
  // in flight is newer than the server snapshot we are about to receive.
  const startedAt = Date.now();

  try {
    const rows = await loadTodosSync();
    const me = viewer?.id;

    await mergeIncoming(
      rows,
      "own",
      (row) => Boolean(me) && (row.user_id === me || row.assignee_id === me),
      startedAt,
    );
    void migrateLegacyRows();
  } catch {
    // offline (or signed out) — the mirror keeps serving the last sync
  }
}

/** Pull sprints from the server into the local mirror. */
export async function pullSprints(): Promise<void> {
  // Guest mode is local-only: a server call here would redirect the guest
  // straight to the sign-in screen.
  if (guestViewer()) {
    return;
  }

  try {
    const rows = await loadSprintsSync();
    if (rows.length === 0) {
      return;
    }
    await localdb.sprints.bulkPut(rows as any);
    notify();
  } catch {
    // offline
  }
}

/** Create a sprint locally first so it works offline, then sync when possible. */
export async function createSprintLocal(name: string, goal: string | null, startDate: string, endDate: string): Promise<Sprint | null> {
  // Always create locally so sprints work offline (e.g. guest mode on desktop).
  const local: Sprint = {
    id: typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `sprint-${Date.now()}`,
    user_id: viewer?.id ?? "guest",
    name,
    goal,
    start_date: startDate,
    end_date: endDate,
    status: "planned",
    created_at: new Date().toISOString(),
  };

  await localdb.sprints.put(local as any);
  notify();

  // Best-effort server sync for signed-in online sessions.
  if (!guestViewer()) {
    void (async () => {
      try {
        const remote = await createSprintAction(name, goal, startDate, endDate);
        if (remote === "upgrade") {
          await localdb.sprints.delete(local.id);
          notify();
          toast("Sprints need the Team plan.");
        } else if (remote && remote.id && remote.id !== local.id) {
          // Reconcile to the server-assigned id when it differs.
          await localdb.sprints.delete(local.id);
          await localdb.sprints.put(remote as any);
          notify();
        } else if (remote) {
          await localdb.sprints.put(remote as any);
          notify();
        }
      } catch {
        // Offline or unavailable: the local sprint remains usable on this device.
      }
    })();
  }

  return local;
}

/** Update a sprint's status locally first, then sync when possible. */
export async function updateSprintStatusLocal(sprintId: string, status: "planned" | "active" | "completed"): Promise<void> {
  await localdb.sprints.update(sprintId, { status });
  notify();

  if (!guestViewer()) {
    void (async () => {
      try {
        await updateSprintStatusAction(sprintId, status);
      } catch {
        // Offline or unavailable: local state is already updated.
      }
    })();
  }
}

/** Assign a task to a sprint locally first, then sync via the normal todo outbox. */
export async function assignTodoToSprintLocal(todoId: string, sprintId: string | null): Promise<void> {
  const todo = await getTodo(todoId);
  if (todo) {
    await localdb.todos.update(todoId, { sprint_id: sprintId, dirty: 1, local_updated: Date.now() });
    await enqueueOp({ kind: "upsert", todo_id: todoId, created_at: Date.now() });
    notify();
    void flush();
  }

  // Best-effort direct sync; the todo outbox also carries sprint_id.
  if (!guestViewer()) {
    void (async () => {
      try {
        await assignTodoToSprintAction(todoId, sprintId);
      } catch {
        // Offline or unavailable: queued todo sync will propagate sprint_id.
      }
    })();
  }
}

/** Refresh the owner's team mirror. */
export async function pullTeam(): Promise<void> {
  // Guest mode is local-only: a server call here would redirect the guest
  // straight to the sign-in screen.
  if (guestViewer()) {
    return;
  }

  const startedAt = Date.now();

  try {
    const rows = await loadTeamTodosSync();
    const previousTeamIds = new Set((await getMeta<string[]>("team_ids")) ?? []);

    await setMeta(
      "team_ids",
      rows.map((row) => row.id),
    );
    await mergeIncoming(rows, "team", (row) => previousTeamIds.has(row.id), startedAt);
    void migrateLegacyRows();
  } catch {
    // offline
  }
}

/**
 * The automatic migration for accounts that predate encryption: every
 * plaintext row still in the mirror (or on the server) is re-written as
 * ciphertext with the current content key and pushed through the normal
 * outbox. Idempotent — encrypted rows are skipped — so it can run after
 * every sync until nothing is left in the clear.
 */
export async function migrateLegacyRows(): Promise<number> {
  if (!contentKey()) {
    return 0;
  }

  const rows = await allTodos();
  let migrated = 0;

  for (const row of rows) {
    // Each task is re-encrypted with its own team's key.
    const key = keyForRow(row);

    if (row.tombstone || !key) {
      continue;
    }

    const titleIsEncrypted = isEncrypted(row.title);
    const blockerIsClear = !row.blocker || isEncrypted(row.blocker);

    const detailsIsClear = !row.details || isEncrypted(row.details);

    // Text only a key from before a "start over" can read moves to the
    // current key, so every device (and teammate) can read it again.
    const [olderTitle, olderBlocker, olderDetails] = await Promise.all([
      readableOnlyWithPrevious(row.title),
      readableOnlyWithPrevious(row.blocker),
      readableOnlyWithPrevious(row.details),
    ]);
    const hasOlder = olderTitle !== null || olderBlocker !== null || olderDetails !== null;

    if (titleIsEncrypted && blockerIsClear && detailsIsClear && !hasOlder) {
      continue;
    }

    const next: LocalTodo = { ...row, organization_id: teamOf(row) };

    if (!titleIsEncrypted) {
      next.title = await encryptField(key, row.title);
    } else if (olderTitle !== null) {
      next.title = await encryptField(key, olderTitle);
    }

    if (row.blocker && !isEncrypted(row.blocker)) {
      next.blocker = await encryptField(key, row.blocker);
    } else if (olderBlocker !== null) {
      next.blocker = await encryptField(key, olderBlocker);
    }

    if (row.details && !isEncrypted(row.details)) {
      next.details = await encryptField(key, row.details);
    } else if (olderDetails !== null) {
      next.details = await encryptField(key, olderDetails);
    }

    next.dirty = 1;
    await putTodos([next]);
    await enqueueOp({ kind: "upsert", todo_id: row.id, created_at: Date.now() });
    migrated += 1;
  }

  if (migrated > 0) {
    notify();
    void flush();
  }

  return migrated;
}

/* --------------------------------------------------------------- flushing */

async function flushOnce(sendFreshDeletes: boolean): Promise<boolean> {
  const ops = await pendingOps();

  if (ops.length === 0) {
    return false;
  }

  const payload: PushOp[] = [];
  const byTodo = new Map<string, { opId: number; createdAt: number; kind: string }>();

  for (const op of ops) {
    if (op.kind === "delete") {
      // Still undoable — hold it back.
      if (!sendFreshDeletes && Date.now() - op.created_at < UNDO_MS) continue;

      payload.push({ kind: "delete", id: op.todo_id });
      byTodo.set(op.todo_id, { opId: op.id!, createdAt: op.created_at, kind: "delete" });
      continue;
    }

    const row = await getTodo(op.todo_id);

    if (!row || row.tombstone) {
      // Nothing to upsert (a delete op covers vanished rows) — drop it.
      await dropOp(op.id!);
      continue;
    }

    payload.push(pushOpFor(row));
    byTodo.set(op.todo_id, { opId: op.id!, createdAt: op.created_at, kind: "upsert" });
  }

  if (payload.length === 0) {
    return false;
  }

  let results;

  try {
    results = await pushTodos(payload);
  } catch {
    return false; // offline — keep the outbox, retry later
  }

  for (const result of results) {
    const meta = byTodo.get(result.id);

    if (!meta) {
      continue;
    }

    if (!result.ok) {
      // A real server rejection (validation/permission): drop the op, clear
      // the pending flags so the reconciliation below can actually apply,
      // tell the UI, and re-pull server truth immediately instead of on the
      // next scheduled pull.
      await dropOp(meta.opId);

      const remaining = await localdb.ops.where("todo_id").equals(result.id).count();

      if (remaining === 0) {
        const row = await getTodo(result.id);

        if (row) {
          // The server kept its version — un-tombstone/ un-dirty the row so
          // the fresh pull can restore it (a rejected delete keeps the task).
          await localdb.todos.update(result.id, { dirty: 0, tombstone: 0 });
        }
      }

      emitSyncError(result.error ?? "A change could not be saved.");
      void pullOwn();
      if (viewer?.isOwner) {
        void pullTeam();
      }
      continue;
    }

    // Only drop the op if nothing newer was queued while we were pushing.
    const current = await localdb.ops.get(meta.opId);

    if (!current || current.created_at !== meta.createdAt) {
      continue;
    }

    await dropOp(meta.opId);

    if (meta.kind === "delete") {
      await localdb.todos.delete(result.id);
      await localdb.files.where("todo_id").equals(result.id).delete();
    } else {
      const row = await getTodo(result.id);

      if (row) {
        const stillPending = (await localdb.ops.where("todo_id").equals(result.id).count()) > 0;

        if (!stillPending) {
          await localdb.todos.update(result.id, { dirty: 0 });
        }
      }
    }
  }

  notify();
  return true;
}

/** Drain the outbox (keeps going while progress is made). */
export async function flush({ sendFreshDeletes = false } = {}): Promise<void> {
  // Guest mode is local-only: never call server actions that would redirect.
  if (guestViewer()) {
    return;
  }

  if (flushing) {
    return;
  }

  flushing = true;

  try {
    for (let round = 0; round < 10; round += 1) {
      const progressed = await flushOnce(sendFreshDeletes);

      if (!progressed) {
        break;
      }
    }

    // After the tasks: storage only accepts files for tasks it knows.
    await flushUploads();
  } catch {
    // Offline (or a rejected server action): the queued writes stay on this
    // device and go out on the next connected sync. Never reject into callers.
  } finally {
    flushing = false;
  }
}

/** Flush + refresh in one go (online event, focus, app start). */
export async function syncNow(): Promise<void> {
  if (guestViewer()) {
    return;
  }

  await flush();
  await pullOwn();
}

/** Wire the background loops. Idempotent. */
export function startSync(): void {
  if (started || typeof window === "undefined") {
    return;
  }

  started = true;

  window.addEventListener("online", () => {
    void syncNow();
  });

  window.addEventListener("focus", () => {
    void flush();
  });

  window.setInterval(() => {
    void flush();
  }, 20_000);

  // Passive organization-key grants: while any teammate's app is open (one
  // that holds the organization key), a member who joins receives their
  // grant within a minute — their app re-checks on its own and opens their
  // tasks. The team page's Activate button is the on-demand path.
  let granting = false;

  window.setInterval(() => {
    if (granting || !viewer?.inOrg) {
      return;
    }

    granting = true;
    void grantPendingMembers()
      .catch(() => undefined)
      .finally(() => {
        granting = false;
      });
  }, 60_000);
}

/** Sign-out: push what we can, then drop the device's copy. */
export async function drainBeforeSignOut(): Promise<void> {
  const deadline = Date.now() + 4000;

  while (Date.now() < deadline) {
    const ops = await pendingOps();

    if (ops.length === 0) {
      break;
    }

    const before = ops.length;
    await flush({ sendFreshDeletes: true });

    if ((await pendingOps()).length === before) {
      break; // offline — nothing more to give
    }
  }
}

export { clearOps };
