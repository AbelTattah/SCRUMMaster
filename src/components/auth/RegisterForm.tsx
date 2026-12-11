"use client";

/**
 * Registration step 1: name, email and password. The end-to-end encryption
 * keys are created on the device the first time the app opens — nothing to
 * set up or save here.
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

import { registerStepOne } from "@/app/actions/auth";
import { GoogleLink } from "@/components/auth/GoogleLink";
import { AuthLoading } from "@/components/AuthLoading";

export function RegisterForm({ notice, initialError }: { notice: string; initialError: string }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState(initialError);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();

    if (busy) {
      return;
    }

    if (name.trim().length === 0 || name.trim().length > 60) {
      setError("Enter your name (max 60 characters).");
      return;
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setError("Enter a valid email address.");
      return;
    }

    if (password.length < 8) {
      setError("Your password must be at least 8 characters.");
      return;
    }

    if (new TextEncoder().encode(password).length > 72) {
      setError("Your password is too long (max 72 characters).");
      return;
    }

    setBusy(true);
    setError("");

    try {
      const data = new FormData();
      data.set("name", name.trim());
      data.set("email", email);
      data.set("password", password);
      data.set("password_confirm", password);

      const result = await registerStepOne(data);

      if (result.error) {
        setError(result.error);
        setBusy(false);
        return;
      }

      router.push("/register/type");
    } catch {
      setError("Could not reach the server. Check your connection and try again.");
      setBusy(false);
    }
  }

  return (
    <>
      <h1 className="onb-title">Create your account</h1>

      {notice ? (
        <p className="onb-info" role="status">
          {notice}
        </p>
      ) : null}

      <GoogleLink />

      <div className="auth-divider">
        <span>or</span>
      </div>

      <form className="auth-form" onSubmit={submit}>
        <label className="field">
          <span>Your name</span>
          <input
            className="input"
            type="text"
            name="name"
            autoComplete="name"
            required
            maxLength={60}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>

        <label className="field">
          <span>Email</span>
          <input
            className="input"
            type="email"
            name="email"
            autoComplete="email"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
        </label>

        <label className="field auth-password-field">
          <span>Password (8 characters or more)</span>
          <input
            className="input"
            type={showPassword ? "text" : "password"}
            name="password"
            autoComplete="new-password"
            required
            minLength={8}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
          <button
            type="button"
            className="onb-show"
            aria-pressed={showPassword}
            onClick={() => setShowPassword((value) => !value)}
          >
            {showPassword ? "Hide" : "Show"}
          </button>
        </label>

        {error ? (
          <p className="auth-error" role="alert">
            {error}
          </p>
        ) : null}

        <AuthLoading active={busy} />

        <div className="onb-actions onb-actions--split">
          <p>
            Have an account? <Link href="/login">Sign in</Link>
          </p>
          <button className="onb-button" type="submit" disabled={busy}>
            {busy ? "Creating…" : "Continue"}
          </button>
        </div>
      </form>
    </>
  );
}
