"use client";

import { Loader2 } from "lucide-react";
import { useFormStatus } from "react-dom";

/** Submit button for the "add member by email" form with a busy state. */
export function AddMemberButton() {
  const { pending } = useFormStatus();

  return (
    <button
      type="submit"
      className="inline-flex h-8 items-center justify-center gap-1.5 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:cursor-wait disabled:opacity-70"
      disabled={pending}
      aria-busy={pending}
    >
      {pending ? <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> : null}
      {pending ? "Adding…" : "Add member"}
    </button>
  );
}
