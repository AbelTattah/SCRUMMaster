"use client";

/**
 * Team page — hand a waiting member the organization key right away.
 *
 * This browser locks the organization key (which it holds once open) to the
 * member's public key and stores that grant; only the member's devices can
 * open it. The member's app checks back every few seconds and opens their
 * tasks as soon as it lands — no re-login needed. (Open apps also do this on
 * their own; the button is for doing it now.)
 */
import { useState } from "react";

import { grantMember } from "@/lib/keys";

export function ActivateMemberButton({
  memberId,
  memberName,
  pub,
}: {
  memberId: string;
  memberName: string;
  pub: string;
}) {
  const [state, setState] = useState<"idle" | "working" | "done" | "error">("idle");
  const [error, setError] = useState<string | null>(null);

  if (state === "done") {
    return (
      <span
        className="member-activate member-activate--done"
        title={`${memberName} can now open the organization's tasks`}
      >
        Activated
      </span>
    );
  }

  return (
    <button
      type="button"
      className={`member-activate${state === "error" ? " is-error" : ""}`}
      disabled={state === "working"}
      title={
        error ??
        `Share the organization key with ${memberName} so they can open tasks`
      }
      onClick={async () => {
        setState("working");
        setError(null);

        try {
          const result = await grantMember(memberId, pub);

          if (result.error) {
            setError(result.error);
            setState("error");
            return;
          }

          setState("done");
        } catch (err) {
          setError(err instanceof Error ? err.message : "Could not share the key.");
          setState("error");
        }
      }}
    >
      {state === "working" ? "Activating…" : state === "error" ? "Retry" : "Activate"}
    </button>
  );
}
