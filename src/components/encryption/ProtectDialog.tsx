"use client";

/**
 * Shown once keys are open on a device and nothing else can open them: no
 * passkey and no recovery key. Without one, losing this device loses the
 * tasks. A passkey is the one-tap way; where passkeys can't unlock
 * encryption (some browsers, the desktop app), a recovery key instead.
 */
import * as Dialog from "@radix-ui/react-dialog";
import { useEffect, useState } from "react";

import { RecoveryKeyReveal } from "@/components/encryption/RecoveryKeyReveal";
import { setMeta } from "@/lib/localdb";
import { addPasskey, createRecoveryKey, type Keyring } from "@/lib/keys";
import { passkeysAvailable } from "@/lib/passkeys";

/** Device meta: until when "Not now" keeps the suggestion away. */
export const PROTECT_SNOOZE = "protect_snooze_until";
const SNOOZE_MS = 7 * 24 * 60 * 60_000;

type Step = "offer" | "passkey-added" | "recovery";

export function ProtectDialog({
  user,
  keyring,
  onClose,
}: {
  user: { id: string; email: string; name: string };
  keyring: Keyring;
  onClose: () => void;
}) {
  const [canPasskey, setCanPasskey] = useState<boolean | null>(null);
  const [step, setStep] = useState<Step>("offer");
  const [recoveryKey, setRecoveryKey] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void passkeysAvailable().then(setCanPasskey);
  }, []);

  function snooze() {
    void setMeta(PROTECT_SNOOZE, Date.now() + SNOOZE_MS);
    onClose();
  }

  async function passkey() {
    setBusy(true);
    setError(null);

    try {
      const result = await addPasskey(user, keyring.status === "ok" ? keyring.wraps : []);

      if (result.error) {
        setError(result.error);
      } else {
        setStep("passkey-added");
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The passkey could not be added.");
    } finally {
      setBusy(false);
    }
  }

  async function recovery() {
    setBusy(true);
    setError(null);

    try {
      const result = await createRecoveryKey();

      if (result.error || !result.key) {
        setError(result.error ?? "The recovery key could not be saved.");
      } else {
        setRecoveryKey(result.key);
        setSaved(false);
        setStep("recovery");
      }
    } catch {
      setError("The recovery key could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  const title =
    step === "passkey-added"
      ? "Passkey added"
      : step === "recovery"
        ? "Save your recovery key"
        : canPasskey === false
          ? "Save a recovery key"
          : "Add a passkey";

  const text =
    step === "passkey-added"
      ? "On a new phone or computer, your tasks now open with one Face ID, fingerprint or Windows Hello prompt. Want a backup for when no passkey is at hand?"
      : step === "recovery"
        ? "It's shown only now. It opens your tasks if you ever lose every device and passkey — keep it in a password manager or somewhere safe."
        : canPasskey === false
          ? "Your tasks are end-to-end encrypted: only your devices can open them, not even us. Right now only this device can. Save a recovery key so losing it doesn't mean losing your tasks."
          : "Your tasks are end-to-end encrypted: only your devices can open them, not even us. Add a passkey so a new device opens them with Face ID, your fingerprint or Windows Hello — no extra password.";

  return (
    <Dialog.Root open onOpenChange={(open) => !open && (step === "offer" ? snooze() : onClose())}>
      <Dialog.Portal>
        <Dialog.Overlay className="task-modal-overlay" />
        <Dialog.Content
          className="palette unlock"
          onInteractOutside={(event) => step === "recovery" && !saved && event.preventDefault()}
          onEscapeKeyDown={(event) => step === "recovery" && !saved && event.preventDefault()}
        >
          <Dialog.Title className="unlock-title">{title}</Dialog.Title>
          <Dialog.Description className="unlock-text">{text}</Dialog.Description>

          {step === "recovery" && recoveryKey ? (
            <>
              <RecoveryKeyReveal value={recoveryKey} email={user.email} />
              <label className="check-row">
                <input type="checkbox" checked={saved} onChange={(event) => setSaved(event.target.checked)} />
                <span>I saved my recovery key</span>
              </label>
            </>
          ) : null}

          {error ? (
            <p className="row-error" role="alert">
              {error}
            </p>
          ) : null}

          <div className="unlock-actions">
            {step === "offer" ? (
              <>
                {canPasskey ? (
                  <button type="button" className="unlock-link" disabled={busy} onClick={() => void recovery()}>
                    Use a recovery key instead
                  </button>
                ) : null}
                <button type="button" className="btn-ghost btn-small" disabled={busy} onClick={snooze}>
                  Not now
                </button>
                <button
                  type="button"
                  className="btn-primary btn-small"
                  disabled={busy || canPasskey === null}
                  onClick={() => void (canPasskey ? passkey() : recovery())}
                >
                  {busy ? "Waiting…" : canPasskey === false ? "Create recovery key" : "Add passkey"}
                </button>
              </>
            ) : null}

            {step === "passkey-added" ? (
              <>
                <button type="button" className="btn-ghost btn-small" disabled={busy} onClick={onClose}>
                  Done
                </button>
                <button type="button" className="btn-primary btn-small" disabled={busy} onClick={() => void recovery()}>
                  {busy ? "Creating…" : "Save a recovery key"}
                </button>
              </>
            ) : null}

            {step === "recovery" ? (
              <button type="button" className="btn-primary btn-small" disabled={!saved} onClick={onClose}>
                Done
              </button>
            ) : null}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
