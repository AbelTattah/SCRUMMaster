"use client";

/**
 * The task popup: a centred overlay (full screen on phones) holding every
 * field of one task — writing on the left, properties on the right. Changes save themselves — text on blur or close, picks
 * immediately — so there is no Save button to forget.
 */
import * as Dialog from "@radix-ui/react-dialog";
import { useEffect, useRef, useState } from "react";

import { TaskAttachments } from "@/components/TaskAttachments";
import { toast } from "@/components/Toaster";
import { localdb } from "@/lib/localdb";
import { patchTodoLocal } from "@/lib/sync";
import { deleteTasks, duplicateTask, moveToStatus } from "@/lib/taskActions";
import {
  addDays,
  dateKey,
  MAX_CHECKLIST,
  MAX_DESCRIPTION,
  MAX_ITEM,
  normalizeLabels,
  parseDetails,
  PRIORITIES,
  REPEATS,
  serializeDetails,
  STATUSES,
  statusOf,
  type StatusKey,
  type Repeat,
  type TaskDetails,
} from "@/lib/taskModel";
import type { Assignee, Sprint, TeamTodo } from "@/lib/types";

const PUBLIC_URL = process.env.NEXT_PUBLIC_SITE_URL?.startsWith("https://")
  ? process.env.NEXT_PUBLIC_SITE_URL.replace(/\/+$/, "")
  : "https://scrum-master-two.vercel.app";

interface Props {
  todo: TeamTodo;
  members: Assignee[];
  currentUserId: string;
  /** Creator or organization owner: may rename, schedule and delete. */
  canManage: boolean;
  canAssign: boolean;
  /** Opened by choosing "Blocked": put the caret in the reason. */
  focusBlocker?: boolean;
  onClose: () => void;
}

