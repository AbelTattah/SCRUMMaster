import Link from "next/link";
import type { Metadata } from "next";
import type { CSSProperties } from "react";
import { ArrowRight } from "lucide-react";
import { PlanCards } from "@/components/billing/PlanCards";
import { LandingMotion } from "@/components/LandingMotion";
import { TRIAL_DAYS, billingEnabled } from "@/lib/billing";
import "./landing.css";

export const metadata: Metadata = {
  title: "Scrum Master — tasks, teams and stand-up reports",
  description:
    "A fast, offline-first task manager for you and your team. Track today's work, assign to anyone, get reminded, and ship a stand-up report (PDF or Word) in one click. End-to-end encrypted.",
};

/**
 * Real screens from the app (guest mode, sample tasks), one per theme.
 * The hidden one is lazy, so the browser only downloads what it shows.
 */
function Screen({
  name,
  alt,
  width,
  height,
  className = "",
  eager = false,
}: {
  name: string;
  alt: string;
  width: number;
  height: number;
  className?: string;
  eager?: boolean;
}) {
  const loading = eager ? "eager" : "lazy";

  return (
    <>
      <img src={`/screens/${name}-light.webp`} alt={alt} width={width} height={height} loading={loading} className={`${className} dark:hidden`} />
      <img src={`/screens/${name}-dark.webp`} alt={alt} width={width} height={height} loading="lazy" className={`${className} hidden dark:block`} />
    </>
  );
}

const h2 = "mx-auto max-w-2xl text-center text-3xl font-semibold tracking-tight text-neutral-900 sm:text-5xl sm:leading-[1.15] dark:text-white";
const navLink = "text-sm text-neutral-600 transition-colors hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-white";
const footerLink = "transition-colors hover:text-neutral-900 dark:hover:text-white";
const primaryButton =
  "inline-flex items-center gap-2 rounded-lg bg-[#21005D] px-6 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#2E0480] dark:bg-white dark:text-black dark:hover:bg-neutral-200";
const goldButton =
  "inline-flex items-center gap-2 rounded-lg bg-[#FFC61A] px-6 py-3 text-sm font-semibold text-neutral-900 transition-colors hover:bg-[#F0B800]";
const tile = "rounded-xl bg-white shadow-sm dark:bg-neutral-900";
const lift = "transition-[translate,box-shadow] duration-300 hover:-translate-y-1 hover:shadow-lg";
/** Staggers an entrance. */
const delay = (ms: number) => ({ "--d": `${ms}ms` }) as CSSProperties;
const toolCopy = "text-sm leading-relaxed text-neutral-600 dark:text-neutral-400";

