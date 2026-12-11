"use client";

import type { PopupTransaction } from "@paystack/inline-js";
import { Check } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { startCheckout } from "@/app/actions/billing";
import {
  PLANS,
  PLAN_CARDS,
  formatPrice,
  planHref,
  type CardId,
  type Interval,
  type PlanId,
} from "@/lib/billing";
import type { PaymentMethod } from "@/lib/paystack";

const PRIMARY =
  "inline-flex h-10 w-full items-center justify-center rounded-md bg-[#21005D] px-3 text-sm font-medium text-white transition-colors hover:bg-[#2E0480] disabled:pointer-events-none disabled:opacity-50 dark:bg-[#B9A6F5] dark:text-black dark:hover:bg-[#cbbcf8]";
const OUTLINE =
  "inline-flex h-10 w-full items-center justify-center rounded-md border border-neutral-300 px-3 text-sm font-medium transition-colors hover:bg-neutral-100 disabled:pointer-events-none disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-800";
const MUTED = "text-neutral-500 dark:text-neutral-400";

export interface CheckoutState {
  /** The plan being paid for now, if any. */
  current: CardId | null;
  /** A card subscription is running. */
  subscribed: boolean;
  /** False when payments cannot be taken. */
  ready: boolean;
}

export function IntervalToggle({
  value,
  onChange,
}: {
  value: Interval;
  onChange: (value: Interval) => void;
}) {
  return (
    <div className="flex justify-center">
      <div
        className="inline-flex gap-1 rounded-lg border border-neutral-200 p-1 text-sm dark:border-neutral-800"
        role="group"
        aria-label="How often to pay"
      >
        {(["monthly", "yearly"] as const).map((option) => (
          <button
            key={option}
            type="button"
            aria-pressed={value === option}
            onClick={() => onChange(option)}
            className={`rounded-md px-3 py-1.5 font-medium transition-colors ${
              value === option ? "bg-neutral-100 dark:bg-neutral-800" : MUTED
            }`}
          >
            {option === "monthly" ? "Monthly" : "Yearly"}
            {option === "yearly" ? (
              <span className="ml-1.5 text-xs text-[#21005D] dark:text-[#B9A6F5]">2 months free</span>
            ) : null}
          </button>
        ))}
      </div>
    </div>
  );
}

const PAYMENT_FAILED = "Could not start the payment. Please try again.";

/**
 * Subscribe by card, or pay once with mobile money, in Paystack's popup over
 * this page. Paystack confirms the payment to the server by webhook, so on
 * success the page only waits for the plan to show as paid.
 */
