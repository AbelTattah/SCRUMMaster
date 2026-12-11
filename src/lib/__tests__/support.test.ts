import { describe, expect, it } from "vitest";

import { parseSupportRequest } from "@/lib/support";

const valid = {
  name: "  Ama Mensah ",
  email: "Ama@Example.com",
  topic: "bug",
  subject: "Board will not load",
  message: "The board stays blank after I sign in.",
};

describe("parseSupportRequest", () => {
  it("trims and normalises a valid request", () => {
    expect(parseSupportRequest(valid).request).toEqual({
      ...valid,
      name: "Ama Mensah",
      email: "ama@example.com",
    });
  });

  it("keeps the subject on one line", () => {
    const result = parseSupportRequest({ ...valid, subject: "Hello\r\nBcc: x@example.com" });

    expect(result.request?.subject).toBe("Hello Bcc: x@example.com");
  });

  it.each([
    ["name", ""],
    ["email", "not-an-address"],
    ["topic", "toString"],
    ["subject", "x".repeat(121)],
    ["message", "short"],
    ["message", "x".repeat(4001)],
    ["message", null],
  ])("rejects a bad %s", (field, value) => {
    expect(parseSupportRequest({ ...valid, [field]: value }).error).toBeTruthy();
  });
});
