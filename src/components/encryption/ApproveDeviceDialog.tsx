"use client";

/**
 * Shown on a signed-in device when a new device asks for the keys. Approving
 * seals the key package to that device's own public key; the matching code
 * proves the request really came from the device in the user's hands (and
 * not from someone who slipped a request in on the server).
 */
import * as Dialog from "@radix-ui/react-dialog";
import { useEffect, useState } from "react";

import { approvalCode, approveDevice, denyDevice, type KeyRequest } from "@/lib/keys";

export function ApproveDeviceDialog({ request, onDone }: { request: KeyRequest; onDone: () => void }) {
  const [code, setCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void approvalCode(request.device_pub).then(setCode);
  }, [request.device_pub]);

  async function approve() {
    setBusy(true);
    setError(null);

    const result = await approveDevice(request);

    setBusy(false);

    if (result.error) {
      setError(result.error);
    } else {
      onDone();
    }
  }

  async function deny() {
    setBusy(true);
    await denyDevice(request);
    setBusy(false);
    onDone();
  }

  return (
    <Dialog.Root open onOpenChange={(open) => !open && onDone()}>
      <Dialog.Portal>
        <Dialog.Overlay className="task-modal-overlay" />
        <Dialog.Content className="palette unlock">
          <Dialog.Title className="unlock-title">Approve a new device?</Dialog.Title>
          <Dialog.Description className="unlock-text">
            <strong>{request.label || "A new device"}</strong> wants to open your tasks. Approve it only if you&apos;re
            signing in there right now and it shows this code:
          </Dialog.Description>

          <p className="approval-code">{code ?? "··· ···"}</p>

          {error ? (
            <p className="row-error" role="alert">
              {error}
            </p>
          ) : null}

          <div className="unlock-actions">
            <button type="button" className="btn-ghost btn-small" disabled={busy} onClick={() => void deny()}>
              Not me
            </button>
            <button type="button" className="btn-primary btn-small" disabled={busy || !code} onClick={() => void approve()}>
              {busy ? "Approving…" : "Approve"}
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
