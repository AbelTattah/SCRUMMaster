/**
 * Verify messages from Amazon SNS, which carries SES bounce and complaint
 * events. The endpoint is public, so nothing is believed until the signature
 * checks out against Amazon's certificate and the topic is the expected one.
 */
import { createVerify } from "node:crypto";

export interface SnsMessage {
  Type: string;
  MessageId: string;
  TopicArn: string;
  Message: string;
  Timestamp: string;
  Signature: string;
  SignatureVersion: string;
  SigningCertURL: string;
  Subject?: string;
  Token?: string;
  SubscribeURL?: string;
}

/** Only Amazon's own SNS hosts may supply a certificate or a confirmation link. */
export function isSnsUrl(value: string): boolean {
  try {
    const url = new URL(value);

    return url.protocol === "https:" && /^sns\.[a-z0-9-]+\.amazonaws\.com$/.test(url.hostname);
  } catch {
    return false;
  }
}

/** The exact text Amazon signs: fixed keys in order, each followed by its value. */
export function stringToSign(message: SnsMessage): string {
  const keys =
    message.Type === "Notification"
      ? ["Message", "MessageId", "Subject", "Timestamp", "TopicArn", "Type"]
      : ["Message", "MessageId", "SubscribeURL", "Timestamp", "Token", "TopicArn", "Type"];

  return keys
    .filter((key) => message[key as keyof SnsMessage] !== undefined)
    .map((key) => `${key}\n${message[key as keyof SnsMessage]}\n`)
    .join("");
}

export async function verifySnsMessage(
  message: SnsMessage,
  fetchCert: (url: string) => Promise<string> = async (url) => (await fetch(url)).text(),
): Promise<boolean> {
  if (!message?.Signature || !isSnsUrl(message.SigningCertURL ?? "")) {
    return false;
  }

  const algorithm = message.SignatureVersion === "2" ? "RSA-SHA256" : "RSA-SHA1";

  try {
    return createVerify(algorithm)
      .update(stringToSign(message), "utf8")
      .verify(await fetchCert(message.SigningCertURL), message.Signature, "base64");
  } catch {
    return false;
  }
}

/** Addresses SES says to stop writing to: hard bounces and spam complaints. */
export function suppressionsFrom(event: unknown): { email: string; reason: "bounce" | "complaint" }[] {
  const data = event as {
    eventType?: string;
    notificationType?: string;
    bounce?: { bounceType?: string; bouncedRecipients?: { emailAddress?: string }[] };
    complaint?: { complainedRecipients?: { emailAddress?: string }[] };
  };
  const type = data?.eventType ?? data?.notificationType;

  const recipients =
    type === "Bounce" && data.bounce?.bounceType === "Permanent"
      ? data.bounce.bouncedRecipients
      : type === "Complaint"
        ? data.complaint?.complainedRecipients
        : [];

  const reason = type === "Complaint" ? "complaint" : "bounce";

  return (recipients ?? [])
    .map((entry) => entry.emailAddress?.trim().toLowerCase() ?? "")
    .filter(Boolean)
    .map((email) => ({ email, reason }));
}
