import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { PlanCards } from "@/components/billing/PlanCards";
import { getCurrentUser } from "@/lib/auth";
import { TRIAL_DAYS, billingEnabled, parsePlanChoice } from "@/lib/billing";
import { safeServer } from "@/lib/netSafe";
import { firstParam } from "@/lib/utils";

export const metadata: Metadata = {
  title: "Pricing",
  description: "Free for individuals. Paid plans for teams, with a free trial.",
};

export const dynamic = "force-dynamic";

const MUTED = "text-neutral-600 dark:text-neutral-400";
const PANEL = "rounded-xl p-6 ring-1 ring-black/10 dark:ring-white/10";

const HOW_IT_WORKS = [
  `Every new account gets all team features free for ${TRIAL_DAYS} days. No card needed.`,
  "When the trial ends you move to Free. Nothing is deleted.",
  "One plan covers your whole organization: your members pay nothing.",
  "Card plans renew automatically until you cancel.",
];

const FAQ = [
  {
    q: "Is Scrum Master free?",
    a: "Yes, for one person: tasks, every view, attachments, offline use and personal reports.",
  },
  {
    q: "What does a paid plan add?",
    a: "Team members and task assignment, sprints and Scrum events, Nexus boards and team reports.",
  },
  {
    q: "How can I pay?",
    a: "By card, which renews automatically, or with mobile money as a one-off payment for a month or a year.",
  },
  {
    q: "How do I cancel?",
    a: "Open Billing and choose Cancel subscription. You keep your plan until the period you paid for ends.",
  },
  {
    q: "Can I host it myself?",
    a: "Yes. Scrum Master is open source, and a self-hosted install has every feature at no cost.",
  },
];

export default async function PricingPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // Self-hosted installs have nothing to sell.
  if (!billingEnabled()) {
    notFound();
  }

  const params = await searchParams;
  const choice = parsePlanChoice(firstParam(params.plan), firstParam(params.interval));
  const signedIn = Boolean(await safeServer(() => getCurrentUser(), null));

  return (
    <div className="min-h-full bg-white text-neutral-900 dark:bg-neutral-950 dark:text-neutral-100">
      <header className="border-b border-neutral-200/80 dark:border-neutral-800/80">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <Link href="/" aria-label="Scrum Master home">
            <img src="/logo-wordmark.png" alt="Scrum Master" className="h-7 w-auto dark:hidden" />
            <img src="/logo-wordmark-white.png" alt="Scrum Master" className="hidden h-7 w-auto dark:block" />
          </Link>
          <div className="flex items-center gap-2 text-sm font-semibold">
            {signedIn ? (
              <Link href="/" className="rounded-full bg-[#21005D] px-4 py-2 text-white">
                Back to app
              </Link>
            ) : (
              <>
                <Link href="/login" className="px-3 py-2">
                  Sign in
                </Link>
                <Link href="/register" className="rounded-full bg-[#21005D] px-4 py-2 text-white">
                  Get started
                </Link>
              </>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1075px] space-y-16 px-4 py-14 sm:px-6">
        <section>
          <div className="mx-auto mb-8 max-w-2xl text-center">
            <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">Plans &amp; pricing</h1>
            <p className={`mt-3 ${MUTED}`}>
              Free for yourself. Pay when your team joins, after a {TRIAL_DAYS}-day free trial.
            </p>
          </div>
          <PlanCards signedIn={signedIn} toggle initialInterval={choice?.interval} highlight={choice?.plan} />
        </section>

        <section className="grid gap-4 md:grid-cols-2">
          <div className={PANEL}>
            <h2 className="text-lg font-semibold">Pay without a subscription</h2>
            <p className={`mt-2 text-sm ${MUTED}`}>
              Pay once with MTN MoMo, Telecel Cash or AirtelTigo Money for a month or a year. It
              does not renew, so you are never charged by surprise.
            </p>
          </div>
          <div className={PANEL}>
            <h2 className="text-lg font-semibold">How it works</h2>
            <ul className={`mt-2 list-disc space-y-1 pl-5 text-sm ${MUTED}`}>
              {HOW_IT_WORKS.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </div>
        </section>

        <section className="mx-auto max-w-2xl">
          <h2 className="text-center text-2xl font-bold tracking-tight">Frequently asked questions</h2>
          <div className="mt-6 space-y-3">
            {FAQ.map(({ q, a }) => (
              <details key={q} className="rounded-xl px-5 py-4 ring-1 ring-black/10 dark:ring-white/10">
                <summary className="cursor-pointer text-sm font-semibold">{q}</summary>
                <p className={`mt-2 text-sm leading-relaxed ${MUTED}`}>{a}</p>
              </details>
            ))}
          </div>
        </section>

        <p className={`text-center text-xs ${MUTED}`}>
          Secure checkout by Paystack. Cancel any time.
        </p>
      </main>
    </div>
  );
}
