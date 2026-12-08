"use client";

/** The popup's files: add by button or drag and drop, download, remove. */
import { useState } from "react";

import { toast } from "@/components/Toaster";
import { addAttachment, deleteAttachment, readAttachment } from "@/lib/attachments";
import { flush, UNDO_MS } from "@/lib/sync";
import { formatBytes, MAX_ATTACHMENTS, type Attachment } from "@/lib/taskModel";

export function TaskAttachments({
  todoId,
  items,
  guest,
  onChange,
}: {
  todoId: string;
  items: Attachment[];
  guest: boolean;
  /** Receives an updater so files added one after another all survive. */
  onChange: (update: (current: Attachment[]) => Attachment[]) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);

  async function add(files: FileList | null) {
    if (!files?.length) return;
    setBusy(true);

    const room = MAX_ATTACHMENTS - items.length;

    if (files.length > room) {
      toast(`A task can hold ${MAX_ATTACHMENTS} files.`);
    }

    try {
      for (const file of Array.from(files).slice(0, Math.max(0, room))) {
        const result = await addAttachment(todoId, file, guest);

        if (result.attachment) {
          const added = result.attachment;
          onChange((current) => [...current, added]);
        } else if (result.error) {
          toast(result.error);
        }
      }

      // Sends the task first, then the files.
      void flush();
    } catch {
      toast("Could not read that file.");
    } finally {
      setBusy(false);
    }
  }

  async function download(item: Attachment) {
    try {
      const data = await readAttachment(todoId, item.id, guest);
      // Always saved, never rendered, so a hostile file cannot run in the app.
      const url = URL.createObjectURL(new Blob([data], { type: "application/octet-stream" }));
      const link = document.createElement("a");

      link.href = url;
      link.download = item.name;
      link.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not open that file.");
    }
  }

  function remove(item: Attachment) {
    onChange((current) => current.filter((other) => other.id !== item.id));

    // The bytes are only erased once the Undo window has passed.
    const timer = window.setTimeout(() => void deleteAttachment(todoId, item.id, guest), UNDO_MS);

    toast("Attachment removed", () => {
      window.clearTimeout(timer);
      onChange((current) => [...current, item]);
    });
  }

  return (
    <section
      className={`attachments${over ? " is-over" : ""}`}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        event.preventDefault();
        setOver(false);
        void add(event.dataTransfer.files);
      }}
    >
      <h3>Attachments</h3>

      <ul>
        {items.map((item) => (
          <li key={item.id}>
            <button type="button" className="attachment-name" onClick={() => void download(item)}>
              📎 {item.name}
            </button>
            <small>{formatBytes(item.size)}</small>
            <button
              type="button"
              className="attachment-remove"
              aria-label={`Remove ${item.name}`}
              onClick={() => remove(item)}
            >
              ×
            </button>
          </li>
        ))}
      </ul>

      <label className="attachment-add">
        <input
          type="file"
          multiple
          className="sr-only"
          disabled={busy}
          onChange={(event) => {
            void add(event.target.files);
            event.target.value = "";
          }}
        />
        {busy ? "Adding…" : "+ Add files or drop them here (10 MB each)"}
      </label>
    </section>
  );
}
