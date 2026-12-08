"use server";

/**
 * Short-lived links to the private attachments bucket. The browser moves the
 * (already encrypted) bytes directly, so large files never pass through a
 * server action. Storage row level security decides who may touch what.
 */
import { requireOnboardedUser } from "@/lib/auth";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { isUuid } from "@/lib/utils";

const BUCKET = "attachments";

async function bucket() {
  await requireOnboardedUser();

  return (await createServerSupabaseClient()).storage.from(BUCKET);
}

function objectPath(todoId: string, id: string): string {
  if (!isUuid(todoId) || !isUuid(id)) {
    throw new Error("Invalid attachment.");
  }

  return `${todoId}/${id}`;
}

export async function attachmentUploadUrl(
  todoId: string,
  id: string,
): Promise<{ url: string | null; exists: boolean; error: string | null }> {
  const { data, error } = await (await bucket()).createSignedUploadUrl(objectPath(todoId, id));

  return {
    url: data?.signedUrl ?? null,
    // A retry after a lost response: the file is already there.
    exists: Boolean(error && /exists/i.test(error.message)),
    error: error?.message ?? null,
  };
}

export async function attachmentDownloadUrl(todoId: string, id: string): Promise<string | null> {
  const { data } = await (await bucket()).createSignedUrl(objectPath(todoId, id), 60);

  return data?.signedUrl ?? null;
}

export async function removeAttachmentObject(todoId: string, id: string): Promise<void> {
  await (await bucket()).remove([objectPath(todoId, id)]);
}
