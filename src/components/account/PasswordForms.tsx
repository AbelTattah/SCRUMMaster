"use client";

/**
 * Password section of the account screen. The password is only for signing
 * in: the end-to-end encryption keys never depend on it, so changing or
 * adding a password never affects which tasks can be read. Accounts from
 * before passkeys also keep a copy of their keys locked with the password;
 * it is re-locked with the new one, so the password keeps opening them.
 */
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

import { changePassword, setFirstPassword } from "@/app/actions/crypto";
import { keepPasswordCopyCurrent } from "@/lib/keys";

/** First password for an account that signed up without one. */
export function SetPasswordForm() {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();

    if (busy) {
      return;
    }

    if (password.length < 8) {
      setError("Your password must be at least 8 characters.");
      return;
    }

    if (password !== confirm) {
      setError("The two passwords do not match.");
      return;
    }

    setBusy(true);
    setError(null);

    try {
      const result = await setFirstPassword({ password, confirm });

      if (result.error) {
        setError(result.error);
        setBusy(false);
        return;
      }

      await keepPasswordCopyCurrent(password);

      // The page now shows the change-password form instead.
      router.refresh();
    } catch {
      setError("Could not reach the server. Check your connection and try again.");
      setBusy(false);
    }
  }

  return (
    <form className="stack-form" onSubmit={(event) => void submit(event)}>
      <div className="form-row">
        <label className="field">
          <span>New password</span>
          <input
            className="input"
            type="password"
            name="password"
            autoComplete="new-password"
            minLength={8}
            required
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </label>

        <label className="field">
          <span>Confirm new password</span>
          <input
            className="input"
            type="password"
            name="password_confirm"
            autoComplete="new-password"
            minLength={8}
            required
            value={confirm}
            onChange={(event) => setConfirm(event.target.value)}
          />
        </label>
      </div>

      {error ? (
        <p className="auth-error" role="alert">
          {error}
        </p>
      ) : null}

      <button className="btn-primary btn-small" type="submit" disabled={busy}>
        {busy ? "Setting…" : "Set password"}
      </button>
    </form>
  );
}

/** Change the password of an account that already has one. */
export function ChangePasswordForm() {
  const [current, setCurrent] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();

    if (busy) {
      return;
    }

    if (password.length < 8) {
      setError("Your new password must be at least 8 characters.");
      return;
    }

    if (password !== confirm) {
      setError("The two new passwords do not match.");
      return;
    }

    setBusy(true);
    setError(null);

    try {
      const result = await changePassword({ current, next: password, confirm });

      if (result.error) {
        setError(result.error);
        setBusy(false);
        return;
      }

      // If this fails (offline), the old password still opens the copy, and
      // the next password sign-in re-locks it.
      await keepPasswordCopyCurrent(password, current);

      setBusy(false);
      setDone(true);
      setCurrent("");
      setPassword("");
      setConfirm("");
    } catch {
      setError("Could not reach the server. Check your connection and try again.");
      setBusy(false);
    }
  }

  return (
    <form className="stack-form" onSubmit={(event) => void submit(event)}>
      <label className="field">
        <span>Current password</span>
        <input
          className="input"
          type="password"
          name="current_password"
          autoComplete="current-password"
          required
          value={current}
          onChange={(event) => setCurrent(event.target.value)}
        />
      </label>

      <div className="form-row">
        <label className="field">
          <span>New password</span>
          <input
            className="input"
            type="password"
            name="password"
            autoComplete="new-password"
            minLength={8}
            required
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </label>

        <label className="field">
          <span>Confirm new password</span>
          <input
            className="input"
            type="password"
            name="password_confirm"
            autoComplete="new-password"
            minLength={8}
            required
            value={confirm}
            onChange={(event) => setConfirm(event.target.value)}
          />
        </label>
      </div>

      {error ? (
        <p className="auth-error" role="alert">
          {error}
        </p>
      ) : null}

      {done ? (
        <p className="auth-note" role="status">
          Password changed.
        </p>
      ) : null}

      <button className="btn-primary btn-small" type="submit" disabled={busy}>
        {busy ? "Changing…" : "Change password"}
      </button>
    </form>
  );
}
