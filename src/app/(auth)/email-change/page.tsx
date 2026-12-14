import type { Metadata } from "next";
import Link from "next/link";

import { confirmEmailChange } from "@/app/actions/emailChange";
import { readEmailChangeToken } from "@/lib/emailChange";
import { firstParam } from "@/lib/utils";

export const metadata: Metadata = { title: "Confirm your new email" };

/**
 * Where the link in the confirmation email lands. Confirming takes a button
 * press, because mail scanners open links on their own.
 */
export default async function EmailChangePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const token = firstParam(params.token);
  const change = readEmailChangeToken(token);
  const error =
    firstParam(params.error).trim() ||
    (change ? "" : "That confirmation link is invalid or has expired. Change your email again to get a new one.");

  return (
    <div className="auth-card auth-card--modern">
      <div className="auth-mark">
        <img src="/favicon.png" alt="Scrum Master" />
      </div>
      <h1 className="auth-title">Confirm your new email</h1>

      {error ? (
        <p className="auth-error" role="alert">
          {error}
        </p>
      ) : null}

      {change ? (
        <>
          <p className="auth-sub">
            Change the email on your account from {change.from} to {change.to}.
          </p>

          <form action={confirmEmailChange} className="auth-form">
            <input type="hidden" name="token" value={token} />
            <button className="auth-submit" type="submit">
              Confirm new email
            </button>
          </form>
        </>
      ) : null}

      <p className="auth-switch">
        <Link href="/account">Back to Scrum Master</Link>
      </p>
    </div>
  );
}
