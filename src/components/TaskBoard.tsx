"use client";

/**
 * The task workspace — offline-first.
 *
 * Renders from the encrypted local mirror (decrypted at this boundary), not
 * from the server: rows appear the instant they change, with or without a
 * network. List, board and calendar are three views of the same filtered rows,
 * and search/filtering runs over decrypted text in the browser (the server
 * cannot search ciphertext).
 */
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState, type ReactNode } from "react";

import { AddTaskRow, openAddTask } from "@/components/AddTask";
import { CalendarView } from "@/components/CalendarView";
import { KanbanView } from "@/components/KanbanView";
import { TaskModal } from "@/components/TaskModal";
import { TaskRow } from "@/components/TaskRow";
import { toast } from "@/components/Toaster";
import {
  decryptRows,
  initSync,
  pullOwn,
  pullTeam,
  subscribe,
  visibleHomeRows,
  visibleTeamRows,
} from "@/lib/sync";
import { deleteTasks, updateTasks } from "@/lib/taskActions";
import { filterTasks } from "@/lib/taskBuckets";
import {
  addDays,
  applyControls,
  dateKey,
  DEFAULT_CONTROLS,
  parseDetails,
  PRIORITIES,
  toCsv,
  type Controls,
  type SortKey,
} from "@/lib/taskModel";
import type { Assignee, PageFilter, TeamTodo } from "@/lib/types";

interface TaskBoardProps {
  scope: "home" | "team";
  page: PageFilter;
  q: string;
  focusId: string;
  returnTo: string;
  members: Assignee[];
  currentUserId: string;
  canAssign: boolean;
  /** ?add=1 opens the composer straight away. */
  autoFocusAdd?: boolean;
  /** Shown instead of the default empty-state line. */
  emptyHint?: ReactNode;
  /** Guest mode: no account, local-only, no server sync. */
  guestMode?: boolean;
  /** Filter to a specific sprint (null = product backlog / all). */
  sprintId?: string | null;
  /** Show only this view, without the switcher or the remembered choice. */
  fixedView?: ViewKey;
}

export type ViewKey = "list" | "board" | "calendar";

/** Dispatched by the command palette. */
export const OPEN_TASK_EVENT = "Scrum Master:todo:open";
export const VIEW_EVENT = "Scrum Master:view";

const VIEWS: { key: ViewKey; label: string }[] = [
  { key: "list", label: "List" },
  { key: "board", label: "Board" },
  { key: "calendar", label: "Calendar" },
];

const VIEW_STORAGE = "scrum-view";
const PAGE_SIZE = 20;

