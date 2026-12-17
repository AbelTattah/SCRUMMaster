/**
 * Consent for reminder email.
 *
 * Reminders and account notices go only to an address whose owner has proved
 * they read it (profiles.email_confirmed_for). Turning email notifications on
 * sends a confirmation link; every reminder carries a one-click unsubscribe.
 * Both links are signed, so nothing extra is stored and nobody can change
 * another person's settings.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

import { siteUrl, supabaseServiceRoleKey } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/admin";

const CONFIRM_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;

export function emailConfirmed(profile: {
  email: string;
  email_confirmed_for?: string | null;
}): boolean {
  return Boolean(profile.email) && profile.email_confirmed_for === profile.email.toLowerCase();
}

/** May this person be sent reminder email? They asked for it, at an address that is theirs. */
export function emailEligible(profile: {
  email: string;
  notify_email: boolean;
  email_confirmed_for?: string | null;
}): boolean {
  return profile.notify_email && emailConfirmed(profile);
}

function signature(purpose: string, payload: string): Buffer {
  return createHmac("sha256", supabaseServiceRoleKey()).update(`${purpose}:${payload}`).digest();
}

function sign(purpose: string, value: object): string {
  const payload = Buffer.from(JSON.stringify(value)).toString("base64url");

  return `${payload}.${signature(purpose, payload).toString("base64url")}`;
}

function read<T>(purpose: string, token: string): T | null {
  const [payload, mac, extra] = token.split(".");

  if (!payload || !mac || extra !== undefined) {
    return null;
  }

  const expected = signature(purpose, payload);
  const given = Buffer.from(mac, "base64url");

  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return null;
  }

  return JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as T;
}

export function unsubscribeUrl(userId: string): string {
  return `${siteUrl()}/api/email/unsubscribe?t=${sign("unsubscribe", { userId })}`;
}

export function readUnsubscribeToken(token: string): { userId: string } | null {
  return read<{ userId: string }>("unsubscribe", token);
}

export function confirmUrl(userId: string, email: string, now = Date.now()): string {
  const token = sign("confirm-email", {
    userId,
    email: email.toLowerCase(),
    expiresAt: now + CONFIRM_LIFETIME_MS,
  });

  return `${siteUrl()}/api/email/confirm?t=${token}`;
}

export function readConfirmToken(
  token: string,
  now = Date.now(),
): { userId: string; email: string } | null {
  const value = read<{ userId: string; email: string; expiresAt: number }>("confirm-email", token);

  return value && value.expiresAt > now ? value : null;
}

/** Record that this account's owner reads this address. */
export async function markEmailConfirmed(userId: string, email: string): Promise<void> {
  try {
    const { error } = await createAdminClient()
      .from("profiles")
      .update({ email_confirmed_for: email.toLowerCase() })
      .eq("id", userId)
      .eq("email", email.toLowerCase());

    if (error) {
      console.error("[mail] could not record the confirmed address", error.message);
    }
  } catch (error) {
    // Signing in or changing an address must not fail over this.
    console.error("[mail] could not record the confirmed address", error);
  }
}
