import { describe, expect, it } from "vitest";

import { isValidEmail, parseEmailList, parseEmails } from "@/lib/memberEmails";

describe("parseEmailList", () => {
  it("splits on commas, semicolons, whitespace and newlines", () => {
    expect(parseEmailList("a@x.com,b@y.com; c@z.com\nd@w.com")).toEqual([
      "a@x.com",
      "b@y.com",
      "c@z.com",
      "d@w.com",
    ]);
  });

  it("normalises case and removes duplicates", () => {
    expect(parseEmailList("Alice@Example.COM, alice@example.com, bob@example.com")).toEqual([
      "alice@example.com",
      "bob@example.com",
    ]);
  });

  it("returns an empty array for an empty field", () => {
    expect(parseEmailList("  , ; \n ")).toEqual([]);
  });
});

describe("parseEmails", () => {
  it("separates valid addresses from malformed ones", () => {
    expect(parseEmails("a@x.com, nope, b@y.com")).toEqual({
      emails: ["a@x.com", "b@y.com"],
      invalid: ["nope"],
    });
  });
});

describe("isValidEmail", () => {
  it("rejects missing domains and over-long addresses", () => {
    expect(isValidEmail("a@x")).toBe(false);
    expect(isValidEmail("a@x.com")).toBe(true);
    expect(isValidEmail(`${"a".repeat(190)}@x.com`)).toBe(false);
  });
});
