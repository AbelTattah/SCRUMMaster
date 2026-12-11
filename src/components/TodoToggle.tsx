"use client";

import { useEffect, useState } from "react";

import { toast } from "@/components/Toaster";
import { toggleTodoLocal } from "@/lib/sync";

/**
 * The row checkbox — offline-first.
 *
 * The visual state flips **synchronously** with the click (local React
 * state), so it never snaps back while the encrypted write and background
 * push are in flight; the server round-trip only confirms what the local
 * mirror already shows. The prop keeps long-running state (external
 * changes, pulls) in sync afterwards.
 */
export function TodoToggle({
  todoId,
  completed,
  title,
}: {
  todoId: string;
  completed: boolean;
  title: string;
  returnTo?: string;
}) {
  const [checked, setChecked] = useState(completed);

  // The prop only changes when the stored task does (this click, an undo, a
  // pull), so it is always safe to adopt.
  useEffect(() => {
    setChecked(completed);
  }, [completed]);

  return (
    <form className="todo-toggle">
      <input type="hidden" name="id" value={todoId} />

      <input
        type="checkbox"
        className="todo-check"
        checked={checked}
        aria-label={`${checked ? "Mark as not completed" : "Mark as completed"}: ${title}`}
        onChange={(event) => {
          const next = event.currentTarget.checked;
          setChecked(next);

          void toggleTodoLocal(todoId, next)
            .then(() => {
              if (next) {
                toast("Task completed", () => void toggleTodoLocal(todoId, false));
              }
            })
            .catch(() => setChecked(!next));
        }}
      />
    </form>
  );
}
