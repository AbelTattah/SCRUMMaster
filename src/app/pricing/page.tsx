import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import {
  FREE_FEATURES,
  PLANS,
  TEAM_FEATURES,
  TRIAL_DAYS,
  billingEnabled,
  formatPrice,
} from "@/lib/billing";

export const metadata: Metadata = {
  title: "Pricing",
  description: "Free for individuals. Paid plans for teams, with a free trial.",
};

export const dynamic = "force-dynamic";

export default function PricingPage() {
  // Self-hosted installs have nothing to sell.
  if (!billingEnabled()) {
    notFound();
  }

  const cards = [
    {
      name: "Free",
      price: formatPrice(0),
      note: "for one person, forever",
      features: FREE_FEATURES,
    },
    ...Object.values(PLANS).map((plan) => ({
      name: plan.name,
      price: formatPrice(plan.price.monthly),
      note: `a month, or ${formatPrice(plan.price.yearly)} a year`,
      features: [`Up to ${plan.memberLimit} people`, "Everything in Free", ...TEAM_FEATURES],
    })),
  ];

  return (
    <div className="min-h-full bg-white px-4 py-12 text-neutral-900 dark:bg-neutral-950 dark:text-neutral-100 sm:px-6">
      <div className="mx-auto max-w-5xl">
        <Link href="/" className="text-sm font-semibold text-[#21005D] dark:text-[#B9A6F5]">
          ← Scrum Master
        </Link>
        <h1 className="mt-8 text-center text-3xl font-bold tracking-tight sm:text-4xl">Pricing</h1>
        <p className="mx-auto mt-3 max-w-xl text-center text-neutral-600 dark:text-neutral-400">
          Try every team feature free for {TRIAL_DAYS} days. No card needed.
        </p>

        <div className="mt-10 grid gap-4 md:grid-cols-3">
          {cards.map((card) => (
            <section
              key={card.name}
              className="flex flex-col rounded-2xl border border-neutral-200 p-6 dark:border-neutral-800"
            >
              <h2 className="text-lg font-semibold">{card.name}</h2>
              <p className="mt-3 text-3xl font-bold">{card.price}</p>
              <p className="text-sm text-neutral-500 dark:text-neutral-400">{card.note}</p>
              <ul className="mt-5 flex-1 space-y-2 text-sm text-neutral-700 dark:text-neutral-300">
                {card.features.map((feature) => (
                  <li key={feature}>✓ {feature}</li>
                ))}
              </ul>
              <Link
                href="/register"
                className="mt-6 rounded-full bg-[#21005D] px-5 py-2.5 text-center text-sm font-semibold text-white hover:bg-[#2E0480] dark:bg-white dark:text-black dark:hover:bg-neutral-200"
              >
                Start free
              </Link>
            </section>
          ))}
        </div>

        <p className="mt-8 text-center text-sm text-neutral-500 dark:text-neutral-400">
          Scrum Master is open source. You can also{" "}
          <a className="underline" href="https://github.com/AbelTattah/SCRUMMaster">
            host it yourself
          </a>{" "}
          for free.
        </p>
      </div>
    </div>
  );
}