function CheckoutButtons({
  plan,
  interval,
  className,
  checkout,
}: {
  plan: PlanId;
  interval: Interval;
  className: string;
  checkout: CheckoutState;
}) {
  const router = useRouter();
  // Set from the click until the popup closes; `loaded` once it shows.
  const [pending, setPending] = useState<{ method: PaymentMethod; loaded: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const fail = (message: string) => {
    setError(message);
    setPending(null);
  };

  async function pay(method: PaymentMethod) {
    setPending({ method, loaded: false });
    setError(null);

    try {
      const [result, { default: PaystackPop }] = await Promise.all([
        startCheckout({ plan, interval, method }),
        import("@paystack/inline-js"),
      ]);

      if (!result) {
        return; // The action redirected, to sign-in for example.
      }

      if ("error" in result) {
        fail(result.error);
        return;
      }

      const popup = new PaystackPop();
      let transaction: PopupTransaction | undefined;

      transaction = popup.resumeTransaction(result.accessCode, {
        onLoad: () => setPending({ method, loaded: true }),
        onSuccess: () => {
          setPending(null);
          router.push("/billing?checkout=success");
        },
        onCancel: () => setPending(null),
        onError: ({ message }) => {
          console.error("[billing] Paystack popup failed:", message);
          fail(PAYMENT_FAILED);
          // On an error Paystack leaves an empty overlay over the page. Close
          // it once resumeTransaction has handed back the transaction.
          window.setTimeout(() => transaction && popup.cancelTransaction(transaction));
        },
      });
    } catch (caught) {
      console.error("[billing] checkout failed", caught);
      fail(PAYMENT_FAILED);
    }
  }

  const opening = (method: PaymentMethod) =>
    pending?.method === method && !pending.loaded ? "Opening checkout…" : null;

  return (
    <div className="space-y-2">
      <button
        type="button"
        className={className}
        onClick={() => pay("card")}
        disabled={!checkout.ready || checkout.subscribed || pending !== null}
        aria-busy={pending?.method === "card"}
      >
        {opening("card") ?? "Subscribe"}
      </button>
      <button
        type="button"
        className={`w-full py-1 text-xs font-medium underline underline-offset-2 disabled:opacity-50 ${MUTED}`}
        onClick={() => pay("mobile_money")}
        disabled={!checkout.ready || pending !== null}
        aria-busy={pending?.method === "mobile_money"}
      >
        {opening("mobile_money") ?? "Or pay once with mobile money"}
      </button>
      {error ? (
        <p role="alert" className="text-center text-xs text-red-600 dark:text-red-400">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/**
 * Plan cards. On the landing page they are links with the button at the bottom;
 * on the pricing page they add a monthly/yearly switch; with `checkout` the
 * buttons open Paystack's payment popup.
 */
export function PlanCards({
  signedIn = false,
  toggle = false,
  initialInterval = "monthly",
  highlight,
  checkout,
}: {
  signedIn?: boolean;
  toggle?: boolean;
  initialInterval?: Interval;
  highlight?: PlanId;
  checkout?: CheckoutState;
}) {
  const [interval, setInterval] = useState<Interval>(initialInterval);

  return (
    <>
      {toggle ? <IntervalToggle value={interval} onChange={setInterval} /> : null}

      {/* 924 x 444 on screen: desktop pages render at 90% (--app-zoom). */}
      <div className={`mx-auto grid max-w-[1027px] gap-4 md:grid-cols-3 ${toggle ? "mt-6" : "mt-10"}`}>
        {PLAN_CARDS.map((card) => {
          const paid = card.id !== "free";
          const featured = highlight ? card.id === highlight : Boolean(card.popular);
          const isCurrent = checkout?.current === card.id;
          const badge = isCurrent ? "Current plan" : card.popular ? "Most popular" : null;
          const price = paid ? PLANS[card.id as PlanId].price[interval] : 0;
          const per = !paid ? "/forever" : interval === "monthly" ? "/month" : "/year";

          return (
            <div
              key={card.id}
              className={`flex flex-col rounded-xl bg-white p-6 md:min-h-[493px] text-left text-sm text-neutral-900 dark:bg-neutral-900/60 dark:text-neutral-100 ${
                featured
                  ? "shadow-lg ring-2 ring-[#21005D] dark:ring-[#B9A6F5]"
                  : "shadow-xs ring-1 ring-black/10 dark:ring-white/10"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-lg font-semibold">{card.name}</h3>
                {badge ? (
                  <span className="rounded-full bg-[#21005D] px-2 py-0.5 text-xs font-medium text-white dark:bg-[#B9A6F5] dark:text-black">
                    {badge}
                  </span>
                ) : null}
              </div>
              <p className="mt-1 text-3xl font-extrabold">
                {formatPrice(price)} <span className={`text-sm font-normal ${MUTED}`}>{per}</span>
              </p>
              <p className={`mt-1 text-xs ${MUTED}`}>{card.caption}</p>

              <ul className="mt-5 flex-1 space-y-2.5">
                {card.features.map((feature) => (
                  <li key={feature} className="flex items-start gap-2">
                    <Check className="mt-0.5 size-4 shrink-0 text-[#21005D] dark:text-[#B9A6F5]" aria-hidden="true" />
                    <span>{feature}</span>
                  </li>
                ))}
              </ul>

              <div className="mt-6">
                {!checkout ? (
                  <Link href={planHref(card.id, interval, signedIn)} className={featured ? PRIMARY : OUTLINE}>
                    {paid ? `Upgrade to ${card.name}` : "Start free"}
                  </Link>
                ) : !paid ? (
                  <span className={`${OUTLINE} pointer-events-none opacity-60`}>
                    {isCurrent ? "Your plan" : "Included"}
                  </span>
                ) : (
                  <CheckoutButtons
                    plan={card.id as PlanId}
                    interval={interval}
                    className={featured ? PRIMARY : OUTLINE}
                    checkout={checkout}
                  />
                )}
              </div>
            </div>
          );
        })}
      </div>
    </>
  );
}
