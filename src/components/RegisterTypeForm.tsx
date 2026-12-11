"use client";

/**
 * Registration step 2: account type. Encryption needs no setup here — the
 * keys are created on the device when the app first opens.
 */
import { ChevronDown } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type FormEvent, type ReactNode } from "react";

import { completeRegistration } from "@/app/actions/auth";
import { AuthLoading } from "@/components/AuthLoading";

type AccountType = "personal" | "organization";
type SectionId = "type";

const TYPES: { id: AccountType; name: string; detail: string }[] = [
  { id: "personal", name: "Personal", detail: "A private task list, just for you" },
  { id: "organization", name: "Organization", detail: "Invite your team and share tasks" },
];

function Section({
  number,
  title,
  open,
  complete,
  onOpen,
  children,
}: {
  number: number;
  title: string;
  open: boolean;
  complete: boolean;
  onOpen: () => void;
  children: ReactNode;
}) {
  return (
    <section className={`onb-section${open ? " is-open" : ""}`}>
      <button type="button" className="onb-section-head" aria-expanded={open} onClick={onOpen}>
        <span className="onb-number">{number}</span>
        <span>{title}</span>
        {complete && !open ? <span className="onb-complete">Complete</span> : null}
        <ChevronDown aria-hidden="true" />
      </button>
      {open ? <div className="onb-section-body">{children}</div> : null}
    </section>
  );
}

export function RegisterTypeForm({ defaultType = "personal" }: { defaultType?: AccountType }) {
  const router = useRouter();
  const [type, setType] = useState<AccountType>(defaultType);
  const [orgName, setOrgName] = useState("");
  const [open, setOpen] = useState<SectionId>("type");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const sections: SectionId[] = ["type"];

  function problem(id: SectionId): string | null {
    if (id === "type") {
      const length = orgName.trim().length;
      return type === "organization" && (length < 2 || length > 80)
        ? "Enter an organization name (2–80 characters)."
        : null;
    }

    return null;
  }

  const next = sections[sections.indexOf(open) + 1];

  async function submit(event: FormEvent) {
    event.preventDefault();

    if (busy) {
      return;
    }

    // Move through the sections one at a time, then finish.
    const blocked = next ? (problem(open) ? open : null) : sections.find((id) => problem(id));

    if (blocked) {
      setOpen(blocked);
      setError(problem(blocked));
      return;
    }

    setError(null);

    if (next) {
      setOpen(next);
      return;
    }

    setBusy(true);

    try {
      const data = new FormData();
      data.set("account_type", type);

      if (type === "organization") {
        data.set("org_name", orgName.trim());
      }

      const result = await completeRegistration(data);

      if (result.error) {
        setError(result.error);
        setBusy(false);
        return;
      }

      router.push(result.next);
    } catch {
      setError("Could not reach the server. Check your connection and try again.");
      setBusy(false);
    }
  }

  const section = (id: SectionId, title: string, children: ReactNode) => (
    <Section
      number={sections.indexOf(id) + 1}
      title={title}
      open={open === id}
      complete={!problem(id)}
      onOpen={() => {
        setOpen(id);
        setError(null);
      }}
    >
      {children}
    </Section>
  );

  return (
    <form onSubmit={submit} noValidate>
      <h1 className="onb-title">Set up your account</h1>

      {section(
        "type",
        "Account type",
        <>
          <div className="onb-rows" role="radiogroup" aria-label="Account type">
            {TYPES.map((option) => (
              <label key={option.id} className={`onb-row onb-choice${type === option.id ? " is-selected" : ""}`}>
                <span>
                  <strong>{option.name}</strong>
                  <small>{option.detail}</small>
                </span>
                <input
                  type="radio"
                  name="account_type"
                  value={option.id}
                  checked={type === option.id}
                  onChange={() => setType(option.id)}
                />
              </label>
            ))}
          </div>

          {type === "organization" ? (
            <label className="onb-row">
              <span>
                <strong>Organization name</strong>
              </span>
              <input
                className="input"
                type="text"
                placeholder="e.g. Acme Studio"
                maxLength={80}
                value={orgName}
                onChange={(event) => setOrgName(event.target.value)}
              />
            </label>
          ) : null}
        </>,
      )}

      {error ? (
        <p className="auth-error" role="alert">
          {error}
        </p>
      ) : null}

      <AuthLoading active={busy} />

      <div className="onb-actions">
        <button className="onb-button" type="submit" disabled={busy}>
          {busy ? "Creating account…" : next ? "Continue" : "Get started"}
        </button>
      </div>
    </form>
  );
}
