"use client";

/**
 * Choose a new password from the emailed reset link. The encryption keys
 * don't depend on the password, so every task stays readable afterwards.
 * Accounts from before passkeys keep a copy of their keys locked with the
 * password: the new password is handed to the app shell, which re-locks that
 * copy with it once the keys are open on a device.
 */
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

import { resetPassword } from "@/app/actions/crypto";
import { AuthLoading } from "@/components/AuthLoading";

export function ResetPasswordForm({
  notice,
  initialError,
}: {
  notice: string;
  initialError: string;
}) {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState(initialError);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;

    if (password.length < 8) {
      setError("Your new password must be at least 8 characters.");
      return;
    }
    if (new TextEncoder().encode(password).length > 72) {
      setError("Your password is too long (max 72 characters).");
      return;
    }
    if (password !== confirm) {
      setError("The two new passwords do not match.");
      return;
    }

    setBusy(true);
    setError("");

    try {
      const result = await resetPassword({ password, confirm });

      if (result.error) {
        setError(result.error);
        setBusy(false);
        return;
      }

      try {
        sessionStorage.setItem("scrum-master.pending-unlock", password);
      } catch {
        // ignore
      }

      router.push("/?notice=Password%20updated.");
    } catch {
      setError("Could not reach the server. Check your connection and try again.");
      setBusy(false);
    }
  }

  return (
    <div className="auth-card">
      <div className="auth-brand">Scrum Master</div>
      <h1 className="auth-title">Choose a new password</h1>
      <p className="auth-sub">Set a password you will remember for next time.</p>

      {notice ? <p className="auth-note" role="status">{notice}</p> : null}
      {error ? <p className="auth-error" role="alert">{error}</p> : null}

      <form className="auth-form" onSubmit={submit}>
        <label className="field">
          <span>New password</span>
          <input
            className="input"
            type="password"
            name="password"
            autoComplete="new-password"
            minLength={8}
            required
            autoFocus
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
          <span className="field-hint">At least 8 characters.</span>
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

        <AuthLoading active={busy} />

        <button
          className="inline-flex w-full items-center justify-center rounded-full bg-[#21005D] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#2E0480] disabled:opacity-50"
          style={{ height: "38px", marginTop: "4px" }}
          type="submit"
          disabled={busy}
        >
          {busy ? "Saving..." : "Save password"}
        </button>
      </form>
    </div>
  );
}
