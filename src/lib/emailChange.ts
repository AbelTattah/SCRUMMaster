/**
 * Changing the email on an account takes two steps: the signed-in user asks,
 * and nothing changes until someone opens the link sent to the new address.
 *
 * The link carries a signed token instead of a database row. It names the
 * address being replaced, so it stops working once the account has moved on.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

import { findProfileByEmail } from "@/lib/data/profiles";
import { siteUrl, supabaseServiceRoleKey } from "@/lib/env";
import { markEmailConfirmed } from "@/lib/emailConsent";
import { sendMail, type MailResult } from "@/lib/mail";
import { emailChangeEmail } from "@/lib/emails";
import { createAdminClient } from "@/lib/supabase/admin";

const LIFETIME_MS = 60 * 60 * 1000;

export interface EmailChange {
  userId: string;
  from: string;
  to: string;
  expiresAt: number;
}

function signature(payload: string): Buffer {
  // The prefix keeps this signature from being valid for any other purpose.
  return createHmac("sha256", supabaseServiceRoleKey())
    .update(`email-change:${payload}`)
    .digest();
}

export function createEmailChangeToken(
  change: Omit<EmailChange, "expiresAt">,
  now = Date.now(),
): string {
  const payload = Buffer.from(
    JSON.stringify({ ...change, expiresAt: now + LIFETIME_MS }),
  ).toString("base64url");

  return `${payload}.${signature(payload).toString("base64url")}`;
}

/** The change a token asks for, or null if it was tampered with or expired. */
export function readEmailChangeToken(token: string, now = Date.now()): EmailChange | null {
  const [payload, mac, extra] = token.split(".");

  if (!payload || !mac || extra !== undefined) {
    return null;
  }

  const expected = signature(payload);
  const given = Buffer.from(mac, "base64url");

  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return null;
  }

  const change = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as EmailChange;

  return change.expiresAt > now ? change : null;
}

export async function sendEmailChangeLink(change: {
  userId: string;
  from: string;
  to: string;
}): Promise<MailResult> {
  const link = `${siteUrl()}/email-change?token=${createEmailChangeToken(change)}`;

  return sendMail({
    to: change.to,
    ...emailChangeEmail({ currentEmail: change.from, newEmail: change.to, link }),
    userId: change.userId,
  });
}

/** Apply a change whose link was opened: only now is the new address stored. */
export async function applyEmailChange(token: string): Promise<{ error: string | null }> {
  const change = readEmailChangeToken(token);
  const invalid = {
    error: "That confirmation link is invalid or has expired. Change your email again to get a new one.",
  };

  if (!change) {
    return invalid;
  }

  const admin = createAdminClient();
  const { data } = await admin.auth.admin.getUserById(change.userId);

  if (data?.user?.email?.toLowerCase() !== change.from) {
    return invalid;
  }

  const existing = await findProfileByEmail(change.to);

  if (existing && existing.id !== change.userId) {
    return { error: "That email is already registered to another account." };
  }

  const { error } = await admin.auth.admin.updateUserById(change.userId, {
    email: change.to,
    email_confirm: true,
  });

  if (error) {
    return { error: error.message };
  }

  // A database trigger does this too; writing it here covers a database that
  // has not had that migration yet.
  const { error: profileError } = await admin
    .from("profiles")
    .update({ email: change.to })
    .eq("id", change.userId);

  if (!profileError) {
    await markEmailConfirmed(change.userId, change.to);
  }

  return { error: profileError?.message ?? null };
}
