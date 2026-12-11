"use client";

/**
 * Board view. Cards move by drag and drop, or — for keyboard and touch — with
 * the "Move to" menu on each card.
 */
import { useState } from "react";

import { openAddTask } from "@/components/AddTask";
import { DueChip, TaskMeta } from "@/components/TaskMeta";
import { moveToStatus } from "@/lib/taskActions";
import { STATUSES, statusOf, type StatusKey } from "@/lib/taskModel";
import type { TeamTodo } from "@/lib/types";
import { avatarUrl } from "@/lib/utils";

const COLUMN_PAGE = 30;

export function KanbanView({
  todos,
  onOpen,
}: {
  todos: TeamTodo[];
  onOpen: (id: string, focusBlocker?: boolean) => void;
}) {
  const [dragId, setDragId] = useState<string | null>(null);
  const [over, setOver] = useState<StatusKey | null>(null);
  const [limits, setLimits] = useState<Partial<Record<StatusKey, number>>>({});

  function move(todo: TeamTodo, status: StatusKey) {
    if (status === statusOf(todo)) return;

    if (status === "blocked") {
      // A blocker needs a reason; ask for it in the panel.
      onOpen(todo.id, true);
    } else {
      moveToStatus(todo, status);
    }
  }

  return (
    <div className="kanban">
      {STATUSES.map((column) => {
        const cards = todos.filter((todo) => statusOf(todo) === column.key);
        const limit = limits[column.key] ?? COLUMN_PAGE;

        return (
          <section
            key={column.key}
            className={`kanban-column${over === column.key ? " is-over" : ""}`}
            aria-label={`${column.label}, ${cards.length} tasks`}
            onDragOver={(event) => {
              if (!dragId) return;
              event.preventDefault();
              setOver(column.key);
            }}
            onDragLeave={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node)) setOver(null);
            }}
            onDrop={(event) => {
              event.preventDefault();
              const todo = todos.find((entry) => entry.id === dragId);
              setOver(null);
              setDragId(null);
              if (todo) move(todo, column.key);
            }}
          >
            <h2 className={`kanban-heading kanban-heading--${column.key}`}>
              {column.label}
              <span>{cards.length}</span>
            </h2>

            <ul>
              {cards.slice(0, limit).map((todo) => (
                <li
                  key={todo.id}
                  data-todo-id={todo.id}
                  className={`card-task${dragId === todo.id ? " is-dragging" : ""}`}
                  draggable
                  // The whole card opens (a stretched button would block dragging
                  // in some browsers); keyboard users use the title button.
                  onClick={(event) => {
                    if (!(event.target as HTMLElement).closest("button, select")) onOpen(todo.id);
                  }}
                  onDragStart={(event) => {
                    event.dataTransfer.setData("text/plain", todo.id);
                    event.dataTransfer.effectAllowed = "move";
                    setDragId(todo.id);
                  }}
                  onDragEnd={() => {
                    setDragId(null);
                    setOver(null);
                  }}
                >
                  <button type="button" className="card-open" onClick={() => onOpen(todo.id)}>
                    {todo.title}
                  </button>

                  {todo.blocker ? <p className="card-blocker">{todo.blocker}</p> : null}

                  <div className="card-meta">
                    <DueChip todo={todo} />
                    <TaskMeta todo={todo} />
                    {todo.assignee_id ? (
                      <img
                        className="card-avatar"
                        src={avatarUrl(todo.assignee_avatar ?? null, todo.assignee_name ?? "", todo.assignee_id)}
                        alt={`Assigned to ${todo.assignee_name ?? "a teammate"}`}
                        title={todo.assignee_name ?? undefined}
                      />
                    ) : null}
                  </div>

                  <select
                    className="card-move"
                    aria-label={`Move “${todo.title}” to`}
                    value={column.key}
                    onChange={(event) => move(todo, event.target.value as StatusKey)}
                  >
                    {STATUSES.map((entry) => (
                      <option key={entry.key} value={entry.key}>
                        {entry.label}
                      </option>
                    ))}
                  </select>
                </li>
              ))}
            </ul>

            {cards.length > limit ? (
              <button
                type="button"
                className="kanban-more"
                onClick={() => setLimits({ ...limits, [column.key]: limit + COLUMN_PAGE })}
              >
                Show {Math.min(COLUMN_PAGE, cards.length - limit)} more
              </button>
            ) : null}

            {cards.length === 0 ? <p className="kanban-empty">Drop tasks here</p> : null}

            {column.key === "todo" || column.key === "progress" ? (
              <button
                type="button"
                className="kanban-add"
                onClick={() => openAddTask({ status: column.key === "progress" ? "in_progress" : "todo" })}
              >
                + Add task
              </button>
            ) : null}
          </section>
        );
      })}
    </div>
  );
}
