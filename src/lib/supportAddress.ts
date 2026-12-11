import { mailTransport } from "@/lib/mail";

/**
 * Where support requests are delivered, or null when they cannot be delivered.
 * With real mail configured, SUPPORT_EMAIL is required. Without it, requests go
 * to storage/mail.log in development; in production that would silently lose
 * them, so there is nowhere to deliver to.
 */
export function supportAddress(): string | null {
  if (mailTransport() !== "log") {
    return process.env.SUPPORT_EMAIL || null;
  }

  if (process.env.NODE_ENV === "production") {
    return null;
  }

  return process.env.SUPPORT_EMAIL || "support@scrummaster.local";
}
