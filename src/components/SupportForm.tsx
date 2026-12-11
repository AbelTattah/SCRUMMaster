"use client";

import { useState, useTransition, type FormEvent } from "react";

import { submitSupportRequest } from "@/app/actions/support";
import { SUPPORT_LIMITS, SUPPORT_TOPICS } from "@/lib/support";

export function SupportForm({ name = "", email = "" }: { name?: string; email?: string }) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);

  // Submitted by hand rather than through `action`, which would clear the
  // fields even when the request is refused.
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (pending) {
      return;
    }

    const data = new FormData(event.currentTarget);
    setError(null);

    startTransition(async () => {
      try {
        const result = await submitSupportRequest(data);

        if (result.error) {
          setError(result.error);
        } else {
          setSentTo(String(data.get("email")));
        }
      } catch {
        setError("Could not reach the server. Check your connection and try again.");
      }
    });
  }

  if (sentTo) {
    return (
      <div role="status">
        <h2 className="card-title">Request sent</h2>
        <p className="card-sub">Thanks. We will reply to {sentTo}.</p>
        <button type="button" className="btn-ghost btn-small" onClick={() => setSentTo(null)}>
          Send another request
        </button>
      </div>
    );
  }

  return (
    <form className="stack-form" onSubmit={submit}>
      <div className="form-row">
        <label className="field">
          <span>Name</span>
          <input
            className="input"
            type="text"
            name="name"
            autoComplete="name"
            defaultValue={name}
            maxLength={SUPPORT_LIMITS.name}
            required
          />
        </label>

        <label className="field">
          <span>Email</span>
          <input
            className="input"
            type="email"
            name="email"
            autoComplete="email"
            defaultValue={email}
            maxLength={SUPPORT_LIMITS.email}
            required
          />
        </label>
      </div>

      <label className="field">
        <span>Topic</span>
        <select className="input" name="topic" defaultValue="" required>
          <option value="" disabled>
            Choose a topic
          </option>
          {Object.entries(SUPPORT_TOPICS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>

      <label className="field">
        <span>Subject</span>
        <input
          className="input"
          type="text"
          name="subject"
          maxLength={SUPPORT_LIMITS.subject}
          required
        />
      </label>

      <label className="field">
        <span>Message</span>
        <textarea
          className="input"
          name="message"
          rows={7}
          minLength={SUPPORT_LIMITS.minMessage}
          maxLength={SUPPORT_LIMITS.message}
          placeholder="What happened, and what did you expect to happen?"
          required
        />
      </label>

      <p className="hint-text">
        This message is not end-to-end encrypted. Leave out passwords, recovery keys and
        private task details.
      </p>

      <input type="text" name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" hidden />

      {error ? (
        <p className="hint-text" role="alert" style={{ color: "var(--danger-text)" }}>
          {error}
        </p>
      ) : null}

      <button type="submit" className="btn-primary btn-small" disabled={pending}>
        {pending ? "Sending…" : "Send request"}
      </button>
    </form>
  );
}