export function TaskModal({
  todo,
  members,
  currentUserId,
  canManage,
  canAssign,
  focusBlocker = false,
  onClose,
}: Props) {
  const [title, setTitle] = useState(todo.title);
  const [details, setDetails] = useState<TaskDetails>(() => parseDetails(todo.details));
  const [description, setDescription] = useState(details.description);
  const [blocker, setBlocker] = useState(todo.blocker ?? "");
  const [item, setItem] = useState("");
  const [label, setLabel] = useState("");
  const [saved, setSaved] = useState(false);
  const [sprints, setSprints] = useState<Sprint[]>([]);
  const blockerRef = useRef<HTMLTextAreaElement>(null);
  const detailsRef = useRef(details);
  const descriptionRef = useRef(description);
  detailsRef.current = details;
  descriptionRef.current = description;
  const titleRef = useRef<HTMLTextAreaElement>(null);

  // Adopt changes made elsewhere (undo, another view, a sync pull).
  useEffect(() => setTitle(todo.title), [todo.title]);
  useEffect(() => setBlocker(todo.blocker ?? ""), [todo.blocker]);
  useEffect(() => {
    const next = parseDetails(todo.details);
    setDetails(next);
    setDescription(next.description);
  }, [todo.details]);

  useEffect(() => {
    void localdb.sprints.toArray().then(setSprints);
  }, []);

  async function save(patch: Parameters<typeof patchTodoLocal>[1], display?: Parameters<typeof patchTodoLocal>[2]) {
    const result = await patchTodoLocal(todo.id, patch, display);

    if (result.error) {
      toast(result.error);
      return;
    }

    setSaved(true);
  }

  function saveDetails(next: TaskDetails) {
    detailsRef.current = next;
    setDetails(next);
    void save({ details: serializeDetails(next) });
  }

  async function copyLink() {
    // The desktop app serves itself locally; share the web address instead.
    const origin =
      window.location.hostname === "127.0.0.1" ? PUBLIC_URL : window.location.origin;
    const link = `${origin}/?task=${todo.id}`;

    try {
      await navigator.clipboard.writeText(link);
      toast(
        currentUserId === "guest"
          ? "Link copied. Guest tasks only open on this device."
          : "Link copied. People with access to this task can open it.",
      );
    } catch {
      window.prompt("Copy this task link:", link);
    }
  }

  function commitTitle() {
    const next = title.trim();

    if (!canManage || !next) {
      setTitle(todo.title);
    } else if (next !== todo.title) {
      void save({ title: next });
    }
  }

  function commitDescription() {
    if (description !== details.description) {
      saveDetails({ ...details, description });
    }
  }

  function commitBlocker() {
    if (blocker.trim() !== (todo.blocker ?? "")) {
      void save({ blocker: blocker.trim() || null });
    }
  }

  /** Escape and the close button can skip blur, so commit before leaving. */
  function close() {
    commitTitle();
    commitDescription();
    commitBlocker();
    onClose();
  }

  function addItem() {
    const text = item.trim();

    if (!text || details.checklist.length >= MAX_CHECKLIST) return;

    saveDetails({
      ...details,
      description,
      checklist: [...details.checklist, { id: crypto.randomUUID(), text, done: false }],
    });
    setItem("");
  }

  function addLabel() {
    if (!label.trim()) return;

    saveDetails({
      ...details,
      description,
      labels: normalizeLabels([...details.labels, ...label.split(",")]),
    });
    setLabel("");
  }

  function changeStatus(next: StatusKey) {
    if (next === "blocked") {
      blockerRef.current?.focus();
      return;
    }

    moveToStatus(todo, next);
  }

  function changeAssignee(id: string) {
    const member = members.find((entry) => entry.id === id) ?? null;

    void save(
      { assignee_id: id || null },
      { assignee_name: member?.name ?? null, assignee_avatar: member?.avatar_url ?? null },
    );
  }

  const status = statusOf(todo);
  const done = details.checklist.filter((entry) => entry.done).length;
  const today = new Date();

  return (
    <Dialog.Root open onOpenChange={(open) => !open && close()}>
      <Dialog.Portal>
        <Dialog.Overlay className="task-modal-overlay" />
        <Dialog.Content
          className="task-modal"
          aria-describedby={undefined}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            (focusBlocker ? blockerRef : titleRef).current?.focus();
          }}
        >
          <header className="task-modal-head">
            <Dialog.Title className="task-modal-kicker">Task details</Dialog.Title>
            <span className="task-modal-saved" role="status">
              {saved ? "✓ Saved" : ""}
            </span>
            <button type="button" className="task-modal-link" onClick={() => void copyLink()}>
              Copy link
            </button>
            <button type="button" className="task-modal-close" aria-label="Close" onClick={close}>
              ×
            </button>
          </header>

          <div className="task-modal-body">
            <div className="task-modal-main">
            <textarea
              ref={titleRef}
              className="task-modal-title"
              aria-label="Task title"
              rows={2}
              maxLength={200}
              value={title}
              readOnly={!canManage}
              onChange={(event) => setTitle(event.target.value)}
              onBlur={commitTitle}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  event.currentTarget.blur();
                }
              }}
            />

            <section>
              <h3>Description</h3>
              <textarea
                className="task-modal-text"
                aria-label="Description"
                rows={5}
                maxLength={MAX_DESCRIPTION}
                placeholder="Add context, acceptance criteria, links…"
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                onBlur={commitDescription}
              />
            </section>

            <section>
              <h3>
                Checklist
                {details.checklist.length ? (
                  <span className="task-modal-progress">
                    {done}/{details.checklist.length}
                    <progress value={done} max={details.checklist.length} aria-label="Checklist progress" />
                  </span>
                ) : null}
              </h3>

              <ul className="checklist">
                {details.checklist.map((entry) => (
                  <li key={entry.id}>
                    <label>
                      <input
                        type="checkbox"
                        checked={entry.done}
                        onChange={() =>
                          saveDetails({
                            ...details,
                            description,
                            checklist: details.checklist.map((other) =>
                              other.id === entry.id ? { ...other, done: !other.done } : other,
                            ),
                          })
                        }
                      />
                      <span className={entry.done ? "is-done" : ""}>{entry.text}</span>
                    </label>
                    <button
                      type="button"
                      aria-label={`Remove ${entry.text}`}
                      onClick={() =>
                        saveDetails({
                          ...details,
                          description,
                          checklist: details.checklist.filter((other) => other.id !== entry.id),
                        })
                      }
                    >
                      ×
                    </button>
                  </li>
                ))}
              </ul>

              <input
                className="checklist-add"
                type="text"
                value={item}
                maxLength={MAX_ITEM}
                placeholder="Add a step and press Enter"
                aria-label="Add checklist item"
                onChange={(event) => setItem(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    addItem();
                  }
                }}
              />
            </section>

            <TaskAttachments
              todoId={todo.id}
              items={details.attachments}
              guest={currentUserId === "guest"}
              onChange={(update) =>
                saveDetails({
                  ...detailsRef.current,
                  description: descriptionRef.current,
                  attachments: update(detailsRef.current.attachments),
                })
              }
            />

            {!todo.completed ? (
              <section>
                <h3>Blocker</h3>
                <textarea
                  ref={blockerRef}
                  className="task-modal-text"
                  aria-label="Blocker"
                  rows={2}
                  maxLength={500}
                  placeholder="What is stopping this task? Leave empty if nothing is."
                  value={blocker}
                  onChange={(event) => setBlocker(event.target.value)}
                  onBlur={commitBlocker}
                />
              </section>
            ) : null}
            </div>

            <aside className="task-modal-side" aria-label="Task properties">
            <div className="task-modal-fields">
              <label>
                <span>Status</span>
                <select value={status} onChange={(event) => changeStatus(event.target.value as StatusKey)}>
                  {STATUSES.map((entry) => (
                    <option key={entry.key} value={entry.key}>
                      {entry.label}
                    </option>
                  ))}
                </select>
              </label>

              <label>
                <span>Priority</span>
                <select
                  value={todo.priority ?? ""}
                  disabled={!canManage}
                  onChange={(event) => void save({ priority: Number(event.target.value) || null })}
                >
                  <option value="">None</option>
                  {PRIORITIES.map((entry) => (
                    <option key={entry.value} value={entry.value}>
                      {entry.label}
                    </option>
                  ))}
                </select>
              </label>

              <div className="task-modal-wide">
                <label>
                  <span>Due date</span>
                  <input
                    type="date"
                    value={todo.due_date ?? ""}
                    disabled={!canManage}
                    onChange={(event) => void save({ due_date: event.target.value || null })}
                  />
                </label>
                {canManage ? (
                  <div className="task-modal-shortcuts">
                    {[
                      { text: "Today", days: 0 },
                      { text: "Tomorrow", days: 1 },
                      { text: "Next week", days: 7 },
                    ].map((entry) => (
                      <button
                        type="button"
                        key={entry.text}
                        onClick={() => void save({ due_date: dateKey(addDays(today, entry.days)) })}
                      >
                        {entry.text}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>

              <label className="task-modal-wide">
                <span>Repeats</span>
                <select
                  value={details.repeat ?? ""}
                  disabled={!canManage}
                  onChange={(event) => {
                    const repeat = (event.target.value || undefined) as Repeat | undefined;
                    saveDetails({ ...details, repeat, repeatDay: undefined });
                    // A series needs a date to count from.
                    if (repeat && !todo.due_date) void save({ due_date: dateKey(today) });
                  }}
                >
                  <option value="">Never</option>
                  {REPEATS.map((entry) => (
                    <option key={entry.value} value={entry.value}>
                      {entry.label}
                    </option>
                  ))}
                </select>
                {details.repeat ? <small>Completing this task creates the next one.</small> : null}
              </label>

              <label>
                <span>Starts</span>
                <input
                  type="time"
                  value={todo.start_time?.slice(0, 5) ?? ""}
                  disabled={!canManage}
                  onChange={(event) => void save({ start_time: event.target.value || null })}
                />
              </label>
              <label>
                <span>Ends</span>
                <input
                  type="time"
                  value={todo.end_time?.slice(0, 5) ?? ""}
                  disabled={!canManage}
                  onChange={(event) => void save({ end_time: event.target.value || null })}
                />
              </label>

              {canAssign && canManage ? (
                <label>
                  <span>Assignee</span>
                  <select value={todo.assignee_id ?? ""} onChange={(event) => changeAssignee(event.target.value)}>
                    <option value="">Nobody yet</option>
                    {members
                      .filter((member) => member.id !== currentUserId)
                      .map((member) => (
                        <option key={member.id} value={member.id}>
                          {member.name}
                        </option>
                      ))}
                  </select>
                </label>
              ) : null}

              <label>
                <span>Sprint</span>
                <select
                  value={todo.sprint_id ?? ""}
                  disabled={!canManage}
                  onChange={(event) => void save({ sprint_id: event.target.value || null })}
                >
                  <option value="">Product backlog</option>
                  {sprints.map((sprint) => (
                    <option key={sprint.id} value={sprint.id}>
                      {sprint.name}
                    </option>
                  ))}
                </select>
              </label>

              <label>
                <span>Story points</span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  inputMode="numeric"
                  value={todo.story_points ?? ""}
                  disabled={!canManage}
                  onChange={(event) =>
                    void save({
                      story_points:
                        event.target.value === ""
                          ? null
                          : Math.min(100, Math.max(0, Math.round(Number(event.target.value)))),
                    })
                  }
                />
              </label>
            </div>

            <section>
              <h3>Labels</h3>
              <div className="task-modal-labels">
                {details.labels.map((entry) => (
                  <button
                    type="button"
                    className="label-chip"
                    key={entry}
                    aria-label={`Remove label ${entry}`}
                    onClick={() =>
                      saveDetails({ ...details, labels: details.labels.filter((other) => other !== entry) })
                    }
                  >
                    {entry} ×
                  </button>
                ))}
                <input
                  type="text"
                  value={label}
                  maxLength={60}
                  placeholder="Add label…"
                  aria-label="Add label"
                  onChange={(event) => setLabel(event.target.value)}
                  onBlur={addLabel}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      addLabel();
                    }
                  }}
                />
              </div>
            </section>
            </aside>
          </div>

          {canManage ? (
            <footer className="task-modal-foot">
              <button type="button" className="btn-ghost btn-small" onClick={() => void duplicateTask(todo)}>
                Duplicate
              </button>
              <button
                type="button"
                className="btn-danger btn-small"
                onClick={() => {
                  onClose();
                  void deleteTasks([todo]);
                }}
              >
                Delete task
              </button>
            </footer>
          ) : null}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
