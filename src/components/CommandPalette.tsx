"use client";

/**
 * Ctrl/⌘+K: jump to any screen or task, or run a common action. Also owns the
 * app-wide keyboard shortcuts and the "?" cheat sheet that documents them.
 */
import * as Dialog from "@radix-ui/react-dialog";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { openAddTask } from "@/components/AddTask";
import { OPEN_TASK_EVENT, VIEW_EVENT, type ViewKey } from "@/components/TaskBoard";
import { decryptRows, visibleHomeRows } from "@/lib/sync";
import type { TeamTodo } from "@/lib/types";

const SHORTCUTS: [string, string][] = [
  ["Ctrl / ⌘ + K", "Search tasks and commands"],
  ["N", "New task"],
  ["/", "Search the task list"],
  ["1  2  3", "List, board, calendar"],
  ["?", "Show this help"],
  ["Esc", "Close the open panel"],
];

interface Command {
  id: string;
  label: string;
  hint: string;
  run: () => void;
}

function isTyping(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null;

  return Boolean(element?.closest?.("input, textarea, select, [contenteditable='true']"));
}

export function CommandPalette() {
  const router = useRouter();
  const pathname = usePathname();
  const [mode, setMode] = useState<"palette" | "help" | null>(null);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [tasks, setTasks] = useState<TeamTodo[]>([]);

  function newTask() {
    if (pathname === "/") {
      // Let the dialog hand focus back before the composer takes it.
      window.setTimeout(() => openAddTask(), 50);
    } else {
      router.push("/?add=1");
    }
  }

  function showView(view: ViewKey) {
    if (pathname === "/" || pathname === "/team") {
      window.dispatchEvent(new CustomEvent(VIEW_EVENT, { detail: view }));
      return;
    }

    try {
      localStorage.setItem("scrum-view", view);
    } catch {
      // ignore
    }
    router.push("/");
  }

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setMode((current) => (current === "palette" ? null : "palette"));
        return;
      }

      if (event.ctrlKey || event.metaKey || event.altKey || isTyping(event.target)) return;
      // Only modals block shortcuts — the cookie notice is a dialog too.
      if (document.querySelector(".task-modal, .palette, .modal-backdrop, [data-slot='dialog-content']")) return;

      const key = event.key.toLowerCase();

      if (key === "?") {
        event.preventDefault();
        setMode("help");
      } else if (key === "n") {
        event.preventDefault();
        newTask();
      } else if (key === "/") {
        const search = document.querySelector<HTMLInputElement>(".toolbar-search, .search input");
        if (search) {
          event.preventDefault();
          search.focus();
        }
      } else if (key === "1" || key === "2" || key === "3") {
        showView((["list", "board", "calendar"] as const)[Number(key) - 1]);
      }
    }

    window.addEventListener("keydown", onKeyDown);

    return () => window.removeEventListener("keydown", onKeyDown);
  });

  useEffect(() => {
    if (mode !== "palette") return;

    setQuery("");
    setActive(0);
    void visibleHomeRows()
      .then(decryptRows)
      .then(setTasks)
      .catch(() => setTasks([]));
  }, [mode]);

  const go = (href: string) => () => router.push(href);
  const commands: Command[] = [
    { id: "new", label: "New task", hint: "N", run: newTask },
    { id: "list", label: "Show list view", hint: "1", run: () => showView("list") },
    { id: "board", label: "Show board view", hint: "2", run: () => showView("board") },
    { id: "calendar", label: "Show calendar view", hint: "3", run: () => showView("calendar") },
    { id: "home", label: "Go to all tasks", hint: "Go", run: go("/") },
    { id: "today", label: "Go to today", hint: "Go", run: go("/?page=today") },
    { id: "calendar-page", label: "Go to calendar", hint: "Go", run: go("/calendar") },
    { id: "sprints", label: "Go to sprints", hint: "Go", run: go("/sprints") },
    { id: "reports", label: "Go to reports", hint: "Go", run: go("/reports") },
    { id: "settings", label: "Go to settings", hint: "Go", run: go("/settings") },
  ];

  const needle = query.trim().toLowerCase();
  const results: Command[] = [
    ...commands.filter((command) => command.label.toLowerCase().includes(needle)),
    ...(needle
      ? tasks
          .filter((task) => task.title.toLowerCase().includes(needle))
          .slice(0, 8)
          .map((task) => ({
            id: task.id,
            label: task.title,
            hint: task.completed ? "Done task" : "Task",
            run: () => {
              if (pathname === "/") {
                window.dispatchEvent(new CustomEvent(OPEN_TASK_EVENT, { detail: task.id }));
              } else {
                router.push(`/?task=${task.id}`);
              }
            },
          }))
      : []),
  ];

  const index = Math.min(active, Math.max(0, results.length - 1));

  function run(command: Command | undefined) {
    if (!command) return;
    setMode(null);
    command.run();
  }

  return (
    <Dialog.Root open={mode !== null} onOpenChange={(open) => !open && setMode(null)}>
      <Dialog.Portal>
        <Dialog.Overlay className="task-modal-overlay" />
        <Dialog.Content className="palette" aria-describedby={undefined}>
          {mode === "help" ? (
            <>
              <Dialog.Title className="palette-title">Keyboard shortcuts</Dialog.Title>
              <dl className="shortcut-list">
                {SHORTCUTS.map(([keys, text]) => (
                  <div key={keys}>
                    <dt>
                      <kbd>{keys}</kbd>
                    </dt>
                    <dd>{text}</dd>
                  </div>
                ))}
              </dl>
              <p className="add-task-hint">
                While adding a task: !urgent, !high, !medium or !low sets priority; ^today, ^fri or
                ^2026-12-31 sets the due date; #word adds a label.
              </p>
            </>
          ) : (
            <>
              <Dialog.Title className="sr-only">Search tasks and commands</Dialog.Title>
              <input
                className="palette-input"
                type="text"
                role="combobox"
                aria-expanded="true"
                aria-controls="palette-results"
                aria-activedescendant={results[index] ? `cmd-${results[index].id}` : undefined}
                aria-label="Search tasks and commands"
                placeholder="Search tasks or type a command…"
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setActive(0);
                }}
                onKeyDown={(event) => {
                  if (event.key === "ArrowDown") {
                    event.preventDefault();
                    setActive((index + 1) % Math.max(1, results.length));
                  } else if (event.key === "ArrowUp") {
                    event.preventDefault();
                    setActive((index - 1 + results.length) % Math.max(1, results.length));
                  } else if (event.key === "Enter") {
                    event.preventDefault();
                    run(results[index]);
                  }
                }}
              />

              <ul className="palette-results" id="palette-results" role="listbox">
                {results.map((command, position) => (
                  <li
                    key={command.id}
                    id={`cmd-${command.id}`}
                    role="option"
                    aria-selected={position === index}
                    ref={position === index ? (node) => node?.scrollIntoView({ block: "nearest" }) : undefined}
                    onMouseMove={() => setActive(position)}
                    onClick={() => run(command)}
                  >
                    <span>{command.label}</span>
                    <small>{command.hint}</small>
                  </li>
                ))}
                {results.length === 0 ? <li className="palette-none">Nothing found.</li> : null}
              </ul>
            </>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
