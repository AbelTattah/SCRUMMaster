"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

const KEY = "scrum-trial-banner-dismissed";

/** Days left in the trial. Dismissing hides it until the number changes. */
export function TrialBanner({ daysLeft }: { daysLeft: number }) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    setVisible(localStorage.getItem(KEY) !== String(daysLeft));
  }, [daysLeft]);

  if (!visible) {
    return null;
  }

  return (
    <div className="plan-notice plan-notice--banner" role="status">
      <p>
        <strong>
          {daysLeft} {daysLeft === 1 ? "day" : "days"} left
        </strong>{" "}
        in your free trial of team features.
      </p>
      <Link className="plan-notice-link" href="/billing">
        See plans
      </Link>
      <button
        type="button"
        className="plan-notice-close"
        aria-label="Dismiss"
        onClick={() => {
          localStorage.setItem(KEY, String(daysLeft));
          setVisible(false);
        }}
      >
        ×
      </button>
    </div>
  );
}
