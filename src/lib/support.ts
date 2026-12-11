/**
 * Support requests: the fields of the form on /support and the rules they must
 * pass. Shared by the form (limits, topic list) and the server action.
 */

export const SUPPORT_TOPICS = {
  bug: "Something is broken",
  account: "Account and sign-in",
  billing: "Billing",
  feature: "Feature request",
  other: "Something else",
} as const;

export type SupportTopic = keyof typeof SUPPORT_TOPICS;

export const SUPPORT_LIMITS = {
  name: 60,
  email: 190,
  subject: 120,
  message: 4000,
  minMessage: 10,
} as const;

export interface SupportRequest {
  name: string;
  email: string;
  topic: SupportTopic;
  subject: string;
  message: string;
}

export function parseSupportRequest(
  input: Record<keyof SupportRequest, unknown>,
): { request: SupportRequest; error?: never } | { request?: never; error: string } {
  const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
  // Name and subject end up on single lines of the email.
  const line = (value: unknown) => text(value).replace(/\s+/g, " ");

  const name = line(input.name);
  const email = text(input.email).toLowerCase();
  const topic = text(input.topic);
  const subject = line(input.subject);
  const message = text(input.message).replace(/\r\n/g, "\n");

  if (!name || name.length > SUPPORT_LIMITS.name) {
    return { error: `Please enter your name (max ${SUPPORT_LIMITS.name} characters).` };
  }

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > SUPPORT_LIMITS.email) {
    return { error: "Please enter a valid email address." };
  }

  if (!Object.hasOwn(SUPPORT_TOPICS, topic)) {
    return { error: "Please choose a topic." };
  }

  if (!subject || subject.length > SUPPORT_LIMITS.subject) {
    return { error: `Please enter a subject (max ${SUPPORT_LIMITS.subject} characters).` };
  }

  if (message.length < SUPPORT_LIMITS.minMessage || message.length > SUPPORT_LIMITS.message) {
    return {
      error: `Please describe the problem in ${SUPPORT_LIMITS.minMessage} to ${SUPPORT_LIMITS.message} characters.`,
    };
  }

  return { request: { name, email, topic: topic as SupportTopic, subject, message } };
}
