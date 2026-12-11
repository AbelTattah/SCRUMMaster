"use client";

/**
 * Encryption bootstrap — end-to-end encrypted, non-blocking.
 *
 * The app renders immediately after sign-in; the keys open in the background:
 *   1. this device's copy (silent, works offline);
 *   2. a brand-new account creates its keys right here;
 *   3. a password sign-in of a password-era account opens its old wrap;
 *   4. otherwise a dialog: passkey (one biometric prompt), approve from a
 *      signed-in device, or the recovery key.
 * Once open, this device approves other devices that ask, and suggests a
 * passkey when the account has no way in besides this device.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";

import { ApproveDeviceDialog } from "@/components/encryption/ApproveDeviceDialog";
import { OpenTasksDialog } from "@/components/encryption/OpenTasksDialog";
import { ProtectDialog, PROTECT_SNOOZE } from "@/components/encryption/ProtectDialog";
import { listKeyRequests, type KeyRequest } from "@/app/actions/keyring";
import { getAccountKeys, rememberCurrentAccount, type AccountIdentity } from "@/lib/accounts";
import { getMeta } from "@/lib/localdb";
import {
  activateAccountKeys,
  createAccountKeys,
  DeviceKeysError,
  isUnlocked,
  keepPasswordCopyCurrent,
  loadKeyring,
  markUnlockSettled,
  publishDeviceIdentity,
  restoreFromDevice,
  retryOrgKey,
  UNLOCK_EVENT,
  unlockWithPassword,
  type Keyring,
} from "@/lib/keys";
import { initSync, pullSprints, startSync, syncNow } from "@/lib/sync";

interface GateUser extends AccountIdentity {
  inOrg: boolean;
  orgId: string | null;
  hasPassword: boolean;
}

const PENDING_PASSWORD = "scrum-master.pending-unlock";
const WAITING_NOTICE =
  "Waiting for a teammate to open Scrum Master and share your team's key. Your tasks will appear then.";
const REQUEST_POLL_MS = 10_000;
const WAITING_POLL_MS = 15_000;

/** "locked": needs passkey / approval / recovery; "unavailable": could not reach the account. */
type Locked = "locked" | "unavailable" | null;

