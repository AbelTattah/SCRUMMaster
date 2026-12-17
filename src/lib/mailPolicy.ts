/**
 * The rules every outgoing message passes before it reaches the mail provider:
 * never send to a suppressed or unreachable address, never flood one inbox,
 * never retry without end, and stop altogether while the provider is refusing
 * to take mail.
 */
import { createAdminClient } from "@/lib/supabase/admin";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

export const LIMITS = {
  /** Messages to one address in an hour, whatever they are. */
  perHour: 10,
  /** Reminder-type messages to one address in a day. */
  optionalPerDay: 6,
  /** Failed attempts to one address in a day before giving up on it until tomorrow. */
  failuresPerDay: 3,
  /** How long to stay quiet after the provider refuses mail altogether. */
  pauseMs: 30 * 60 * 1000,
} as const;

/** Addresses that can never receive mail (RFC 2606 and RFC 6761). */
const UNDELIVERABLE = /@(?:[^@]*\.)?(?:example\.(?:com|net|org)|test|example|invalid|localhost|local)$/i;

export function undeliverable(address: string): boolean {
  return UNDELIVERABLE.test(address.trim());
}

let pausedUntil = 0;

/** Errors that mean the account or connection is broken, not one address. */
const PROVIDER_DOWN =
  /sending is disabled|sending paused|account.*(?:suspended|disabled)|maximum sending rate|daily message quota|Invalid login|authentication|Missing credentials|\b535\b|\b454\b|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|Connection closed|socket disconnected/i;

export function noteFailure(error: string, now = Date.now()): void {
  if (PROVIDER_DOWN.test(error)) {
    pausedUntil = now + LIMITS.pauseMs;
  }
}

export function resetPause(): void {
  pausedUntil = 0;
}

export interface LogRow {
  subject: string;
  status: string;
  created_at: string;
}

/** Why this message must not go out, judged from the last day's log. Null when it may. */
export function limitReason(
  rows: LogRow[],
  message: { subject: string; optional: boolean },
  now = Date.now(),
): string | null {
  const day = rows.filter((row) => now - Date.parse(row.created_at) < DAY);
  const sent = day.filter((row) => row.status !== "failed");

  if (day.length - sent.length >= LIMITS.failuresPerDay) {
    return "Sending to this address has failed repeatedly today.";
  }

  if (sent.filter((row) => now - Date.parse(row.created_at) < HOUR).length >= LIMITS.perHour) {
    return "Too many messages to this address in the last hour.";
  }

  if (message.optional) {
    if (sent.length >= LIMITS.optionalPerDay) {
      return "Daily limit for this address reached.";
    }

    // The same reminder twice within the hour is a duplicate run, not news.
    if (sent.some((row) => row.subject === message.subject && now - Date.parse(row.created_at) < HOUR)) {
      return "The same message was just sent to this address.";
    }
  }

  return null;
}

export async function blockedReason(
  to: string,
  message: { subject: string; optional: boolean },
  now = Date.now(),
): Promise<string | null> {
  if (undeliverable(to)) {
    return "That address cannot receive email.";
  }

  if (now < pausedUntil) {
    return "Email is paused for a few minutes because the mail provider refused the last message.";
  }

  try {
    const db = createAdminClient();

    const { data: suppressed } = await db
      .from("email_suppressions")
      .select("email")
      .eq("email", to.toLowerCase())
      .maybeSingle();

    if (suppressed) {
      return "Email to this address is stopped because it bounced or was reported as spam.";
    }

    const { data } = await db
      .from("email_log")
      .select("subject,status,created_at")
      .eq("to_email", to)
      .gte("created_at", new Date(now - DAY).toISOString())
      .limit(100);

    return limitReason((data ?? []) as LogRow[], message, now);
  } catch {
    // No server database (the desktop app, local scripts): nothing to check against.
    return null;
  }
}
