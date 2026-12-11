"use client";

/**
 * Encryption bootstrap — non-blocking.
 *
 * The app renders immediately after sign-in. Key restoration, the org-key
 * handshake and the first sync all happen in the background from this device's
 * stored key package. If the keys cannot be restored (a new device after Google
 * sign-in, say) an unlock dialog asks for the password. It can be closed, and a
 * notice with an Unlock button stays until the keys are open.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";

import { UnlockDialog } from "@/components/UnlockDialog";
import { getAccountKeys, rememberCurrentAccount, type AccountIdentity } from "@/lib/accounts";
import {
  activateAccountKeys,
  fetchMaterial,
  isUnlocked,
  markUnlockSettled,
  provisionAndUnlock,
  restoreFromDevice,
  UNLOCK_EVENT,
  unlockWithPassword,
} from "@/lib/keys";
import { initSync, pullSprints, startSync, syncNow } from "@/lib/sync";

interface GateUser extends AccountIdentity {
  inOrg: boolean;
  hasPassword: boolean;
}

export function CryptoGate({ user, children }: { user: GateUser; children: ReactNode }) {
  const [notice, setNotice] = useState<string | null>(null);
  const [locked, setLocked] = useState(false);
  const [asking, setAsking] = useState(false);
  const startedRef = useRef(false);
  const ctx = { isOwner: user.isOwner, inOrg: user.inOrg };
  const identity: AccountIdentity = {
    id: user.id,
    email: user.email,
    name: user.name,
    avatarUrl: user.avatarUrl,
    orgName: user.orgName,
    isOwner: user.isOwner,
  };

  /** Save this account only once keys are actually unlocked on this device. */
  function remember() {
    void rememberCurrentAccount(identity);
  }

  // Adding a task while locked brings the dialog back.
  useEffect(() => {
    function onUnlockRequest() {
      if (!isUnlocked()) setAsking(true);
    }

    window.addEventListener(UNLOCK_EVENT, onUnlockRequest);

    return () => window.removeEventListener(UNLOCK_EVENT, onUnlockRequest);
  }, []);

  async function onUnlocked(waiting: boolean) {
    setAsking(false);
    setLocked(false);
    setNotice(waiting ? "Waiting for the organization key." : null);

    if (!waiting) {
      // Saved before anything else so an older key snapshot cannot replace
      // these keys on the next load.
      await rememberCurrentAccount(identity);
      void syncNow();
    }
  }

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

    const restore = async () => {
      try {
        // This device may already hold this account's keys from a previous
        // sign-in with a different method (e.g. email/password → Google via
        // Supabase automatic identity linking). Promote that saved snapshot to
        // the active slots before restoring, so the Google session unlocks the
        // same encrypted tasks without asking for a password again.
        const savedKeys = await getAccountKeys(user.id);
        if (savedKeys?.keys) {
          await activateAccountKeys(savedKeys);
        }

        if (await restoreFromDevice(ctx)) {
          setNotice(null);
          remember();
          void syncNow();
          return;
        }
      } catch (err) {
        if (err instanceof Error && err.message === "WAITING") {
          setNotice("Waiting for the organization key. Your tasks will appear once it arrives.");
          return;
        }
      }

      // A password handed over by the login form lets us finish the unlock
      // transparently — no second prompt, no reload loop. It is read once and
      // removed immediately.
      let pendingPassword: string | null = null;

      try {
        pendingPassword = sessionStorage.getItem("scrum-master.pending-unlock");
        sessionStorage.removeItem("scrum-master.pending-unlock");
      } catch {
        // ignore
      }

      if (pendingPassword) {
        try {
          const fetched = await fetchMaterial();
          const result = fetched.material?.salt
            ? await unlockWithPassword(pendingPassword, ctx)
            : await provisionAndUnlock(pendingPassword, ctx);

          if (!result.error || result.waiting) {
            setNotice(result.waiting ? "Waiting for the organization key." : null);
            if (!result.waiting) {
              remember();
            }
            void syncNow();
            return;
          }
        } catch {
          // Fall through to the non-blocking notice below.
        }
      }

      setNotice("Your encrypted tasks are locked on this device.");
      setLocked(true);
      setAsking(true);
    };

    void restore().finally(markUnlockSettled);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user.id, user.name, user.isOwner, user.inOrg]);

  return (
    <>
      {notice ? (
        <div className="gate-notice" role="status">
          <span>{notice}</span>
          {locked ? (
            <button type="button" className="gate-unlock" onClick={() => setAsking(true)}>
              Unlock
            </button>
          ) : null}
        </div>
      ) : null}
      {children}
      {asking ? (
        <UnlockDialog ctx={ctx} onClose={() => setAsking(false)} onUnlocked={onUnlocked} />
      ) : null}
    </>
  );
}
