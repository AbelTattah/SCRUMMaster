"use client";

/**
 * Month view of due dates. Drag a task to another day to reschedule it, or use
 * a day's "+" to add one. Phones get an agenda list instead of the grid.
 */
import { useState } from "react";

import { openAddTask } from "@/components/AddTask";
import { DueChip, PriorityFlag } from "@/components/TaskMeta";
import { setDueDate } from "@/lib/taskActions";
import { dateKey, monthGrid } from "@/lib/taskModel";
import type { TeamTodo } from "@/lib/types";

const PER_DAY = 3;
const WEEK = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export function CalendarView({
  todos,
  canManage,
  onOpen,
}: {
  todos: TeamTodo[];
  canManage: (todo: TeamTodo) => boolean;
  onOpen: (id: string) => void;
}) {
  const [anchor, setAnchor] = useState(() => new Date());
  const [expanded, setExpanded] = useState<string | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);

  const today = dateKey(new Date());
  const month = anchor.getMonth();
  const byDay = new Map<string, TeamTodo[]>();

  for (const todo of todos) {
    if (!todo.due_date) continue;
    byDay.set(todo.due_date, [...(byDay.get(todo.due_date) ?? []), todo]);
  }

  const unscheduled = todos.filter((todo) => !todo.due_date && !todo.completed);
  const agenda = todos
    .filter((todo) => todo.due_date && !todo.completed)
    .sort((a, b) => a.due_date!.localeCompare(b.due_date!));

  function shift(months: number) {
    setAnchor(new Date(anchor.getFullYear(), month + months, 1));
    setExpanded(null);
  }

  function drop(due: string | null) {
    const todo = todos.find((entry) => entry.id === dragId);
    setDragId(null);
    setOver(null);
    if (todo) setDueDate(todo, due);
  }

  function chip(todo: TeamTodo) {
    const movable = canManage(todo);

    return (
      <button
        type="button"
        key={todo.id}
        data-todo-id={todo.id}
        className={`cal-task${todo.completed ? " is-done" : ""}${todo.priority ? ` cal-task--${todo.priority}` : ""}`}
        title={movable ? `${todo.title} — drag to reschedule` : todo.title}
        draggable={movable}
        onDragStart={(event) => {
          event.dataTransfer.setData("text/plain", todo.id);
          setDragId(todo.id);
        }}
        onDragEnd={() => {
          setDragId(null);
          setOver(null);
        }}
        onClick={() => onOpen(todo.id)}
      >
        {todo.title}
      </button>
    );
  }

  return (
    <div className="calendar">
      <div className="cal-bar">
        <h2 aria-live="polite">
          {anchor.toLocaleDateString(undefined, { month: "long", year: "numeric" })}
        </h2>
        <button type="button" onClick={() => shift(-1)} aria-label="Previous month">
          ‹
        </button>
        <button type="button" onClick={() => setAnchor(new Date())}>
          Today
        </button>
        <button type="button" onClick={() => shift(1)} aria-label="Next month">
          ›
        </button>
      </div>

      <div className="cal-grid">
        {WEEK.map((day) => (
          <div className="cal-weekday" key={day}>
            {day}
          </div>
        ))}

        {monthGrid(anchor).map((date) => {
          const key = dateKey(date);
          const items = byDay.get(key) ?? [];
          const shown = expanded === key ? items : items.slice(0, PER_DAY);

          return (
            <div
              key={key}
              className={`cal-day${date.getMonth() !== month ? " is-outside" : ""}${key === today ? " is-today" : ""}${over === key ? " is-over" : ""}`}
              onDragOver={(event) => {
                if (!dragId) return;
                event.preventDefault();
                setOver(key);
              }}
              onDrop={(event) => {
                event.preventDefault();
                drop(key);
              }}
            >
              <div className="cal-day-head">
                <span>{date.getDate()}</span>
                <button
                  type="button"
                  aria-label={`Add task on ${date.toDateString()}`}
                  onClick={() => openAddTask({ due_date: key })}
                >
                  +
                </button>
              </div>

              {shown.map(chip)}

              {items.length > shown.length ? (
                <button type="button" className="cal-more" onClick={() => setExpanded(key)}>
                  +{items.length - shown.length} more
                </button>
              ) : null}
            </div>
          );
        })}
      </div>

      <ul className="cal-agenda">
        {agenda.map((todo) => (
          <li key={todo.id}>
            <button type="button" onClick={() => onOpen(todo.id)}>
              <span>{todo.title}</span>
              <PriorityFlag value={todo.priority} />
              <DueChip todo={todo} />
            </button>
          </li>
        ))}
        {agenda.length === 0 ? <li className="kanban-empty">No upcoming due dates.</li> : null}
      </ul>

      {unscheduled.length ? (
        <div
          className={`cal-unscheduled${over === "none" ? " is-over" : ""}`}
          onDragOver={(event) => {
            if (!dragId) return;
            event.preventDefault();
            setOver("none");
          }}
          onDrop={(event) => {
            event.preventDefault();
            drop(null);
          }}
        >
          <h3>No due date ({unscheduled.length}) — drag onto a day to schedule</h3>
          <div>{unscheduled.slice(0, 40).map(chip)}</div>
        </div>
      ) : null}
    </div>
  );
}
