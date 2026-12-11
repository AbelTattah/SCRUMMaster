"use client";

/**
 * Account → Encryption: the ways a new device can open the account's
 * end-to-end encrypted tasks — passkeys and the recovery key. Adding either
 * needs the keys open on this device (they are locked right here, in the
 * browser, before anything is sent).
 */
import { useEffect, useState } from "react";

import { RecoveryKeyReveal } from "@/components/encryption/RecoveryKeyReveal";
import { removeKeyWrap } from "@/app/actions/keyring";
import {
  addPasskey,
  contentKeyWhenReady,
  createRecoveryKey,
  isUnlocked,
  loadKeyring,
  openOlderTasks,
  openOlderTasksWithPasskey,
  type Keyring,
  type KeyWrap,
} from "@/lib/keys";
import { passkeysAvailable } from "@/lib/passkeys";

function added(date: string): string {
  return `Added ${new Date(date).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}`;
}

export function EncryptionSettings({ user }: { user: { id: string; email: string; name: string } }) {
  const [keyring, setKeyring] = useState<Keyring | null>(null);
  const [unlocked, setUnlocked] = useState<boolean | null>(null);
  const [canPasskey, setCanPasskey] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [recoveryKey, setRecoveryKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [older, setOlder] = useState("");
  const [olderNote, setOlderNote] = useState<string | null>(null);

  async function refresh() {
    setKeyring(await loadKeyring());
  }

  useEffect(() => {
    void refresh();
    void passkeysAvailable().then(setCanPasskey);
    void contentKeyWhenReady().then(() => setUnlocked(isUnlocked()));
  }, []);

  const wraps: KeyWrap[] = keyring?.status === "ok" ? keyring.wraps : [];
  const passkeys = wraps.filter((wrap) => wrap.kind === "passkey");
  const recovery = wraps.find((wrap) => wrap.kind === "recovery");

  async function onAddPasskey() {
    setBusy("passkey");
    setError(null);

    try {
      const result = await addPasskey(user, wraps);

      if (result.error) {
        setError(result.error);
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The passkey could not be added.");
    } finally {
      setBusy(null);
      void refresh();
    }
  }

  async function onRecovery() {
    setBusy("recovery");
    setError(null);
    setConfirming(null);

    try {
      const result = await createRecoveryKey();

      if (result.error || !result.key) {
        setError(result.error ?? "The recovery key could not be saved.");
      } else {
        setRecoveryKey(result.key);
      }
    } catch {
      setError("The recovery key could not be saved.");
    } finally {
      setBusy(null);
      void refresh();
    }
  }

  async function onRemove(id: string) {
    setBusy(id);
    setError(null);

    const result = await removeKeyWrap(id);

    setBusy(null);
    setConfirming(null);

    if (result.error) {
      setError(result.error);
    }

    void refresh();
  }

  async function onOpenOlder(withPasskey: boolean) {
    if (!keyring) {
      return;
    }

    setBusy(withPasskey ? "older-passkey" : "older");
    setError(null);
    setOlderNote(null);

    try {
      const result = withPasskey ? await openOlderTasksWithPasskey(keyring) : await openOlderTasks(older, keyring);

      if (result.error) {
        setError(result.error);
      } else {
        setOlder("");
        setOlderNote("Opened. Your older tasks are moving to your current keys and will show as they sync.");
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Those keys could not be opened.");
    } finally {
      setBusy(null);
    }
  }

  if (keyring?.status === "unavailable") {
    return <p className="enc-status">Encryption settings are unavailable right now. Check your connection.</p>;
  }

  const lastWayIn = wraps.length === 1;

  return (
    <div>
      <p className="enc-status">
        Your tasks are end-to-end encrypted: they&apos;re locked on your devices before they reach our servers, so
        only you — and teammates you share an organization with — can read them. Not even we can.
        {wraps.length === 0 && keyring
          ? " Right now only your signed-in devices can open them. Add a passkey or a recovery key so a lost device doesn't mean lost tasks."
          : null}
      </p>

      {unlocked === false ? (
        <p className="enc-status">Open your tasks on this device first to add a passkey or a recovery key.</p>
      ) : null}

      <h3 className="card-title">Passkeys</h3>
      {passkeys.length > 0 ? (
        <ul className="enc-list">
          {passkeys.map((wrap) => (
            <li className="enc-item" key={wrap.id}>
              <span>
                {wrap.label}
                <small>{added(wrap.created_at)}</small>
              </span>
              {confirming === wrap.id ? (
                <span className="enc-actions">
                  <button type="button" className="btn-ghost btn-small" onClick={() => setConfirming(null)}>
                    Keep
                  </button>
                  <button
                    type="button"
                    className="btn-danger btn-small"
                    disabled={busy === wrap.id}
                    onClick={() => void onRemove(wrap.id)}
                  >
                    {busy === wrap.id ? "Removing…" : "Remove"}
                  </button>
                </span>
              ) : (
                <button type="button" className="btn-ghost btn-small" onClick={() => setConfirming(wrap.id)}>
                  Remove
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="enc-status">
          {canPasskey
            ? "Open your tasks on a new device with Face ID, your fingerprint or Windows Hello."
            : "This browser can't use passkeys to unlock encryption. Use a recovery key, or approve new devices from this one."}
        </p>
      )}
      {confirming && lastWayIn ? (
        <p className="row-error" role="alert">
          This is your only way in besides your signed-in devices. Without it, losing them loses your tasks.
        </p>
      ) : null}
      {canPasskey ? (
        <div className="enc-actions" style={{ marginBottom: 20 }}>
          <button
            type="button"
            className="btn-primary btn-small"
            disabled={!unlocked || busy !== null}
            onClick={() => void onAddPasskey()}
          >
            {busy === "passkey" ? "Waiting for your passkey…" : "Add a passkey"}
          </button>
        </div>
      ) : null}

      <h3 className="card-title">Recovery key</h3>
      {recoveryKey ? (
        <>
          <p className="enc-status">
            Save it now — it won&apos;t be shown again. It opens your tasks if you ever lose every device and passkey.
          </p>
          <RecoveryKeyReveal value={recoveryKey} email={user.email} />
          <button type="button" className="btn-primary btn-small" onClick={() => setRecoveryKey(null)}>
            I saved it
          </button>
        </>
      ) : (
        <>
          <p className="enc-status">
            {recovery
              ? `Saved — ${added(recovery.created_at).toLowerCase()}. Making a new one stops the old one from working.`
              : "A key you keep somewhere safe, for when no device or passkey is at hand."}
          </p>
          <div className="enc-actions">
            {recovery && confirming === recovery.id ? (
              <>
                <button type="button" className="btn-ghost btn-small" onClick={() => setConfirming(null)}>
                  Keep
                </button>
                <button
                  type="button"
                  className="btn-danger btn-small"
                  disabled={busy !== null}
                  onClick={() => void onRemove(recovery.id)}
                >
                  {busy === recovery.id ? "Removing…" : "Remove"}
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className={recovery ? "btn-ghost btn-small" : "btn-primary btn-small"}
                  disabled={!unlocked || busy !== null}
                  onClick={() => void onRecovery()}
                >
                  {busy === "recovery" ? "Creating…" : recovery ? "Make a new one" : "Create recovery key"}
                </button>
                {recovery ? (
                  <button type="button" className="btn-ghost btn-small" onClick={() => setConfirming(recovery.id)}>
                    Remove
                  </button>
                ) : null}
              </>
            )}
          </div>
        </>
      )}

      {keyring?.status === "ok" && (keyring.archived || keyring.oldWraps.length > 0) ? (
        <>
          <h3 className="card-title" style={{ marginTop: 20 }}>
            Older tasks
          </h3>
          <p className="enc-status">
            Tasks saved before you started over are kept, locked. Open them with your old password, a backup code,
            your recovery phrase or your old recovery key, and they move to your current keys.
          </p>
          <form
            className="enc-actions"
            onSubmit={(event) => {
              event.preventDefault();
              void onOpenOlder(false);
            }}
          >
            <input
              className="input"
              type="password"
              autoComplete="off"
              spellCheck={false}
              placeholder="Old password, code or key"
              aria-label="Old password, backup code, recovery phrase or recovery key"
              value={older}
              onChange={(event) => setOlder(event.target.value)}
              style={{ flex: "1 1 220px" }}
            />
            <button type="submit" className="btn-primary btn-small" disabled={!unlocked || busy !== null || !older.trim()}>
              {busy === "older" ? "Opening…" : "Open older tasks"}
            </button>
            {canPasskey && keyring.oldWraps.some((wrap) => wrap.kind === "passkey") ? (
              <button
                type="button"
                className="btn-ghost btn-small"
                disabled={!unlocked || busy !== null}
                onClick={() => void onOpenOlder(true)}
              >
                {busy === "older-passkey" ? "Waiting for your passkey…" : "Use an old passkey"}
              </button>
            ) : null}
          </form>
          {olderNote ? (
            <p className="enc-status" role="status" style={{ marginTop: 8 }}>
              {olderNote}
            </p>
          ) : null}
        </>
      ) : null}

      {error ? (
        <p className="row-error" role="alert" style={{ marginTop: 12 }}>
          {error}
        </p>
      ) : null}
    </div>
  );
}
