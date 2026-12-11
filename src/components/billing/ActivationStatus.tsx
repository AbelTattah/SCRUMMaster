"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

const TRIES = 10;

/**
 * Shown when someone returns from checkout. Paystack confirms the payment to
 * the server separately, so keep refreshing until the plan shows as paid.
 */
export function ActivationStatus({ active }: { active: boolean }) {
  const router = useRouter();
  const [tries, setTries] = useState(0);

  useEffect(() => {
    if (active || tries >= TRIES) {
      return;
    }

    const timer = window.setTimeout(() => {
      router.refresh();
      setTries((n) => n + 1);
    }, 3000);

    return () => window.clearTimeout(timer);
  }, [active, tries, router]);

  return (
    <p className="plan-notice" role="status">
      {active
        ? "Payment received. Your plan is active."
        : tries < TRIES
          ? "Confirming your payment…"
          : "Your payment is still being confirmed. Refresh this page in a minute. You will not be charged twice."}
    </p>
  );
}