export default function LandingPage() {
  return (
    <div className="lp min-h-full flex flex-col overflow-x-clip bg-[#F1F2F7] dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100">
      <LandingMotion />

      {/* ---------- Announcement ---------- */}
      <div className="relative flex flex-wrap items-center justify-center gap-x-3 gap-y-2 overflow-hidden bg-[#0f0f17] px-4 py-2 text-center text-xs font-medium text-white sm:text-sm">
        <span aria-hidden="true" className="lp-beam absolute inset-0 bg-[linear-gradient(100deg,transparent_30%,rgba(124,77,255,0.65)_45%,rgba(255,198,26,0.45)_55%,transparent_70%)]" />
        <span className="relative">Tasks, sprints and stand-up reports in one place</span>
        <a href="/guest" className="relative rounded-md bg-[#B9A6F5] px-3 py-1 text-xs font-semibold text-[#21005D]">
          Try it as a guest
        </a>
      </div>

      {/* ---------- Header ---------- */}
      <header className="lp-header sticky top-0 z-30">
        <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <Link href="/" className="flex min-w-0 shrink-0 items-center" aria-label="Scrum Master home">
            <img src="/logo-wordmark.png" alt="Scrum Master" className="h-7 w-auto sm:h-8 dark:hidden" />
            <img src="/logo-wordmark-white.png" alt="Scrum Master" className="h-7 w-auto sm:h-8 hidden dark:block" />
          </Link>

          <nav className="hidden items-center gap-6 md:flex">
            <Link href="#features" className={navLink}>Features</Link>
            {billingEnabled() ? <Link href="/pricing" className={navLink}>Pricing</Link> : null}
            <Link href="/downloads" className={navLink}>Download</Link>
            <Link href="#faq" className={navLink}>FAQ</Link>
          </nav>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-3">
            {/* The menu above is hidden on small screens. */}
            {billingEnabled() ? (
              <Link href="/pricing" className="px-1 py-2 text-sm font-semibold text-neutral-800 dark:text-neutral-200 md:hidden">
                Pricing
              </Link>
            ) : null}
            <Link href="/login" className="px-2 py-2 text-sm font-semibold text-neutral-800 dark:text-neutral-200">
              Sign in
            </Link>
            <Link
              href="/register"
              className="rounded-lg bg-[#21005D] px-3 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#2E0480] sm:px-4 dark:bg-white dark:text-black dark:hover:bg-neutral-200"
            >
              Get started
            </Link>
          </div>
        </div>
      </header>

      {/* ---------- Hero ---------- */}
      {/* The headline is a task list that ticks itself off. */}
      <section className="relative isolate px-4 pt-14 sm:px-6 sm:pt-24">
        {/* The colour stops short, so the board hangs over its edge. */}
        <div aria-hidden="true" className="absolute inset-x-0 top-0 bottom-[14%] -z-10 bg-[#3A12C9] dark:bg-[#1F0A66]" />
        <div className="mx-auto max-w-5xl text-center">
          <h1 className="mx-auto w-fit text-left text-[clamp(2rem,8.4vw,5.5rem)] font-bold leading-[1.08] tracking-[-0.035em] text-white">
            {["Get things done.", "Stay accountable.", "Level up every day."].map((line, index) => (
              <span key={line} style={delay(index * 110)} className="lp-rise flex items-center gap-[0.32em]">
                <span aria-hidden="true" style={delay(700 + index * 420)} className="lp-tickbox flex size-[0.7em] shrink-0 items-center justify-center rounded-[0.16em] bg-[#FFC61A] text-[#21005D]">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" className="size-[78%]">
                    <path d="M4.5 12.5l5 5 10-11" pathLength={1} style={delay(850 + index * 420)} className="lp-tick" />
                  </svg>
                </span>
                {line}{" "}
              </span>
            ))}
          </h1>
          <p style={delay(360)} className="lp-rise mx-auto mt-7 max-w-lg text-base leading-relaxed text-[#E4DCFF] sm:text-lg">
            Today&rsquo;s tasks, your sprint and your stand-up in one fast app that keeps working offline.
          </p>
          <div style={delay(450)} className="lp-rise mt-8 flex flex-wrap items-center justify-center gap-3">
            <Link href="/register" className={`lp-shine ${goldButton}`}>
              Start for free
              <ArrowRight className="size-4" />
            </Link>
            <a href="/guest" className="inline-flex items-center rounded-lg border border-white/45 px-6 py-3 text-sm font-semibold text-white transition-colors hover:bg-white/10">
              Continue as guest
            </a>
          </div>
        </div>
        <div style={delay(540)} className="lp-rise mx-auto mt-14 max-w-6xl sm:mt-20">
          <div className="lp-tilt rounded-2xl bg-white/20 p-1.5 shadow-[0_40px_80px_-24px_rgba(15,0,60,0.65)] sm:rounded-3xl sm:p-3">
            <Screen
              name="board"
              alt="The Scrum Master sprint board with To do, In progress, Blocked and Done columns"
              width={1920}
              height={1200}
              eager
              className="h-auto w-full rounded-xl sm:rounded-2xl"
            />
          </div>
        </div>
      </section>

      {/* ---------- Why teams pick it ---------- */}
      <section className="px-4 py-16 sm:px-6 sm:py-24">
        <div className="mx-auto max-w-5xl">
          <h2 data-reveal className={h2}>The calmer choice for teams.</h2>
          <ol className="mt-12 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[
              { title: "Reliability", body: "No signal? Keep adding and finishing tasks. They sync when you’re back." },
              { title: "Simplicity", body: "Type a task and press Enter. Add !high or ^friday as you go." },
              { title: "Privacy", body: "Titles, notes and attachments are end-to-end encrypted. We can’t read them." },
              { title: "Support", body: "Stuck on something? Send us a message from the support page." },
            ].map(({ title, body }, index) => (
              <li key={title} data-reveal style={delay(index * 120)} className={`${tile} ${lift} px-5 py-7 text-center`}>
                <span className="mx-auto flex size-12 items-center justify-center rounded-full bg-[#21005D] text-sm font-semibold text-white dark:bg-[#B9A6F5] dark:text-[#21005D]">
                  0{index + 1}
                </span>
                <h3 className="mt-7 text-base font-medium">{title}</h3>
                <p className={`mt-3 ${toolCopy}`}>{body}</p>
              </li>
            ))}
          </ol>

          <dl className="mt-10 grid grid-cols-2 overflow-hidden rounded-xl border border-[#21005D]/10 bg-[#F4F1FE] lg:grid-cols-4 dark:border-neutral-800 dark:bg-neutral-900/60">
            {[
              { value: "3 views", label: "List, board and calendar" },
              { value: "PDF + Word", label: "Stand-up report exports" },
              { value: "AES-256", label: "Encrypted on your device" },
              { value: "Offline", label: "Keep working with no signal" },
            ].map(({ value, label }, index) => (
              <div key={value} data-reveal style={delay(index * 120)} className="flex flex-col border-[#21005D]/10 p-5 even:border-l sm:p-7 lg:border-l lg:first:border-l-0 dark:border-neutral-800">
                <dt className="order-2 mt-2 text-xs text-neutral-600 dark:text-neutral-400">{label}</dt>
                <dd className="text-xl font-semibold sm:text-2xl">{value}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      {/* ---------- Tools ---------- */}
      <section id="features" className="scroll-mt-16 px-4 pb-16 sm:px-6 sm:pb-24">
        <div className="mx-auto max-w-5xl">
          <h2 data-reveal className={h2}>Simple, powerful tools for every sprint.</h2>
          <div className="mt-12 grid gap-4 md:grid-cols-2">
            <div data-reveal style={delay(0)} className={`${tile} ${lift} flex flex-col`}>
              <div className="p-6 sm:p-7">
                <h3 className="text-lg font-medium">Sprints</h3>
                <p className={`mt-2 ${toolCopy}`}>Set a goal and dates, then watch every task move across the board.</p>
              </div>
              <div className="mx-2 mb-2 mt-auto h-64 overflow-hidden rounded-lg bg-[#EDEBFE] pl-4 pt-4 dark:bg-[#1C1640]">
                <Screen name="sprint" alt="A sprint with its goal, dates and board" width={1400} height={574} className="h-full w-full rounded-tl-lg object-cover object-left-top" />
              </div>
            </div>

            <div data-reveal style={delay(140)} className={`${tile} ${lift} flex flex-col`}>
              <div className="p-6 sm:p-7">
                <h3 className="text-lg font-medium">Task details</h3>
                <p className={`mt-2 ${toolCopy}`}>Checklists, priorities, times, story points, labels, files and blockers.</p>
              </div>
              <div className="mx-2 mb-2 mt-auto h-64 overflow-hidden rounded-lg bg-[#EDEBFE] px-4 pt-4 dark:bg-[#1C1640]">
                <Screen name="task" alt="The task details panel with a checklist, priority and due date" width={1200} height={900} className="h-full w-full rounded-t-lg object-cover object-top" />
              </div>
            </div>

            <div data-reveal style={delay(0)} className={`${tile} ${lift} flex flex-col`}>
              <div className="p-6 sm:p-7">
                <h3 className="text-lg font-medium">Calendar</h3>
                <p className={`mt-2 ${toolCopy}`}>See what is due this month and spot the crowded days early.</p>
              </div>
              <div className="mx-2 mb-2 mt-auto h-64 overflow-hidden rounded-lg bg-[#EDEBFE] pl-4 pt-4 dark:bg-[#1C1640]">
                <Screen name="calendar" alt="The month calendar with tasks on their due dates" width={1400} height={657} className="h-full w-full rounded-tl-lg object-cover object-left-top" />
              </div>
            </div>

            <div data-reveal style={delay(140)} className={`${tile} ${lift} flex flex-col`}>
              <div className="p-6 sm:p-7">
                <h3 className="text-lg font-medium">On your phone</h3>
                <p className={`mt-2 ${toolCopy}`}>Install it from the browser. Your board comes with you, signal or not.</p>
              </div>
              <div className="mx-2 mb-2 mt-auto flex h-64 justify-center overflow-hidden rounded-lg bg-[#EDEBFE] pt-4 dark:bg-[#1C1640]">
                <div className="w-52 overflow-hidden rounded-t-[1.75rem] border-x-[6px] border-t-[6px] border-neutral-900 dark:border-neutral-700">
                  <Screen name="phone" alt="Scrum Master on a phone showing a blocked task" width={640} height={1280} className="h-auto w-full" />
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ---------- Workflow ---------- */}
      <section className="bg-white px-4 py-16 sm:px-6 sm:py-24 dark:bg-neutral-900/40">
        <div className="mx-auto max-w-5xl">
          <h2 data-reveal className={h2}>Plan, finish and report in one smooth workflow.</h2>

          <div className="mt-12 grid gap-4 lg:grid-cols-2">
            <div data-reveal className="flex flex-col rounded-xl bg-[#EDEBFE] p-5 sm:p-7 dark:bg-[#1C1640]">
              <h3 className="text-lg font-semibold text-[#1D1B4B] dark:text-white">Blockers Stand Out</h3>
              <p className="mt-2 text-sm leading-relaxed text-neutral-600 dark:text-neutral-300">
                Say what is in the way. The task moves to its own column, so someone can step in.
              </p>
              <div data-reveal="pop" style={delay(400)} className="flex flex-1 items-center justify-center pt-6">
                <Screen name="blocked" alt="A blocked task showing what it is waiting on" width={454} height={362} className="h-auto w-full max-w-sm rounded-xl shadow-md" />
              </div>
            </div>

            <div data-reveal style={delay(140)} className="flex flex-col rounded-xl bg-[#FFDF7E] p-5 sm:p-7 dark:bg-[#3A2D07]">
              <h3 className="text-lg font-semibold text-[#1D1B4B] dark:text-white">Priorities At A Glance</h3>
              <p className="mt-2 text-sm leading-relaxed text-neutral-700 dark:text-neutral-300">
                Priority, labels, times and checklist progress sit right on the row.
              </p>
              <div data-reveal="wipe" style={delay(400)} className="flex flex-1 items-center pt-6">
                <Screen name="tasks" alt="A task list with priorities, labels and times" width={1165} height={680} className="h-auto w-full rounded-xl shadow-md" />
              </div>
            </div>
          </div>

          {/* MacBook Pro */}
          <div data-reveal className="relative mt-16">
            <div aria-hidden="true" className="lp-glow absolute -inset-x-6 bottom-6 top-10 rounded-[40px] bg-[#7c4dff]/20 blur-3xl" />
            <span className="lp-sway absolute -top-3 right-0 z-10 rotate-12 rounded-full bg-[#FFC61A] px-5 py-2 text-sm font-semibold text-neutral-900 shadow-lg sm:-right-6 sm:-top-4 sm:text-base">
              See Every Task
            </span>
            {/* Lid */}
            <div className="relative mx-[6%] rounded-t-xl border border-[#8e9095] bg-black p-1 pb-2 shadow-2xl sm:rounded-t-[22px] sm:p-2.5 sm:pb-4 dark:border-[#55575c]">
              <div className="overflow-hidden rounded-t-lg sm:rounded-t-xl">
                {/* Menu bar strip, so the notch never covers the screenshot */}
                <div aria-hidden="true" className="relative h-2.5 bg-[#26262a] sm:h-5">
                  <div className="absolute left-1/2 top-0 flex h-full w-[14%] -translate-x-1/2 items-center justify-center rounded-b-md bg-black sm:rounded-b-lg">
                    <span className="h-1 w-1 rounded-full bg-[#16213a] ring-1 ring-[#2a2c31] sm:h-1.5 sm:w-1.5" />
                  </div>
                </div>
                <div className="relative">
                  <Screen name="overview" alt="The sprint's tasks, shown as a list, a board and a calendar" width={1920} height={1200} className="block h-auto w-full" />
                  <div aria-hidden="true" className="lp-slide-2 absolute inset-0 opacity-0">
                    <Screen name="board" alt="" width={1920} height={1200} className="block h-auto w-full" />
                  </div>
                  <div aria-hidden="true" className="lp-slide-3 absolute inset-0 opacity-0">
                    <Screen name="month" alt="" width={1920} height={1200} className="block h-auto w-full" />
                  </div>
                </div>
              </div>
            </div>
            {/* Aluminium base, with the notch that opens the lid */}
            <div aria-hidden="true" className="relative h-2.5 rounded-b-[10px] rounded-t-[2px] bg-gradient-to-b from-[#e3e4e8] via-[#c4c6cb] to-[#8b8d93] shadow-[0_18px_30px_-12px_rgba(0,0,0,0.45)] sm:h-5 sm:rounded-b-[20px] dark:from-[#6b6d73] dark:via-[#4a4c52] dark:to-[#2b2c30]">
              <div className="absolute left-1/2 top-0 h-1 w-[16%] -translate-x-1/2 rounded-b-md bg-gradient-to-b from-[#9a9ca2] to-[#c9cbd0] sm:h-2 sm:rounded-b-xl dark:from-[#2b2c30] dark:to-[#56585e]" />
            </div>
          </div>
        </div>
      </section>

      {/* ---------- Pricing ---------- */}
      {billingEnabled() ? (
        <section id="pricing" className="px-4 py-16 sm:px-6 sm:py-24">
          <div className="mx-auto max-w-5xl">
            <h2 data-reveal className={h2}>Simple pricing for teams.</h2>
            <p className="mt-3 text-center text-base leading-relaxed text-neutral-600 dark:text-neutral-400">
              Start free. Every team feature is yours for {TRIAL_DAYS} days, with no card.
            </p>
            <PlanCards />
            <p className="mt-6 text-center text-xs text-neutral-500 dark:text-neutral-400">
              Pay by card or mobile money.{" "}
              <Link href="/pricing" className="underline underline-offset-2">
                See yearly prices and details
              </Link>
            </p>
          </div>
        </section>
      ) : null}

      {/* ---------- FAQ ---------- */}
      <section id="faq" className="scroll-mt-16 px-4 py-16 sm:px-6 sm:py-24">
        <div className="mx-auto max-w-5xl">
          <h2 data-reveal className={h2}>Quick answers to common questions.</h2>
          <div className="mt-6 text-center">
            <Link href="/support" className={primaryButton}>More questions? Ask us</Link>
          </div>
          <div className="mt-10 space-y-3">
            {[
              {
                q: "Is my data really private?",
                a: "Yes. Task titles, notes and attachments are encrypted on your device before they leave it. We store ciphertext only and can't read your tasks.",
              },
              {
                q: "Does it work offline?",
                a: "Yes. Tasks live in an encrypted local mirror. Create, edit and complete with no connection; they sync when you're back.",
              },
              {
                q: "Can I assign tasks to people without accounts?",
                a: "Yes. Add a teammate by email and assign tasks immediately. They pick everything up when they first sign in.",
              },
              {
                q: "What report formats are supported?",
                a: "PDF and Word (.docx), in daily, weekly and monthly windows. Owners can download org-wide reports.",
              },
              {
                q: "What if I forget my password?",
                a: "Reset it from the sign-in page. Your encryption keys don't depend on your password, so all your tasks stay readable.",
              },
              {
                q: "What if I lose my phone or laptop?",
                a: "Open your tasks on the new one with your passkey, from another device you're signed in on, or with your recovery key. If every one of those is gone, nobody, including us, can open your old tasks.",
              },
              {
                q: "Is there a mobile app?",
                a: "The web app is responsive and installable as a PWA on phones and tablets. A native mobile app is on the roadmap.",
              },
            ].map(({ q, a }, index) => (
              <details key={q} data-reveal="side" style={delay(index * 70)} className={`group ${tile} px-5 py-4`}>
                <summary className="flex cursor-pointer list-none items-center gap-4 text-sm font-semibold">
                  <span className="text-[#21005D] dark:text-[#B9A6F5]">0{index + 1}.</span>
                  <span className="flex-1">{q}</span>
                  <span aria-hidden="true" className="text-lg leading-none transition-transform group-open:rotate-45">+</span>
                </summary>
                <p className={`mt-3 ${toolCopy}`}>{a}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      {/* ---------- Final CTA ---------- */}
      <section className="px-4 pb-16 sm:px-6 sm:pb-24">
        <div data-reveal="pop" className="relative mx-auto max-w-5xl overflow-hidden rounded-2xl bg-[#21005D] px-6 py-14 text-center text-white">
          {["left-0", "right-0 -scale-x-100"].map((side, index) => (
            <svg
              key={side}
              aria-hidden="true"
              viewBox="0 0 160 200"
              fill="none"
              stroke="#B9A6F5"
              strokeWidth="2"
              className={`absolute inset-y-0 hidden h-full w-40 sm:block ${side}`}
            >
              {[0, 1, 2].map((ring) => (
                <path
                  key={ring}
                  d={`M0 ${20 + ring * 26}C${110 - ring * 30} ${50 + ring * 16} ${110 - ring * 30} ${150 - ring * 16} 0 ${180 - ring * 26}`}
                  style={delay(ring * -700 - index * 1300)}
                  className="lp-rays"
                />
              ))}
            </svg>
          ))}
          <h2 className="relative text-3xl font-semibold tracking-tight sm:text-4xl">Ready for a calmer stand-up?</h2>
          <div className="relative mt-7 flex flex-wrap items-center justify-center gap-3">
            <Link href="/register" className={`lp-shine ${goldButton}`}>Start for free</Link>
            <Link
              href="/downloads"
              className="inline-flex items-center rounded-lg border border-white/40 px-6 py-3 text-sm font-semibold text-white transition-colors hover:bg-white/10"
            >
              Download the app
            </Link>
          </div>
        </div>
      </section>

      {/* ---------- Footer ---------- */}
      <footer className="mt-auto border-t border-neutral-200/80 bg-white dark:border-neutral-800/80 dark:bg-neutral-950">
        <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6">
          <div className="grid gap-8 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <img src="/logo-wordmark.png" alt="Scrum Master" className="h-6 w-auto dark:hidden" />
              <img src="/logo-wordmark-white.png" alt="Scrum Master" className="h-6 w-auto hidden dark:block" />
              <p className="mt-3 text-xs leading-relaxed text-neutral-500 dark:text-neutral-400">
                Record what gets done, stay accountable, and level up every day.
              </p>
            </div>
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wide text-neutral-900 dark:text-white">Product</h3>
              <ul className="mt-3 space-y-2 text-sm text-neutral-600 dark:text-neutral-400">
                <li><Link href="#features" className={footerLink}>Features</Link></li>
                <li><Link href="/downloads" className={footerLink}>Download</Link></li>
                <li><Link href="/login" className={footerLink}>Sign in</Link></li>
                <li><Link href="/register" className={footerLink}>Sign up</Link></li>
              </ul>
            </div>
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wide text-neutral-900 dark:text-white">Resources</h3>
              <ul className="mt-3 space-y-2 text-sm text-neutral-600 dark:text-neutral-400">
                {billingEnabled() ? (
                  <li><Link href="/pricing" className={footerLink}>Pricing</Link></li>
                ) : null}
                <li><Link href="#faq" className={footerLink}>FAQ</Link></li>
                <li><Link href="/support" className={footerLink}>Support</Link></li>
                <li><Link href="/landing" className={footerLink}>Landing</Link></li>
              </ul>
            </div>
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wide text-neutral-900 dark:text-white">Legal</h3>
              <ul className="mt-3 space-y-2 text-sm text-neutral-600 dark:text-neutral-400">
                <li><Link href="/privacy" className={footerLink}>Privacy Policy</Link></li>
                <li><Link href="/terms" className={footerLink}>Terms of Service</Link></li>
                <li><Link href="/cookies" className={footerLink}>Cookie Policy</Link></li>
              </ul>
            </div>
          </div>
          <div className="mt-8 flex flex-col items-center justify-between gap-3 border-t border-neutral-200/80 pt-6 sm:flex-row dark:border-neutral-800/80">
            <p className="text-xs text-neutral-500 dark:text-neutral-400">
              &copy; {new Date().getFullYear()} Tattah Technologies. Built for teams that ship.
            </p>
            <p className="text-xs text-neutral-500 dark:text-neutral-400">
              GDPR-compliant. End-to-end encrypted.
            </p>
          </div>
        </div>
      </footer>
    </div>
  );
}