export function CryptoGate({ user, children }: { user: GateUser; children: ReactNode }) {
  const [notice, setNotice] = useState<string | null>(null);
  const [locked, setLocked] = useState<Locked>(null);
  const [keyring, setKeyring] = useState<Keyring | null>(null);
  const [asking, setAsking] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [unlocked, setUnlocked] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [protecting, setProtecting] = useState(false);
  const [request, setRequest] = useState<KeyRequest | null>(null);
  const startedRef = useRef(false);
  const lockedRef = useRef<Locked>(null);
  const handledRequests = useRef(new Set<string>());
  /** The sign-in (or reset) password, kept only to re-lock a stale password copy. */
  const pendingRef = useRef<string | null>(null);
  const ctx = { isOwner: user.isOwner, inOrg: user.inOrg, orgId: user.orgId, userId: user.id };
  const identity: AccountIdentity = {
    id: user.id,
    email: user.email,
    name: user.name,
    avatarUrl: user.avatarUrl,
    orgName: user.orgName,
    isOwner: user.isOwner,
  };

  function lock(state: Locked, message: string | null) {
    lockedRef.current = state;
    setLocked(state);
    setNotice(message);
  }

  /** Suggest a passkey when nothing but this device can open the keys. */
  async function maybeProtect() {
    const current = await loadKeyring();

    if (current.status !== "ok" || current.limited || current.wraps.length > 0) {
      return;
    }

    const snoozed = (await getMeta<number>(PROTECT_SNOOZE)) ?? 0;

    if (snoozed < Date.now()) {
      setKeyring(current);
      setProtecting(true);
    }
  }

  /**
   * Keys are open. The account is remembered (only once keys are actually
   * unlocked on this device) before syncing, so an older key snapshot cannot
   * replace these keys on the next load.
   */
  async function opened(isWaiting: boolean) {
    lock(null, isWaiting ? WAITING_NOTICE : null);
    setAsking(false);
    setWaiting(isWaiting);
    setUnlocked(!isWaiting);
    // Teammates can only grant the team key to a published public key.
    void publishDeviceIdentity();

    if (isWaiting) {
      return;
    }

    await rememberCurrentAccount(identity);
    void syncNow();
    void maybeProtect();

    // Password-era accounts: after a password change or reset, re-lock the
    // password copy with the password just used (the server verifies it), so
    // the password keeps opening the tasks on new devices.
    const password = pendingRef.current;
    pendingRef.current = null;

    if (password) {
      void keepPasswordCopyCurrent(password);
    }
  }

  async function showDialog(current: Keyring) {
    setKeyring(current);
    lock("locked", "Your tasks are encrypted. Confirm it's you to open them on this device.");
    setAsking(true);
  }

  /** Decide how this device opens the keys. Returns once open or a dialog is up. */
  async function openWithAccount(pendingPassword: string | null) {
    let current = await loadKeyring();

    if (current.status !== "ok") {
      lock("unavailable", "Could not reach your account. Check your connection.");
      return;
    }

    // A brand-new account: its keys are made on this device.
    if (current.fresh) {
      const created = await createAccountKeys(ctx);

      if (!created.error || created.waiting) {
        await opened(Boolean(created.waiting));
        return;
      }

      if (!created.exists) {
        lock("unavailable", created.error);
        return;
      }

      // Another device made them a moment ago — open them from there.
      current = await loadKeyring();

      if (current.status !== "ok") {
        lock("unavailable", "Could not reach your account. Check your connection.");
        return;
      }
    }

    // A password sign-in of a password-era account: open the old wrap with it.
    if (current.legacy && pendingPassword) {
      try {
        const result = await unlockWithPassword(pendingPassword, ctx);

        if (!result.error || result.waiting) {
          pendingRef.current = null; // the copy already opens with it
          await opened(Boolean(result.waiting));
          return;
        }
      } catch {
        // Fall through to the dialog.
      }
    }

    await showDialog(current);
  }

  /** This device's copy first, then the account. */
  async function restore(pendingPassword: string | null) {
    try {
      if (await restoreFromDevice(ctx)) {
        await opened(false);
        return;
      }
    } catch (err) {
      if (err instanceof DeviceKeysError) {
        // The device has the keys: never offer the open dialog (and its
        // start-over) for a temporary problem.
        lock("unavailable", err.message);
        return;
      }

      if (err instanceof Error && err.message === "WAITING") {
        await opened(true);
        return;
      }
    }

    await openWithAccount(pendingPassword);
  }

  async function retry() {
    setRetrying(true);
    try {
      await restore(null);
    } finally {
      setRetrying(false);
    }
  }

  // Adding a task while locked brings the dialog back (or retries).
  useEffect(() => {
    function onUnlockRequest() {
      if (isUnlocked()) return;

      if (lockedRef.current === "locked") {
        setAsking(true);
      } else if (lockedRef.current === "unavailable") {
        void retry();
      }
    }

    window.addEventListener(UNLOCK_EVENT, onUnlockRequest);

    return () => window.removeEventListener(UNLOCK_EVENT, onUnlockRequest);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // While open: approve new devices that ask for the keys.
  useEffect(() => {
    if (!unlocked) {
      return;
    }

    let stopped = false;

    async function check() {
      if (stopped || document.visibilityState !== "visible") {
        return;
      }

      const pending = (await listKeyRequests()).filter((item) => !handledRequests.current.has(item.id));

      if (!stopped && pending.length > 0) {
        setRequest((shown) => shown ?? pending[0]);
      }
    }

    void check();
    const timer = window.setInterval(() => void check(), REQUEST_POLL_MS);
    const onVisible = () => void check();
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      stopped = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [unlocked]);

  // Waiting for the organization key: check back until a teammate shares it.
  useEffect(() => {
    if (!waiting) {
      return;
    }

    const timer = window.setInterval(() => {
      void retryOrgKey(ctx).then((result) => {
        if (!result.error) {
          void opened(false);
        }
      });
    }, WAITING_POLL_MS);

    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waiting]);

  useEffect(() => {
    if (startedRef.current) {
      return;
    }
    startedRef.current = true;

    if (user.id !== "guest") {
      try {
        document.cookie = "scrum-guest=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT";
        localStorage.removeItem("scrum-guest");
      } catch {
        // ignore
      }
    }

    initSync({ id: user.id, name: user.name, isOwner: user.isOwner, inOrg: user.inOrg });
    startSync();
    void pullSprints();

    // The password the sign-in form handed over (password-era accounts only):
    // read once and removed right away, whether or not it is needed.
    let pendingPassword: string | null = null;

    try {
      pendingPassword = sessionStorage.getItem(PENDING_PASSWORD);
      sessionStorage.removeItem(PENDING_PASSWORD);
    } catch {
      // ignore
    }

    pendingRef.current = pendingPassword;
    // Kept only while the keys are being opened.
    window.setTimeout(() => {
      pendingRef.current = null;
    }, 15 * 60_000);

    const start = async () => {
      try {
        // This device may already hold this account's keys from a previous
        // sign-in with a different method. Promote that saved snapshot to the
        // active slots before restoring.
        const savedKeys = await getAccountKeys(user.id);
        if (savedKeys?.keys) {
          await activateAccountKeys(savedKeys);
        }
      } catch {
        // fall through to the restore
      }

      await restore(pendingPassword);
    };

    void start().finally(markUnlockSettled);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user.id, user.name, user.isOwner, user.inOrg]);

  return (
    <>
      {notice ? (
        <div className="gate-notice" role="status">
          <span>{notice}</span>
          {locked === "locked" ? (
            <button type="button" className="gate-unlock" onClick={() => setAsking(true)}>
              Open
            </button>
          ) : locked === "unavailable" ? (
            <button type="button" className="gate-unlock" disabled={retrying} onClick={() => void retry()}>
              {retrying ? "Trying…" : "Try again"}
            </button>
          ) : null}
        </div>
      ) : null}
      {children}
      {asking && keyring ? (
        <OpenTasksDialog
          ctx={ctx}
          keyring={keyring}
          onClose={() => setAsking(false)}
          onOpened={(isWaiting) => void opened(isWaiting)}
        />
      ) : null}
      {request ? (
        <ApproveDeviceDialog
          request={request}
          onDone={() => {
            handledRequests.current.add(request.id);
            setRequest(null);
          }}
        />
      ) : null}
      {protecting && !request && keyring ? (
        <ProtectDialog
          user={{ id: user.id, email: user.email, name: user.name }}
          keyring={keyring}
          onClose={() => setProtecting(false)}
        />
      ) : null}
    </>
  );
}
