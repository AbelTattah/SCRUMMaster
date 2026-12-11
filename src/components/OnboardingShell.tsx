import { Check } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

const STEPS = ["Your details", "Account type"];

/** Sign-up screens: progress on the left, one narrow column in the middle. */
export function OnboardingShell({
  step,
  aside,
  children,
}: {
  step: 0 | 1;
  /** Shown under the steps. */
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="onb">
      <div className="onb-side">
        <Link className="onb-logo" href="/">
          <img className="brand-img brand-img--light" src="/logo-wordmark.png" alt="Scrum Master" />
          <img className="brand-img brand-img--dark" src="/logo-wordmark-white.png" alt="Scrum Master" />
        </Link>

        <ol className="onb-steps" aria-label="Sign-up progress">
          {STEPS.map((label, index) => (
            <li
              key={label}
              className={index < step ? "is-done" : index === step ? "is-current" : undefined}
              aria-current={index === step ? "step" : undefined}
            >
              <span className="onb-dot" aria-hidden="true">
                {index < step ? <Check /> : null}
              </span>
              {label}
            </li>
          ))}
        </ol>

        {aside}
      </div>

      <main className="onb-main">{children}</main>
    </div>
  );
}
