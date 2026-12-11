"use client";

/**
 * Opens the account's end-to-end encrypted keys on a device that has never
 * held them: a passkey (one Face ID / fingerprint / Windows Hello prompt),
 * approval from a signed-in device, the recovery key, or — for accounts from
 * before passkeys — the old password. Dismissible: the app stays usable.
 */
import * as Dialog from "@radix-ui/react-dialog";
import { useEffect, useRef, useState, type FormEvent } from "react";

import { PasskeyError, passkeysAvailable } from "@/lib/passkeys";
import {
  requestDeviceApproval,
  startFresh,
  unlockWithPasskey,
  unlockWithPassword,
  unlockWithRecovery,
  type ApprovalRequest,
  type Keyring,
  type OrgContext,
  type UnlockResult,
} from "@/lib/keys";

type Mode = "choose" | "approve" | "recovery" | "password" | "fresh";

export function OpenTasksDialog({
  ctx,
  keyring,
  onClose,
  onOpened,
}: {
  ctx: OrgContext;
  keyring: Keyring;
  onClose: () => void;
  /** `waiting`: the keys are open but the organization key has not arrived. */
  onOpened: (waiting: boolean) => void;
}) {
  const [mode, setMode] = useState<Mode>("choose");
  const [secret, setSecret] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [canPasskey, setCanPasskey] = useState(false);
  const [code, setCode] = useState<string | null>(null);
  const approval = useRef<ApprovalRequest | null>(null);

  const ok = keyring.status === "ok" ? keyring : null;
  const hasPasskey = Boolean(ok?.wraps.some((wrap) => wrap.kind === "passkey"));
  const hasRecoveryKey = Boolean(ok?.wraps.some((wrap) => wrap.kind === "recovery"));
  const hasBackupCodes = Boolean(ok?.recovery);
  const hasRecovery = hasRecoveryKey || hasBackupCodes;
  const legacy = Boolean(ok?.legacy);
  const [confirmText, setConfirmText] = useState("");
  const confirmed = confirmText.trim().toUpperCase() === "START OVER";

  useEffect(() => {
    void passkeysAvailable().then(setCanPasskey);

    return () => approval.current?.cancel();
  }, []);

  function switchTo(next: Mode) {
    approval.current?.cancel();
    approval.current = null;
    setCode(null);
    setMode(next);
    setSecret("");
    setConfirmText("");
    setError(null);
  }

  function settle(result: UnlockResult) {
    if (result.waiting) {
      onOpened(true);
    } else if (result.error) {
      setError(result.error);
    } else {
      onOpened(false);
    }
  }

  async function run(action: () => Promise<UnlockResult>) {
    setBusy(true);
    setError(null);

    try {
      settle(await action());
    } catch (caught) {
      setError(
        caught instanceof PasskeyError || caught instanceof Error ? caught.message : "Something went wrong. Try again.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function startApproval() {
    switchTo("approve");
    setBusy(true);

    const started = await requestDeviceApproval(keyring, ctx);

    setBusy(false);

    if ("error" in started) {
      setError(started.error);
      return;
    }

    approval.current = started;
    setCode(started.code);

    const result = await started.result;

    if (approval.current !== started) {
      return; // cancelled or replaced
    }

    approval.current = null;

    if (result.error === null && !result.waiting) {
      onOpened(false);
    } else if (result.waiting) {
      onOpened(true);
    } else {
      setCode(null);
      setError(result.error);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();

    if (mode === "recovery") {
      void run(() => unlockWithRecovery(secret, keyring, ctx));
    } else if (mode === "password") {
      void run(() => unlockWithPassword(secret, ctx));
    } else if (mode === "fresh" && confirmed) {
      void run(() => startFresh(ctx));
    }
  }

  const titles: Record<Mode, string> = {
    choose: "Open your tasks on this device",
    approve: "Approve from another device",
    recovery: hasRecoveryKey ? "Use your recovery key" : "Use a backup code",
    password: "Use your Scrum Master password",
    fresh: "Start over with new keys?",
  };

  const descriptions: Record<Mode, string> = {
    choose: "Your tasks are end-to-end encrypted, so only your own devices can open them. Confirm it's you to add this one.",
    approve:
      "Open Scrum Master on a phone or computer where your tasks already show. It will ask to approve this device — check it shows the same code.",
    recovery: hasRecoveryKey
      ? "Enter the recovery key you saved — eight groups of four characters. Backup codes and recovery phrases from before work too."
      : "Enter one of the backup codes you saved when you joined, or your 24-word recovery phrase.",
    password:
      "The password you set when you joined — even if you usually sign in with Google. Enter it once; after that, add a passkey so you never need it again.",
    fresh: legacy
      ? "Try your password, a backup code or another signed-in device first. If none of them work: your old tasks are kept, locked. If you find your password or a backup code later, open them again from Account → Encryption. Everything you add from now on works normally."
      : "Only if every way in is gone: no signed-in device, no passkey and no recovery key. Your old tasks are kept, locked — if you find a way in later, open them again from Account → Encryption. Everything you add from now on works normally.",
  };

  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="task-modal-overlay" />
        <Dialog.Content className="palette unlock">
          <Dialog.Title className="unlock-title">{titles[mode]}</Dialog.Title>
          <Dialog.Description className="unlock-text">{descriptions[mode]}</Dialog.Description>

          {mode === "choose" ? (
            <div className="unlock-options">
              {hasPasskey && canPasskey ? (
                <button
                  type="button"
                  className="unlock-option unlock-option-primary"
                  disabled={busy}
                  onClick={() => void run(() => unlockWithPasskey(keyring, ctx))}
                >
                  <strong>{busy ? "Waiting for your passkey…" : "Use your passkey"}</strong>
                  <span>Face ID, fingerprint, Windows Hello or your phone</span>
                </button>
              ) : null}
              <button type="button" className="unlock-option" disabled={busy} onClick={() => void startApproval()}>
                <strong>Approve from another device</strong>
                <span>Any phone or computer where you&apos;re signed in</span>
              </button>
              {hasRecovery ? (
                <button type="button" className="unlock-option" disabled={busy} onClick={() => switchTo("recovery")}>
                  <strong>{hasRecoveryKey ? "Use your recovery key" : "Use a backup code"}</strong>
                  <span>
                    {hasRecoveryKey
                      ? "The key you saved when you set up encryption"
                      : "One of the codes you saved when you joined, or your recovery phrase"}
                  </span>
                </button>
              ) : null}
              {legacy ? (
                <button type="button" className="unlock-option" disabled={busy} onClick={() => switchTo("password")}>
                  <strong>Use your Scrum Master password</strong>
                  <span>The one you set when you joined, even if you sign in with Google</span>
                </button>
              ) : null}
            </div>
          ) : null}

          {mode === "approve" ? (
            <div className="approval-wait" aria-live="polite">
              {code ? (
                <>
                  <p className="approval-code">{code}</p>
                  <p className="unlock-text">Waiting for approval… This request expires in 10 minutes.</p>
                </>
              ) : busy ? (
                <p className="unlock-text">Starting…</p>
              ) : null}
            </div>
          ) : null}

          {mode === "recovery" || mode === "password" ? (
            <form id="unlock-form" onSubmit={submit}>
              <label className="field">
                <span>{mode === "recovery" ? (hasRecoveryKey ? "Recovery key" : "Backup code or recovery phrase") : "Password"}</span>
                <input
                  className="input"
                  type={mode === "password" ? "password" : "text"}
                  autoComplete={mode === "password" ? "current-password" : "off"}
                  spellCheck={false}
                  autoFocus
                  value={secret}
                  onChange={(event) => setSecret(event.target.value)}
                  required
                />
              </label>
            </form>
          ) : null}

          {mode === "fresh" ? (
            <form id="unlock-form" onSubmit={submit}>
              <label className="field">
                <span>Type START OVER to confirm</span>
                <input
                  className="input"
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  value={confirmText}
                  onChange={(event) => setConfirmText(event.target.value)}
                />
              </label>
            </form>
          ) : null}

          {error ? (
            <p className="row-error" role="alert">
              {error}
            </p>
          ) : null}

          <div className="unlock-actions">
            {mode === "choose" ? (
              <button type="button" className="unlock-link" onClick={() => switchTo("fresh")}>
                Lost every way in?
              </button>
            ) : (
              <button type="button" className="unlock-link" onClick={() => switchTo("choose")}>
                Back
              </button>
            )}
            <button type="button" className="btn-ghost btn-small" onClick={onClose}>
              Not now
            </button>
            {mode === "recovery" || mode === "password" ? (
              <button type="submit" form="unlock-form" className="btn-primary btn-small" disabled={busy}>
                {busy ? "Opening…" : "Open tasks"}
              </button>
            ) : null}
            {mode === "approve" && !code && !busy ? (
              <button type="button" className="btn-primary btn-small" onClick={() => void startApproval()}>
                Try again
              </button>
            ) : null}
            {mode === "fresh" ? (
              <button type="submit" form="unlock-form" className="btn-danger btn-small" disabled={busy || !confirmed}>
                {busy ? "Starting…" : "Start over"}
              </button>
            ) : null}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