function downloadCsv(rows: TeamTodo[]) {
  // The BOM makes Excel read UTF-8.
  const blob = new Blob(["﻿", toCsv(rows)], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");

  link.href = url;
  link.download = `tasks-${dateKey(new Date())}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

export function TaskBoard({
  scope,
  page,
  q,
  focusId,
  returnTo,
  members,
  currentUserId,
  canAssign,
  autoFocusAdd,
  emptyHint,
  guestMode,
  sprintId,
  fixedView,
}: TaskBoardProps) {
  const router = useRouter();
  const linkedTask = useSearchParams().get("task");

  const [rows, setRows] = useState<TeamTodo[]>([]);
  const [booted, setBooted] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [localQ, setLocalQ] = useState("");
  const [listPage, setListPage] = useState(1);
  const [revealId, setRevealId] = useState<string | null>(null);
  const [chosenView, setView] = useState<ViewKey>("list");
  const view = fixedView ?? chosenView;
  const [controls, setControls] = useState<Controls>(DEFAULT_CONTROLS);
  const [opened, setOpened] = useState<{ id: string; focusBlocker: boolean } | null>(null);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());

  useEffect(() => {
    let alive = true;

    // Guest mode: local-only, no server sync. Initialise a local viewer.
    if (guestMode) {
      initSync({ id: "guest", name: "Guest", isOwner: false, inOrg: false });
    }

    async function reload() {
      const local = scope === "team" ? await visibleTeamRows() : await visibleHomeRows();
      const next = await decryptRows(local);

      if (alive) {
        setRows(next);
      }
    }

    const unsubscribe = subscribe(() => {
      void reload();
    });

    void (async () => {
      // Show what is on this device first, then refresh from the server.
      if (!guestMode) {
        if (scope === "team") {
          await pullTeam();
        } else {
          await pullOwn();
        }
      }

      await reload();

      if (alive) {
        setBooted(true);
      }
    })();

    function onSyncError(event: Event) {
      const message = (event as CustomEvent<string>).detail;
      setSyncError(message);
      window.setTimeout(() => setSyncError(null), 8000);
    }

    window.addEventListener("Scrum Master:sync-error", onSyncError);

    return () => {
      alive = false;
      unsubscribe();
      window.removeEventListener("Scrum Master:sync-error", onSyncError);
    };
  }, [scope, guestMode]);

  function changeView(next: ViewKey) {
    if (fixedView) return;

    setView(next);
    setSelecting(false);
    setSelected(new Set());

    try {
      localStorage.setItem(VIEW_STORAGE, next);
    } catch {
      // private mode — the choice just is not remembered
    }
  }

  useEffect(() => {
    try {
      const stored = localStorage.getItem(VIEW_STORAGE);
      if (stored === "board" || stored === "calendar") setView(stored);
    } catch {
      // ignore
    }

    function onOpen(event: Event) {
      setOpened({ id: (event as CustomEvent<string>).detail, focusBlocker: false });
    }

    function onView(event: Event) {
      changeView((event as CustomEvent<ViewKey>).detail);
    }

    window.addEventListener(OPEN_TASK_EVENT, onOpen);
    window.addEventListener(VIEW_EVENT, onView);

    return () => {
      window.removeEventListener(OPEN_TASK_EVENT, onOpen);
      window.removeEventListener(VIEW_EVENT, onView);
    };
  }, []);

  // ?task=<id> (command palette, from another screen) opens the panel.
  useEffect(() => {
    if (linkedTask) setOpened({ id: linkedTask, focusBlocker: false });
  }, [linkedTask]);

  // A shared link can point at a task that is not in this list.
  const missingLink = booted && linkedTask !== null && !rows.some((row) => row.id === linkedTask);

  useEffect(() => {
    if (!missingLink) return;

    // Organization owners see their members' tasks on the team page.
    if (scope === "home" && canAssign) {
      router.replace(`/team?task=${encodeURIComponent(linkedTask!)}`);
      return;
    }

    toast("That task isn't available to you, or hasn't synced yet.");
  }, [missingLink, scope, canAssign, linkedTask, router]);

  const base = useMemo(
    () => filterTasks(rows, { page, queries: [q, localQ], sprintId }),
    [rows, page, q, localQ, sprintId],
  );
  const visible = useMemo(() => applyControls(base, controls), [base, controls]);
  const labels = useMemo(
    () => [...new Set(rows.flatMap((row) => parseDetails(row.details).labels))].sort(),
    [rows],
  );

  // Filters changed -> back to the first page.
  useEffect(() => {
    setListPage(1);
  }, [page, q, localQ, controls]);

  // A focused row (deep-link) must land on a visible page.
  useEffect(() => {
    if (!focusId) {
      return;
    }

    const index = visible.findIndex((row) => row.id === focusId);

    if (index >= 0) {
      setListPage(Math.floor(index / PAGE_SIZE) + 1);
    }
  }, [focusId, visible]);

  // A freshly added task sorts to the end, so it can land on a later page —
  // follow it there so the user sees the row they just added.
  useEffect(() => {
    if (!revealId) {
      return;
    }

    const index = visible.findIndex((row) => row.id === revealId);

    if (index >= 0) {
      if (view === "list") {
        setListPage(Math.floor(index / PAGE_SIZE) + 1);
      }
      setRevealId(null);
      return;
    }

    // Present but hidden by the current search/filters — nothing to reveal.
    if (rows.some((row) => row.id === revealId)) {
      setRevealId(null);
    }
  }, [revealId, visible, rows, view]);

  const totalPages = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  const safePage = Math.min(listPage, totalPages);
  const paged = visible.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const searching = Boolean(q.trim() || localQ.trim());
  const filtered = Boolean(controls.priority || controls.assignee || controls.label);
  const canManage = (todo: TeamTodo) => scope === "team" || todo.user_id === currentUserId;
  const openTask = (id: string, focusBlocker = false) => setOpened({ id, focusBlocker });
  const openedTodo = opened ? rows.find((row) => row.id === opened.id) : undefined;
  const chosen = visible.filter((row) => selected.has(row.id) && canManage(row));

  function closeTask() {
    setOpened(null);

    if (linkedTask) {
      router.replace(returnTo, { scroll: false });
    }
  }

  function finishBulk() {
    setSelected(new Set());
    setSelecting(false);
  }

  function toggleSelected(id: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  const composer = (
    <AddTaskRow
      returnTo={returnTo}
      autoFocus={autoFocusAdd}
      sprintId={sprintId}
      onAdded={setRevealId}
    />
  );

  return (
    <>
      {syncError ? (
        <p className="row-error board-sync-error" role="alert">
          {syncError}
        </p>
      ) : null}

      {booted ? (
        <div className="toolbar">
          {fixedView ? null : (
            <div className="view-switch" role="group" aria-label="View">
              {VIEWS.map((entry, index) => (
                <button
                  type="button"
                  key={entry.key}
                  aria-pressed={view === entry.key}
                  title={`${entry.label} view (${index + 1})`}
                  onClick={() => changeView(entry.key)}
                >
                  {entry.label}
                </button>
              ))}
            </div>
          )}

          <input
            className="toolbar-search"
            type="search"
            placeholder="Search tasks…  ( / )"
            value={localQ}
            onChange={(event) => setLocalQ(event.target.value)}
            aria-label="Search tasks"
          />

          <select
            aria-label="Filter by priority"
            className={controls.priority ? "is-set" : ""}
            value={controls.priority ?? ""}
            onChange={(event) =>
              setControls({
                ...controls,
                priority: (Number(event.target.value) || null) as Controls["priority"],
              })
            }
          >
            <option value="">Any priority</option>
            {PRIORITIES.map((entry) => (
              <option key={entry.value} value={entry.value}>
                {entry.label}
              </option>
            ))}
          </select>

          {members.length > 1 ? (
            <select
              aria-label="Filter by person"
              className={controls.assignee ? "is-set" : ""}
              value={controls.assignee}
              onChange={(event) => setControls({ ...controls, assignee: event.target.value })}
            >
              <option value="">Anyone</option>
              {members.map((member) => (
                <option key={member.id} value={member.id}>
                  {member.id === currentUserId ? "Me" : member.name}
                </option>
              ))}
            </select>
          ) : null}

          {labels.length ? (
            <select
              aria-label="Filter by label"
              className={controls.label ? "is-set" : ""}
              value={controls.label}
              onChange={(event) => setControls({ ...controls, label: event.target.value })}
            >
              <option value="">Any label</option>
              {labels.map((label) => (
                <option key={label} value={label}>
                  {label}
                </option>
              ))}
            </select>
          ) : null}

          {view === "list" ? (
            <select
              aria-label="Sort by"
              value={controls.sort}
              onChange={(event) => setControls({ ...controls, sort: event.target.value as SortKey })}
            >
              <option value="created">Oldest first</option>
              <option value="due">Due date</option>
              <option value="priority">Priority</option>
              <option value="title">Title A–Z</option>
            </select>
          ) : null}

          {filtered ? (
            <button type="button" className="toolbar-btn" onClick={() => setControls({ ...DEFAULT_CONTROLS, sort: controls.sort })}>
              Clear filters
            </button>
          ) : null}

          <span className="toolbar-spacer" />

          <span className="list-count" aria-live="polite">
            {visible.length} task{visible.length === 1 ? "" : "s"}
          </span>

          {view === "list" && visible.length > 0 ? (
            <button
              type="button"
              className="toolbar-btn"
              aria-pressed={selecting}
              onClick={() => (selecting ? finishBulk() : setSelecting(true))}
            >
              {selecting ? "Done" : "Select"}
            </button>
          ) : null}

          {visible.length > 0 ? (
            <button type="button" className="toolbar-btn toolbar-export" onClick={() => downloadCsv(visible)}>
              Export CSV
            </button>
          ) : null}
        </div>
      ) : null}

      {selecting ? (
        <div className="bulk-bar" role="region" aria-label="Bulk actions">
          <button
            type="button"
            onClick={() => setSelected(new Set(visible.filter(canManage).map((row) => row.id)))}
          >
            Select all
          </button>
          <strong>{chosen.length} selected</strong>
          <button
            type="button"
            disabled={!chosen.length}
            onClick={() => {
              void updateTasks(chosen, { completed: true }, `${chosen.length} completed`);
              finishBulk();
            }}
          >
            Complete
          </button>
          <select
            aria-label="Set priority for selected"
            disabled={!chosen.length}
            value=""
            onChange={(event) => {
              void updateTasks(chosen, { priority: Number(event.target.value) || null }, "Priority updated");
              finishBulk();
            }}
          >
            <option value="" disabled>
              Set priority…
            </option>
            {PRIORITIES.map((entry) => (
              <option key={entry.value} value={entry.value}>
                {entry.label}
              </option>
            ))}
            <option value="0">None</option>
          </select>
          <select
            aria-label="Set due date for selected"
            disabled={!chosen.length}
            value=""
            onChange={(event) => {
              const due =
                event.target.value === "none"
                  ? null
                  : dateKey(addDays(new Date(), Number(event.target.value)));
              void updateTasks(chosen, { due_date: due }, "Due date updated");
              finishBulk();
            }}
          >
            <option value="" disabled>
              Set due…
            </option>
            <option value="0">Today</option>
            <option value="1">Tomorrow</option>
            <option value="7">Next week</option>
            <option value="none">No date</option>
          </select>
          <button
            type="button"
            className="danger"
            disabled={!chosen.length}
            onClick={() => {
              void deleteTasks(chosen);
              finishBulk();
            }}
          >
            Delete
          </button>
        </div>
      ) : null}

      {!booted ? (
        <div className="skeleton" role="status" aria-label="Loading your tasks">
          <span />
          <span />
          <span />
        </div>
      ) : null}

      {booted && view !== "list" ? composer : null}

      {booted && view === "board" ? <KanbanView todos={visible} onOpen={openTask} /> : null}

      {booted && view === "calendar" ? (
        <CalendarView todos={visible} canManage={canManage} onOpen={openTask} />
      ) : null}

      {booted && view === "list" ? (
        <>
          {visible.length > 0 ? (
            <div className="task-table-head" aria-hidden="true">
              <span />
              <span>Task</span>
              <span>Status</span>
              <span>Due</span>
            </div>
          ) : null}

          <div className="task-table-body">
            {paged.map((todo) => (
              <TaskRow
                key={todo.id}
                todo={todo}
                returnTo={returnTo}
                variant={scope === "team" ? "team" : "home"}
                currentUserId={currentUserId}
                members={members}
                canAssign={canAssign}
                focus={focusId !== "" && todo.id === focusId}
                onOpen={openTask}
                selecting={selecting}
                selected={selected.has(todo.id)}
                onSelect={toggleSelected}
              />
            ))}
          </div>

          {visible.length === 0 ? (
            searching || filtered ? (
              <div className="empty-state">
                <p>No tasks match your search or filters.</p>
                <button
                  type="button"
                  className="toolbar-btn"
                  onClick={() => {
                    setLocalQ("");
                    setControls(DEFAULT_CONTROLS);
                    if (q) router.replace("/");
                  }}
                >
                  Clear search and filters
                </button>
              </div>
            ) : (
              <button type="button" className="empty-state empty-state--action" onClick={() => openAddTask()}>
                <strong>{emptyHint ?? "No tasks yet — click to add your first one."}</strong>
                <span>
                  Tip: type <kbd>!high</kbd> <kbd>^friday</kbd> <kbd>#bug</kbd> while adding, or press{" "}
                  <kbd>?</kbd> for shortcuts.
                </span>
              </button>
            )
          ) : null}

          {totalPages > 1 ? (
            <nav className="pager" aria-label="Tasks pages">
              <button
                type="button"
                className="pager-btn"
                onClick={() => setListPage(safePage - 1)}
                disabled={safePage <= 1}
              >
                Prev
              </button>
              <span className="pager-status">
                Page {safePage} of {totalPages}
              </span>
              <button
                type="button"
                className="pager-btn"
                onClick={() => setListPage(safePage + 1)}
                disabled={safePage >= totalPages}
              >
                Next
              </button>
            </nav>
          ) : null}

          {composer}
        </>
      ) : null}

      {opened && openedTodo ? (
        <TaskModal
          key={openedTodo.id}
          todo={openedTodo}
          members={members}
          currentUserId={currentUserId}
          canManage={canManage(openedTodo)}
          canAssign={canAssign}
          focusBlocker={opened.focusBlocker}
          onClose={closeTask}
        />
      ) : null}
    </>
  );
}

/** Re-exported so pages can initialise the viewer before the board mounts. */
export { initSync };
