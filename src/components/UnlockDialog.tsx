"use client";

/**
 * Enter the password (or a backup code) that opens this account's encrypted
 * tasks on this device. Needed when sign-in did not carry a password, e.g.
 * Google on a new browser. Dismissible: the rest of the app stays usable.
 */
import * as Dialog from "@radix-ui/react-dialog";
import { useEffect, useState, type FormEvent } from "react";

import {
  fetchMaterial,
  openWithRecoveryCode,
  persistNewAccount,
  provisionAndUnlock,
  restoreFromDevice,
  unlockWithPassword,
  type MaterialFetch,
  type OrgContext,
} from "@/lib/keys";

export function UnlockDialog({
  ctx,
  onClose,
  onUnlocked,
}: {
  ctx: OrgContext;
  onClose: () => void;
  /** `waiting`: the keys are open but the organization key has not arrived. */
  onUnlocked: (waiting: boolean) => void;
}) {
  const [fetched, setFetched] = useState<MaterialFetch | null>(null);
  const [useCode, setUseCode] = useState(false);
  const [secret, setSecret] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void fetchMaterial().then(setFetched);
  }, []);

  const material = fetched?.material;
  /** The server says this account has never had keys: choose a password now. */
  const creating = fetched?.source === "server" && !material?.salt;
  const unreachable = fetched?.source === "none";

  async function unlockWithCode() {
    if (!material?.salt) {
      throw new Error("No recovery data on file for this account.");
    }

    const opened = await openWithRecoveryCode(secret, {
      salt: material.salt,
      recovery: material.recovery ?? "",
    });

    await persistNewAccount({ salt: material.salt, pub: material.pub ?? "", pkg: opened.pkg });
    await fetchMaterial();

    if (!(await restoreFromDevice(ctx))) {
      throw new Error("Could not open your tasks with that code.");
    }

    return { error: null };
  }

  async function submit(event: FormEvent) {
    event.preventDefault();

    if (creating && secret !== confirm) {
      setError("The two passwords do not match.");
      return;
    }

    setBusy(true);
    setError(null);

    try {
      const result = useCode
        ? await unlockWithCode()
        : creating
          ? await provisionAndUnlock(secret, ctx)
          : await unlockWithPassword(secret, ctx);

      if ("waiting" in result && result.waiting) {
        onUnlocked(true);
      } else if (result.error) {
        setError(result.error);
      } else {
        onUnlocked(false);
      }
    } catch (caught) {
      if (caught instanceof Error && caught.message === "WAITING") {
        onUnlocked(true);
      } else {
        setError(caught instanceof Error ? caught.message : "Something went wrong. Try again.");
      }
    } finally {
      setBusy(false);
    }
  }

  const title = creating ? "Set your encryption password" : "Unlock your tasks";

  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="task-modal-overlay" />
        <Dialog.Content className="palette unlock">
          <Dialog.Title className="unlock-title">{title}</Dialog.Title>
          <Dialog.Description className="unlock-text">
            {creating
              ? material?.has_password
                ? "Enter your account password twice. Your task text is encrypted with it, and only you can read it."
                : "Choose a password. Your task text is encrypted with it, and only you can read it."
              : "Your task text is encrypted, and this device does not have the key yet. You only need to do this once."}
          </Dialog.Description>

          {unreachable ? (
            <p className="row-error" role="alert">
              Connect to the internet to unlock this device.
            </p>
          ) : (
            <form onSubmit={(event) => void submit(event)}>
              <label className="field">
                <span>{useCode ? "Backup code or recovery phrase" : "Password"}</span>
                <input
                  className="input"
                  type={useCode ? "text" : "password"}
                  autoComplete={useCode ? "off" : creating ? "new-password" : "current-password"}
                  value={secret}
                  onChange={(event) => setSecret(event.target.value)}
                  required
                />
              </label>

              {creating ? (
                <label className="field">
                  <span>Repeat password</span>
                  <input
                    className="input"
                    type="password"
                    autoComplete="new-password"
                    value={confirm}
                    onChange={(event) => setConfirm(event.target.value)}
                    required
                  />
                </label>
              ) : null}

              {error ? (
                <p className="row-error" role="alert">
                  {error}
                </p>
              ) : null}

              <div className="unlock-actions">
                {!creating && material?.recovery ? (
                  <button
                    type="button"
                    className="unlock-link"
                    onClick={() => {
                      setUseCode(!useCode);
                      setSecret("");
                      setError(null);
                    }}
                  >
                    {useCode ? "Use password instead" : "Use a backup code"}
                  </button>
                ) : null}
                <button type="button" className="btn-ghost btn-small" onClick={onClose}>
                  Not now
                </button>
                <button type="submit" className="btn-primary btn-small" disabled={busy || !fetched}>
                  {busy ? "Unlocking…" : creating ? "Save password" : "Unlock"}
                </button>
              </div>
            </form>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
