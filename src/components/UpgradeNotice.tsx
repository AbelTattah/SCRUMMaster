import Link from "next/link";

/** Shown on team pages once the trial is over and nothing is paid. */
export function UpgradeNotice({ feature, manages }: { feature: string; manages: boolean }) {
  return (
    <section className="plan-notice" role="status">
      <p>
        <strong>{feature} need a paid plan.</strong> You can still view what you already have.
        {manages ? "" : " Ask your organization owner to upgrade."}
      </p>
      {manages ? (
        <Link className="plan-notice-link" href="/billing">
          See plans
        </Link>
      ) : null}
    </section>
  );
}
