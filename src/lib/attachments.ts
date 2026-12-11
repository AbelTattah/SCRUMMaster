/**
 * Offline-first attachments: encrypt → keep on this device → upload when a
 * connection allows. Guests keep their files on the device only.
 */
import {
  attachmentDownloadUrl,
  attachmentUploadUrl,
  removeAttachmentObject,
} from "@/app/actions/attachments";
import { activeTeam, contentKey, keyForTeam, keys, readingKeys } from "@/lib/keys";
import { localdb } from "@/lib/localdb";
import { MAX_ATTACHMENT_BYTES, type Attachment } from "@/lib/taskModel";

const IV_BYTES = 12;

export async function encryptFile(key: CryptoKey, data: ArrayBuffer): Promise<ArrayBuffer> {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const sealed = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, data);
  const out = new Uint8Array(IV_BYTES + sealed.byteLength);

  out.set(iv);
  out.set(new Uint8Array(sealed), IV_BYTES);

  return out.buffer;
}

export function decryptFile(key: CryptoKey, data: ArrayBuffer): Promise<ArrayBuffer> {
  return crypto.subtle.decrypt(
    { name: "AES-GCM", iv: data.slice(0, IV_BYTES) },
    key,
    data.slice(IV_BYTES),
  );
}

/** Store a file for a task. The caller records the returned entry on it. */
export async function addAttachment(
  todoId: string,
  file: File,
  guest: boolean,
): Promise<{ attachment?: Attachment; error?: string }> {
  if (file.size > MAX_ATTACHMENT_BYTES) {
    return { error: `“${file.name}” is over the 10 MB limit.` };
  }

  // The task's own team key, so every teammate who can open the task can
  // open its files.
  const task = await localdb.todos.get(todoId);
  const key = keyForTeam(task?.organization_id ?? activeTeam());

  if (!guest && !key) {
    return {
      error: task?.organization_id && contentKey()
        ? "This task belongs to another of your teams, and its key has not reached this device yet."
        : "Your tasks are still opening. Try again in a moment.",
    };
  }

  const bytes = await file.arrayBuffer();
  const id = crypto.randomUUID();

  await localdb.files.put({
    id,
    todo_id: todoId,
    data: guest ? bytes : await encryptFile(key!, bytes),
    pending: guest ? 0 : 1,
  });

  return {
    attachment: { id, name: file.name.slice(0, 200), type: file.type, size: file.size },
  };
}

let uploading = false;

/** Send every file still waiting. Failures stay queued for the next sync. */
export async function flushUploads(): Promise<void> {
  if (uploading) return;
  uploading = true;

  try {
    for (const file of await localdb.files.where("pending").equals(1).toArray()) {
      const target = await attachmentUploadUrl(file.todo_id, file.id);

      if (!target.exists) {
        if (!target.url) continue;

        const response = await fetch(target.url, {
          method: "PUT",
          headers: { "content-type": "application/octet-stream" },
          body: file.data,
        });

        if (!response.ok) continue;
      }

      await localdb.files.update(file.id, { pending: 0 });
    }
  } catch {
    // offline — try again on the next sync
  } finally {
    uploading = false;
  }
}

/** The file's plain bytes: from this device if present, otherwise the server. */
export async function readAttachment(
  todoId: string,
  id: string,
  guest: boolean,
): Promise<ArrayBuffer> {
  let data = (await localdb.files.get(id))?.data;

  if (!data) {
    const url = guest ? null : await attachmentDownloadUrl(todoId, id);
    const response = url ? await fetch(url) : null;

    if (!response?.ok) {
      throw new Error("This file is not available yet. It may still be uploading.");
    }

    data = await response.arrayBuffer();
    await localdb.files.put({ id, todo_id: todoId, data, pending: 0 });
  }

  if (guest) return data;

  const session = keys();

  if (!session) {
    throw new Error("Your tasks are still opening. Try again in a moment.");
  }

  // The active team's key; the personal key (attached while the account was
  // personal); the user's other teams' keys; then keys from before a
  // "start over" the user opened again.
  const candidates = readingKeys();

  for (const key of candidates) {
    try {
      return await decryptFile(key, data);
    } catch {
      // try the next key
    }
  }

  throw new Error("This file was encrypted with keys this device doesn't have.");
}

export async function deleteAttachment(todoId: string, id: string, guest: boolean): Promise<void> {
  await localdb.files.delete(id);

  if (!guest) {
    await removeAttachmentObject(todoId, id).catch(() => undefined);
  }
}
