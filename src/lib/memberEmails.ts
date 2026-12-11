/**
 * Helpers for the "add member by email" forms. Both the Team page and the
 * account Organization tab accept a comma-separated list of addresses, so the
 * parsing/validation rule lives here and stays identical in both places.
 */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isValidEmail(value: string): boolean {
  return EMAIL_RE.test(value) && value.length <= 190;
}

/**
 * Split one text field into unique, normalized email addresses. Commas,
 * semicolons, whitespace and newlines are all accepted as separators.
 */
export function parseEmailList(input: string): string[] {
  const parts = input
    .split(/[,;\s]+/)
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean);

  return [...new Set(parts)];
}

export interface ParsedEmails {
  emails: string[];
  invalid: string[];
}

/** Parse a field and separate valid addresses from anything malformed. */
export function parseEmails(input: string): ParsedEmails {
  const emails: string[] = [];
  const invalid: string[] = [];

  for (const candidate of parseEmailList(input)) {
    if (isValidEmail(candidate)) {
      emails.push(candidate);
    } else {
      invalid.push(candidate);
    }
  }

  return { emails, invalid };
}
